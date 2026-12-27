"""Explicit B02 PostgreSQL receipt gates (CR-B02-MC-GENESIS-028-01 item 5).
Every required scenario must be present AND have the exact expected value. Unknown extra scenarios are allowed only
if they are themselves passing strings; structured values are validated by name, never ignored. Adding a scenario to a
suite without adding it here fails the gate (strict key sets)."""
import json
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


def _truthy_value(e, g):
    if e is not True:
        raise ValueError(g + ': flag must be true')


def _eq(expected):
    return lambda e, g: None if e == expected else (_ for _ in ()).throw(ValueError(f'{g}: expected exactly {expected!r}, got {e!r}'))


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
                                                  'unknown_route', 'zero_reviewers', 'ordinary_stage_null_policy']},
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


def _refused(*keys):
    """Each key must hold a non-empty refusal (string SQLSTATE or held message); never a success marker."""
    def check(entry, gate):
        if not isinstance(entry, dict) or set(entry) != set(keys):
            raise ValueError(f'{gate}: expected exactly {sorted(keys)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
        bad = [k for k in keys if not isinstance(entry[k], str) or not entry[k] or entry[k] in ('pass', 'ok', 'true')]
        if bad:
            raise ValueError(f'{gate}: not refused: {bad}')
    return check


def _nulls(null_keys, true_keys=()):
    def check(entry, gate):
        want = set(null_keys) | set(true_keys)
        if not isinstance(entry, dict) or set(entry) != want:
            raise ValueError(f'{gate}: expected exactly {sorted(want)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
        bad = [k for k in null_keys if entry[k] is not None] + [k for k in true_keys if entry[k] is not True]
        if bad:
            raise ValueError(f'{gate}: unexpected results {bad}')
    return check


register('trust_anchor_postgres', ['trust_anchor'], {
    'input_hygiene': _refused('private_pem', 'password_like', 'wrong_length', 'not_ed25519_prefix', 'bad_proof_of_possession', 'proof_for_other_principal',
                              'synthetic_without_test_service', 'synthetic_without_guc_at_sql', 'non_44_byte_key_at_sql', 'key_id_not_hash_of_key'),
    'verification_independence': _refused('by_enroller', 'by_key_holder', 'by_non_witness', 'wrong_fingerprint', 'activate_before_verify',
                                          'sql_forged_verification_by_enroller', 'activate_by_non_enroller'),
    'synthetic_never_operational': _nulls(['operational_service_resolves']),
    'signed_intent': _nulls(['operational_mode_refuses_synthetic', 'tampered_definition', 'tampered_scope', 'tampered_tenant', 'tampered_expiry', 'actor_not_key_holder',
                             'signed_by_other_key', 'unknown_key', 'expired', 'not_yet_valid', 'wrong_route_version', 'wrong_family', 'malformed_signature'], ['valid']),
    'rotation': lambda e, g: (_refused('rotate_to_unactivated_successor', 'successor_for_different_principal', 'rotate_by_unauthorized', 'revoke_rotated_key')(
        {k: e.get(k) for k in ['rotate_to_unactivated_successor', 'successor_for_different_principal', 'rotate_by_unauthorized', 'revoke_rotated_key']}, g),
        _nulls(['old_key_intent_after_rotation'], ['new_key_intent'])({k: e.get(k) for k in ['old_key_intent_after_rotation', 'new_key_intent']}, g),
        None if set(e) == {'rotate_to_unactivated_successor', 'successor_for_different_principal', 'rotate_by_unauthorized', 'revoke_rotated_key', 'old_key_intent_after_rotation', 'new_key_intent'}
        else (_ for _ in ()).throw(ValueError(g + ': rotation scenario set differs'))),
    'revocation': lambda e, g: (_refused('by_stranger', 'bad_reason', 'double_revoke')({k: e.get(k) for k in ['by_stranger', 'bad_reason', 'double_revoke']}, g),
        _nulls(['intent_after_revocation'])({'intent_after_revocation': e.get('intent_after_revocation', 'missing')}, g),
        None if set(e) == {'by_stranger', 'bad_reason', 'double_revoke', 'intent_after_revocation'} else (_ for _ in ()).throw(ValueError(g + ': revocation scenario set differs'))),
    'ceremony': lambda e, g: (_refused('expired_ceremony_operational_enroll', 'non_establish_ceremony_operational', 'activation_after_policy_line_revoked')(
        {k: e.get(k) for k in ['expired_ceremony_operational_enroll', 'non_establish_ceremony_operational', 'activation_after_policy_line_revoked']}, g),
        None if e.get('live_ceremony_enrolls') is True and set(e) == {'expired_ceremony_operational_enroll', 'non_establish_ceremony_operational', 'activation_after_policy_line_revoked', 'live_ceremony_enrolls'}
        else (_ for _ in ()).throw(ValueError(g + ': ceremony scenario set differs'))),
    'sql_negatives': _mixed({k: C14 for k in ['update_key', 'delete_key', 'truncate_key', 'update_event', 'delete_event', 'truncate_event', 'skipped_seq', 'wrong_prior_chain']}),
    'tamper_detected': lambda e, g: None if e is True else (_ for _ in ()).throw(ValueError(g + ': tamper detection must be true')),
    'restore': lambda e, g: _restore(e, g)})


C_HELD = {'55000'}
C_5 = {'23514', '23505'}
_ids = lambda *ks: {k: C14_3 for k in ks}
register('lifecycle_postgres', ['lifecycle'], {
    'fail_closed': _mixed({'unknown_action_request': C_HELD, 'non_approval_family_definition': C_HELD, 'requester_without_authority': C14,
                           'non_approval_family_request': C14, 'definition_without_approval': C14_3}),
    'review_negatives': _mixed(_ids('requester_self_approval', 'intent_actor_review', 'other_reviewers_decision', 'stale_authority_after_grant_revoked',
                                    'reviewer_without_any_grant', 'wrong_route_digest')),
    'premature_definition': _mixed({'one_of_two': C14}),
    'definition_negatives': _mixed({**_ids('other_hash', 'effective_before_review', 'foreign_tenant_approval', 'unknown_approval'),
                                    'second_definition_from_same_request': C_5, 'second_definition_same_approval': C_5, 'genesis_definition_twice': C_5}),
    'publish_request_negatives': _mixed({'other_definition_hash': C14, 'unregistered_rule_definition': C14, 'second_publish_stage_on_route': {'23505'}}),
    'publication_negatives': _mixed({**_ids('other_kind', 'other_proof', 'other_start', 'other_definition_hash', 'unknown_rule_definition',
                                            'approval_of_register_request', 'unknown_approval'),
                                     'second_policy_same_approval': {'23514', '23505', '23P01'}, 'second_policy_same_request': {'23514', '23505', '23P01'}}),
    'genesis_consumed': _truthy_value,
    'after_genesis': _mixed({k: C_5 for k in ['new_route', 'stage_on_consumed_route', 'review_on_consumed_route']}),
    'ordinary': _mixed({**_ids('requester_self_approval', 'wrong_policy_in_stage'), 'stage_resolved_is_final': C14, 'request_resolved_is_final': C14,
                        'mixed_up_genesis_on_ordinary': C_5}, ['second_policy_published']),
    'partial_genesis': _mixed({'publish_stage_on_revoked_route': C14, 'replacement_with_other_hash': C14}, ['replacement_resumes_with_same_hash', 'resumed_and_published']),
    'concurrency': lambda e, g: None if e == {'duplicate_routes_created': 1, 'duplicate_definitions_registered': 1}
        else (_ for _ in ()).throw(ValueError(g + ': concurrency must create exactly one route and one definition')),
    'isolation': _mixed(_ids('tenant_d_uses_tenant_a_approval', 'tenant_d_uses_tenant_a_route')),
    'census': lambda e, g: None if isinstance(e, dict) and set(e) == {'definitions', 'policies', 'decisions'} and all(isinstance(v, int) and v > 0 for v in e.values())
        else (_ for _ in ()).throw(ValueError(g + ': census must hold positive definitions, policies and decisions counts')),
    'restore': lambda e, g: _restore(e, g)})


register('genesis_coordinator_postgres', ['genesis_coordinator'], {
    'negatives': lambda e, g: None if e == {'tampered_definition': 'genesis_intent_unverified', 'signed_by_other_key': 'genesis_intent_unverified', 'unknown_key': 'genesis_intent_unverified',
                                            'expired_intent': 'genesis_intent_unverified', 'operational_refuses_synthetic_key': 'genesis_intent_unverified',
                                            'receipt_for_other_hash': 'genesis_receipt_not_bound', 'unknown_receipt': 'genesis_receipt_not_bound', 'actor_without_key_binding': 'genesis_intent_unverified'}
        else (_ for _ in ()).throw(ValueError(g + ': negatives differ')),
    'opened': lambda e, g: None if e == {'state': 'OPEN', 'provenance': 'SYNTHETIC_TEST'} else (_ for _ in ()).throw(ValueError(g + ': opened must be an OPEN synthetic-test route')),
    'replay_and_duplicate': _mixed({'replay': C14, 'fresh_nonce': C14}),
    'authority': _mixed({'no_grant': C14, 'deny_overrides_allow': C14}),
    'key_evidence_bound': _eq(True),
    'atomic_revalidation': _eq({'revoked_between_verify_and_write': 'genesis_key_not_current', 'expired_between_verify_and_write': 'genesis_intent_expired',
                                'authority_revoked_between_verify_and_write': '23514'}),
    'key_evidence_constraints': _eq({'half': '23514'}),
    'restore': lambda e, g: _restore(e, g)})


register('workspace_postgres', ['workspace_postgres'], {
    'resolver': _eq(1), 'other_subject': _eq(1), 'unregistered': _eq(0),
    'http': _eq({'workspaces': 1, 'unauthenticated_has_workspaces': False, 'broken_status': 503}),
    'counts_unchanged': _eq(True)})

register('settings_authority_postgres', ['settings_authority'], {
    'refused': _eq({'mandatory_waived': 403, 'no_qual_age': 403, 'zero_qual_age': 403, 'no_quorum': 403, 'zero_quorum': 403, 'quorum_over_max': 403,
                    'duplicate': 403, 'wrong_action': 403, 'client_mandatory_review': 400}),
    'authority': _eq({'reader_propose': 403, 'reader_read': 200, 'nogrant_read': 403, 'denied_propose': 403, 'denied_read': 200, 'nomem_read': 403,
                      'bad_token': 403, 'no_token': 401, 'other_tenant': 403, 'cross_scope': 403, 'reader_withdraw': 403}),
    'versions': _eq(4), 'decisions_bound': _eq(4),
    'restore': lambda e, g: _restore(e, g)})

register('settings_workflow_postgres', ['settings_workflow'], {
    'unconfigured': _eq({'held': True}),
    'register_negatives': _eq({'proposal_before_registration': 'approval_settings_held', 'register_without_grant': 'settings_authority_held', 'forged_token': 'settings_authority_held',
                               'empire_classification_monetary': '23514'}),
    'proposal_saved_not_effective': _eq(True),
    'publication_negatives': _eq({'no_authority': 'settings_authority_held', 'proposer_cannot_publish': 'settings_authority_held', 'forged_token': 'settings_authority_held',
                                  'unknown_proposal': 'settings_version_unknown', 'other_tenant': 'settings_version_unknown', 'approval_of_register_request': '23514',
                                  'second_publication_of_same_proposal': '23514'}),
    'published_not_effective': _eq(True),
    'adoption_negatives': _eq({'no_authority': 'settings_authority_held', 'proposer_cannot_adopt': '23514', 'publisher_cannot_adopt': '23514', 'forged_token': 'settings_authority_held',
                               'unknown_publication': 'settings_publication_unknown', 'second_adoption': '23505'}),
    'enforcement': _eq({'below': 'NO_REVIEW_BELOW_THRESHOLD', 'equal': 'REVIEW_REQUIRED', 'above': 'REVIEW_REQUIRED', 'mandatory': 'REVIEW_REQUIRED', 'other_currency': 'HELD', 'stale': 'HELD'}),
    'cross_tenant': _eq('isolated'),
    'settings_authority_negatives': _eq({'null_base_policy': '23514', 'foreign_base_policy': '23514', 'fabricated_decision': '23514', 'decision_for_other_action': '23514',
                                         'actor_without_grant': '23514', 'missing_artifact_hash': '23514'}),
    'stale_proposal_publication': _eq('23514'), 'stale_after_withdraw': _eq('23514'),
    'v2_ordinary_route': _eq({'stale_refused': True}),
    'revocation': _eq({'held_after': True, 'history_preserved': True}),
    'immutability': _eq({'publication_update': '23514', 'publication_delete': '23514', 'adoption_update': '23514', 'adoption_delete': '23514', 'subject_update': '23514', 'subject_truncate': '23514'}),
    'restore': lambda e, g: _restore(e, g)})

register('settings_live_browser', ['settings_live_browser'], {})

register('runtime_compose', ['runtime_compose'], {
    'config': _eq({'complete_only': True}),
    'unconfigured': _eq({'settings': 403, 'trust': 403, 'session': 200}),
    'composed': _eq({'workspaces': 'server-resolved', 'mandatory_from_registry': True, 'saved_not_effective': True, 'unauthorized': 403}),
    'app_role': _eq('42501'), 'lifecycle_routes': _eq({'denied_without_authority': True, 'invalid_rejected': True, 'nothing_effective': True}),
    'trust_mounted': _eq(True), 'provider_client': _eq('fail_closed'),
    # Owner 2026-12-16 ("তাহলে আসল সফটওয়্যার এ দেখার স্ক্রিন এর ব্যবস্থা করো"; supersedes the M1b P1 preview rule of 2026-12-14): the composed
    # console is BUILT. It lists every SUPPORTED op whose api functions are deployed and executable by the runtime role (237 ops on 51 screens at
    # this chain: 109 added grant_places and grant_authority_below_root; 120 adds journals and trial_balance, 121 the purchase request screen with
    # manual_purchase_options, purchase_requests and record_purchase_request_synthetic; runtime-compose computes the same set independently from pg_proc). Nothing is opened by listing: with no DEMO marker and no
    # pinned subject key a listed read is refused 'held', a listed command is refused ENVIRONMENT_NOT_DEMO with no receipt, and a step that is
    # not SUPPORTED stays unlisted and refused NOT_RELEASED.
    'workspace_console': _eq({'visibility': 'BUILT', 'ops': 237, 'screens': 51, 'status_read': 'held', 'command': 'ENVIRONMENT_NOT_DEMO', 'hidden_step': 'NOT_RELEASED'})})

# UI-F1 (plan Q02a): the composed runtime binds the caller's token once a subject trust key is pinned; all five cases must pass.
register('runtime_bound_session', ['ui_f1_runtime_bound_session'], {
    'cases': _eq({'F1-01': 'PASS', 'F1-02': 'PASS', 'F1-03': 'PASS', 'F1-04': 'PASS', 'F1-05': 'PASS'})})

# UI screens (plan Q02b): receipt key ui_slices of tests/postgres.py, fail-closed. Exactly 30 suites (ui_<slice>): the 26 non-B04 UI suites (the
# postgres and phone-width browser suites of UI-00, B02-A..B03-B, B02-D..B02-I and UI-002), pinned from the measured run at the Q02b head, and
# the 4 B04 suites (ui_b04_*, ui_b04s1_*), which run since Q08 deployed their UI-07/UI-13 reads as 101/102, pinned from the measured Q08
# run. Every case PASS; a dropped, added, failed or downgraded case fails.
UI_CASES = {"ui_002_browser": {"MC04-UI002-03": "PASS", "MC04-UI002-04": "PASS"}, "ui_002_postgres": {"MC04-UI002-01": "PASS", "MC04-UI002-02": "PASS", "MC04-UI002-03": "PASS"}, "ui_00_browser": {"U0B-01": "PASS", "U0B-02/03": "PASS", "U0B-04": "PASS", "U0B-05": "PASS"}, "ui_00_postgres": {"U0-01": "PASS", "U0-02": "PASS", "U0-03": "PASS", "U0-04": "PASS", "U0-05": "PASS", "U0-06": "PASS"}, "ui_b02a_browser": {"UB-01": "PASS", "UB-02": "PASS", "UB-03": "PASS", "UB-04": "PASS", "UB-05": "PASS"}, "ui_b02a_postgres": {"UA-01": "PASS", "UA-02": "PASS", "UA-03": "PASS", "UA-04": "PASS", "UA-05": "PASS"}, "ui_b02b_browser": {"UB2-06": "PASS", "UB2-07": "PASS", "UB2-08": "PASS", "UB2-09": "PASS", "UB2-10": "PASS"}, "ui_b02b_postgres": {"UB2-01": "PASS", "UB2-02": "PASS", "UB2-03": "PASS", "UB2-04": "PASS", "UB2-05": "PASS"}, "ui_b02c_browser": {"UC-05": "PASS", "UC-06": "PASS", "UC-07": "PASS", "UC-08": "PASS", "UC-09": "PASS"}, "ui_b02c_postgres": {"UC-01": "PASS", "UC-02": "PASS", "UC-03": "PASS", "UC-04": "PASS"}, "ui_b02d_browser": {"UR-04": "PASS", "UR-05": "PASS", "UR-06": "PASS"}, "ui_b02d_postgres": {"UR-01": "PASS", "UR-02": "PASS", "UR-03": "PASS"}, "ui_b02e_browser": {"UH-05": "PASS", "UH-06": "PASS", "UH-07": "PASS"}, "ui_b02e_postgres": {"UH-01": "PASS", "UH-02": "PASS", "UH-03": "PASS", "UH-04": "PASS"}, "ui_b02f_browser": {"UF-05": "PASS", "UF-06": "PASS", "UF-07": "PASS"}, "ui_b02f_postgres": {"UF-01": "PASS", "UF-02": "PASS", "UF-03": "PASS", "UF-04": "PASS"}, "ui_b02g_browser": {"UG-05": "PASS", "UG-06": "PASS", "UG-07": "PASS"}, "ui_b02g_postgres": {"UG-01": "PASS", "UG-02": "PASS", "UG-03": "PASS", "UG-04": "PASS"}, "ui_b02h_browser": {"UW-05": "PASS", "UW-06": "PASS", "UW-07": "PASS", "UW-08": "PASS"}, "ui_b02h_postgres": {"UW-01": "PASS", "UW-02": "PASS", "UW-03": "PASS", "UW-04": "PASS"}, "ui_b02i_browser": {"MC04-UI001-02": "PASS", "MC04-UI001-03": "PASS", "MC04-UI001-04": "PASS"}, "ui_b02i_postgres": {"UQ-01": "PASS", "UQ-02": "PASS", "UQ-03": "PASS", "UQ-04": "PASS", "UQ-05": "PASS"}, "ui_b03a_browser": {"UD-05": "PASS", "UD-06": "PASS", "UD-07": "PASS", "UD-08": "PASS", "UD-09": "PASS"}, "ui_b03a_postgres": {"UD-01": "PASS", "UD-02": "PASS", "UD-03": "PASS", "UD-04": "PASS"}, "ui_b03b_browser": {"UE-04": "PASS", "UE-05": "PASS", "UE-06": "PASS", "UE-07": "PASS", "UE-08": "PASS"}, "ui_b03b_postgres": {"UE-01": "PASS", "UE-02": "PASS", "UE-03": "PASS"}, "ui_b04_browser": {"UB4-01": "PASS", "UB4-02": "PASS", "UB4-03": "PASS", "UB4-04": "PASS", "UB4-05": "PASS"}, "ui_b04_postgres": {"U4-01": "PASS", "U4-02": "PASS", "U4-03": "PASS", "U4-04": "PASS", "U4-05": "PASS", "U4-06": "PASS", "U4-07": "PASS"}, "ui_b04s1_browser": {"UB1-06": "PASS", "UB1-07": "PASS", "UB1-08": "PASS"}, "ui_b04s1_postgres": {"UB1-01": "PASS", "UB1-02": "PASS", "UB1-03": "PASS", "UB1-04": "PASS", "UB1-05": "PASS"}}


def _ui_slices(entry, gate):
    if not isinstance(entry, dict):
        raise ValueError(gate + ': section must be an object')
    if set(entry) != set(UI_CASES):
        raise ValueError(f'{gate}: suite set differs; missing {sorted(set(UI_CASES) - set(entry))} unexpected {sorted(set(entry) - set(UI_CASES))}')
    for k, expected in UI_CASES.items():
        if entry[k] != expected:
            got = entry[k] if isinstance(entry[k], dict) else {}
            diff = sorted({repr(x) for x in got.items()} ^ {repr(x) for x in expected.items()})  # repr: a None or unhashable status stays a ValueError
            raise ValueError(f'{gate}.{k} differs from the pinned case map: {diff}')


SPEC['ui_slices'] = {'pass': [], 'other': {}, 'whole': _ui_slices}

register('trust_setup_postgres', ['trust_setup'], {
    'shape': _eq({'provenance_on_wire': 400, 'private_key_field': 400, 'actor_override': 400, 'missing_proof': 400, 'unknown_op': 403, 'no_token': 401, 'bad_token': 403}),
    'enrollment': _eq({'proof_by_other_key': 403, 'proof_for_other_enroller': 403, 'unknown_root': 403}),
    'verify': _eq({'enroller': 403, 'holder': 403, 'outsider': 403, 'wrong_fingerprint': 403, 'unknown_key': 403, 'activate_before_verify': 403}),
    'lifecycle': _eq(['ENROLLED', 'VERIFIED', 'ACTIVATED', 'REVOKED'])})


def _restricted_restore(entry, gate):
    """CP07: dump WITH owners; ownership/ACL/policy census, row census and validated constraints equal; restricted behaviour holds after restore."""
    if not isinstance(entry, dict) or set(entry) != {'owner_acl_policy_census_equal', 'row_census_equal', 'fk_unvalidated_over_total', 'restricted_behaviour_after_restore'}:
        raise ValueError(f'{gate}: restricted restore evidence has the wrong shape')
    if entry['owner_acl_policy_census_equal'] is not True or entry['row_census_equal'] is not True or entry['restricted_behaviour_after_restore'] is not True:
        raise ValueError(f'{gate}: restored ownership/ACL/policy/row census or restricted behaviour differs')
    _fk(entry['fk_unvalidated_over_total'], gate)


# CP07 (CR-B02-MC-CP07-RESTRICTED-RUNTIME-01, LOCAL CANDIDATE): actual restricted LOGIN roles, api.* only, forged context, pooled isolation, revocation, backdating.
register('restricted_runtime_postgres', ['restricted_runtime'], {
    'adoption_negatives': _eq({'proposer_cannot_adopt': '23514', 'publisher_cannot_adopt': '23514', 'no_authority': '42501', 'other_tenant_subject': '42501'}),
    'backdating': _eq({'stale_decision_replayed': '23514', 'future_observed_at': '42501', 'past_observed_at': '42501', 'decision_of_another_subject': '42501', 'decision_before_revocation': '42501'}),
    'direct_sql_denied': _eq({'select_versions': '42501', 'insert_version': '42501', 'update_grant': '42501', 'delete_decision': '42501', 'truncate': '42501', 'insert_decision': '42501', 'select_principal': '42501', 'create_table': '42501', 'create_in_pol': '42501', 'create_function': '42501', 'set_role_definer': '42501', 'set_role_postgres': '42501', 'disable_trigger': '42501', 'guard_directly': '42501', 'effective_directly': '42501', 'internal_prove': '42501', 'internal_any': '42501', 'row_security_off': 'denied'}),
    'flow': _eq({'proposed': 1, 'published': True, 'adopted': True, 'effective': True}),
    'forged_context': _eq({'other_tenant_owner_register': '42501', 'other_tenant_owner_read': '42501', 'other_tenant_scope_mismatch': '42501', 'session_variable_does_not_authorize': '42501'}),
    'historical_before_grant_refused': _eq('23514'),
    'historical_record_accepted_for_restore': _eq(True),
    'no_timestamp_parameter': _eq(5),
    'non_settings_action_decision': _eq('42501'),
    'pooled_isolation': _eq({'sequence_on_one_connection': ['ok', 'held', 'held', 'ok', 'ok', 'held', 'ok'], 'interleaved': 60, 'session_identity': 'none'}),
    'privilege_audit': _eq('no table grants, no PUBLIC execute, pinned search_path, no SECURITY DEFINER outside api'),
    'propose_via_restricted': _eq({'version': 1}),
    'publication_negatives': _eq({'no_authority': '42501', 'proposer_cannot_publish': '42501', 'forged_token': 'restricted_unauthenticated', 'other_tenant_subject': '42501', 'unknown_proposal': '23514'}),
    'reader_cannot_write': _eq({'authorize': '42501', 'register': '42501', 'append': '42501', 'publish': '42501', 'adopt': '42501'}),
    'register_negatives': _eq({'forged_token': 'restricted_unauthenticated', 'no_grant': '42501'}),
    'revocation': _eq({'held_after': True, 'history_preserved': True}),
    'revoked_authority_propose': _eq('approval_settings_held'),
    'revoked_function_privilege': _eq('42501'),
    'revoked_role_membership': _eq('42501'),
    'roles': _eq({'checked': 6, 'administrative_attributes': 0}),
    'ungranted_login': _eq('42501'),
    'restore': _restricted_restore})

# CP07: transaction-boundary enforcement contract, lifecycle (suspend/resume/revoke/replace/expire), commit-time revalidation, authority barrier.
register('enforcement_postgres', ['enforcement_lifecycle'], {
    'after_revocation': _eq('AUTHORITY'),
    'approval_expiry_and_policy_binding': _eq(True),
    'approval_negatives': _eq({'other_amount': 'APPROVAL_INVALID', 'other_effect': 'APPROVAL_INVALID', 'approval_consumed': 'EFFECT_ALREADY_ENFORCED', 'unknown_request': 'APPROVAL_INVALID', 'reviewer_is_actor': 'APPROVAL_INVALID'}),
    'barrier': _eq({'revocation_waited': True, 'effect_committed_before_revocation': True}),
    'before_settings': _eq('SOURCE_MISSING'),
    'end_negatives': _eq({'no_authority': '42501', 'proposer_without_revoke_grant': '42501', 'other_tenant_subject': '42501', 'forged': 'authority held', 'bad_kind': 'settings_input_invalid', 'resume_when_not_suspended': '23514'}),
    'expired': _eq('SOURCE_MISSING'),
    'foreign_enforcement_id': _eq('refused'),
    'immutability': _eq('history rows cannot be updated, deleted or truncated'),
    'lifecycle_history': _eq({'events': ['SUSPEND', 'RESUME', 'REVOKE'], 'versions': 3}),
    'negatives': _eq({'at_threshold_without_approval': 'APPROVAL_REQUIRED', 'above_threshold_without_approval': 'APPROVAL_REQUIRED', 'mandatory_below_threshold': 'APPROVAL_REQUIRED', 'other_currency': 'CURRENCY_MISMATCH', 'no_grant_for_action': 'AUTHORITY', 'other_tenants_subject': 'AUTHORITY', 'forged_token': 'UNAUTHENTICATED', 'bad_amount': 'INPUT_INVALID', 'unregistered_action': 'AUTHORITY'}),
    'permitted_below_threshold': _eq({'outcome': 'PERMITTED_BELOW_THRESHOLD'}),
    'permitted_with_approval': _eq({'outcome': 'PERMITTED_WITH_APPROVAL'}),
    'replacement': _eq({'v2_effective': True, 'v1_superseded': True}),
    'replay_same_effect': _eq('EFFECT_ALREADY_ENFORCED'),
    'revalidation_at_commit': _eq({'authority': 'C1E02', 'settings': 'C1E02'}),
    'revoked': _eq('SOURCE_MISSING'),
    'suspended': _eq('SOURCE_MISSING'),
    'restore': _restricted_restore})

# CP07: real GoTrue sign-in + composed runtime on a restricted role + Chromium (propose -> review -> publish -> adopt -> effective -> suspend/resume/revoke).
register('settings_e2e', ['settings_e2e'], {
    'application_role': _eq({'name_is_restricted': True, 'direct_select': '42501', 'direct_insert': '42501'}),
    'effective': _eq({'version_id_matches_proposal': True, 'publication': 1, 'adoption': 1}),
    'lifecycle': _eq({'terminations': ['SUSPEND', 'RESUME', 'REVOKE'], 'history_kept': True, 'effect_rows': 0}),
    # B3: every request/review/registration was performed by signed-in qualified users; the administrator seeded only the two disclosed preconditions.
    'workflow': _eq({'requests': 2, 'approvals': 4, 'reviewers': 2, 'requester_is_not_reviewer': True, 'admin_created_approvals': 0,
                     'genesis_route_seeded_precondition': True, 'evidence_receipt_seeded_precondition': True}),
    'vote_negatives': _eq({'outsider': '42501', 'requester_own_request': '42501', 'forged_bearer': 'restricted_unauthenticated', 'proposer_without_review_authority': '42501'}),
    'users': _eq(8), 'real_provider_sessions': _eq(True), 'application_role_restricted': _eq(True),
    'browser': _eq({'proposed': True, 'outsider_held': True, 'registration_requested': True, 'registration_approved_by_reviewers': True, 'definition_registered': True,
                    'publication_approved_by_reviewers': True, 'published_not_effective': True, 'adopted_effective': True,
                    'lifecycle': ['SUSPEND', 'RESUME', 'REVOKE'],
                    'posts': ['adopt', 'catalog', 'effective', 'end', 'history', 'lifecycle', 'overview', 'propose', 'publish', 'register', 'request-publish', 'request-register', 'status', 'support-lifecycle', 'vote']})})


# CR-B02-MC-CP07-B1B3-REMEDIATION-01 (LOCAL CANDIDATE): B1 authority isolation (READ COMMITTED + fresh revalidation), B2 withdrawal protection, B3 restricted approval workflow.
register('remediation_postgres', ['remediation'], {
    'isolation': _eq({'read_committed_control': '55000',
 'repeatable_read_stale': '55000',
 'serializable_stale': '55000',
 'read_committed_sees_commit': '55000',
 'other_paths_repeatable_read': {'effective_settings': 'C1E03',
                                 'settings_versions': 'C1E03',
                                 'authorize': 'C1E03',
                                 'assert_enforced': 'C1E03',
                                 'workspaces': 'C1E03',
                                 'root_membership': 'C1E03',
                                 'cast_review': 'C1E03'},
 'fresh_snapshot_after_barrier': '42501',
 'historical_restore_preserved': True}),
    'withdrawal': _eq({'service_refuses_published': 'approval_settings_held', 'database_refuses_published_restricted': '23514', 'database_refuses_published_administrator': '23514', 'adopted_still_effective': True, 'unpublished_withdrawal_preserved': True, 'race': {'trials': 6, 'both': 0, 'total_order': True}}),
    'workflow': _eq({'no_route': '23514',
 'request_negatives': {'no_grant': '42501',
                       'forged': 'restricted_unauthenticated',
                       'other_tenant_subject': '42501',
                       'stale_version': '23514',
                       'past_deadline': '23514',
                       'zero_quorum': '23514'},
 'vote_negatives': {'requester_cannot_review': '23514',
                    'no_review_authority': '42501',
                    'other_tenant_reviewer': '42501',
                    'other_tenant_id': '42501',
                    'forged': 'restricted_unauthenticated',
                    'bad_decision': 'settings_input_invalid',
                    'genesis_intent_actor': '23514',
                    'same_reviewer_twice': '23505'},
 'register_before_quorum': '23514',
 'after_approval_vote': '23514',
 'register_negatives': {'reviewer_cannot_register': '42501', 'outsider': '42501', 'unknown_approval': '23514'},
 'register_twice': '23514',
 'publication_request_negatives': {'no_grant': '42501', 'past_start': '23514', 'end_before_start': '23514', 'foreign_proof': '23514'},
 'publish_negatives': {'expiry_not_reviewed': '23514',
                       'expiry_extended': '23514',
                       'start_changed': '23514',
                       'registration_approval': '23514'},
 'chain': {'definition_registered': True,
           'publication_requested': True,
           'published': True,
           'adopted': True,
           'effective': True,
           'expiry_bound': True,
           'admin_created_approvals': 0},
 'effect_request_negatives': {'no_action_grant': '42501', 'bad_amount': '23514', 'rule_action': '23514'},
 'effect_vote_negatives': {'requester_cannot_review': '23514', 'no_review_authority': '42501', 'administrator_self_vote': '23514'},
 'effect_approval_enforced': '55000:HELD: effect_basis_not_native'})})


# CR-B02-LEAD-01-EXIT-BATCH-01 (migration 038): selected CreateSite/PauseSite/ResumeSite and GrantSupport (consented tenant branch).
_LANES = ['OWNED_OPERATION', 'INDEPENDENT_ONBOARDING', 'COMMERCIAL_BILLING', 'PUBLIC_CHANNEL', 'PROVIDER', 'PAID_INFRA', 'IMG_BRIDGE']
register('b02_exit_postgres', ['b02_exit_postgres'], {
    'activation_lanes_held': _eq({lane: '55000' for lane in _LANES}),
    'site_lifecycle': _eq({'create_negatives': {'no_grant': '42501',
                      'not_member': '42501',
                      'non_root_scope': '42501',
                      'cross_tenant_business': '23503',
                      'closed_business': '23503',
                      'future_time': '23514',
                      'backdated': '23514'},
 'site_scope': {'kind': 'SITE', 'within_business_scope': True, 'association_period_bound': True},
 'replay': {'same_actor': True, 'other_session_time_zone': True, 'concurrent': True, 'nfd_text': True},
 'conflicts': {'payload': '23505', 'other_actor': '23505:idempotency_key_reused_by_another_actor', 'site_code': '23505'},
 'scope_writes': {'runtime_tenant_scope': '42501',
                  'definer_tenant_scope': '42501',
                  'definer_business_scope': '42501',
                  'close_business_with_open_site': '23514:site_scope_outside_business_scope'},
 'concurrent_pause': ['23514', 'PAUSED'],
 'pause_negatives': {'no_grant': '42501',
                     'non_root_scope': '42501',
                     'foreign_evidence': '23503',
                     'foreign_site': '23503',
                     'backdated': '23514',
                     'future': '23514',
                     'resume_active_site': '23514'},
 'lifecycle_negatives': {'other_actor_replay': '23505:idempotency_key_reused_by_another_actor',
                         'key_reused_for_other_site': '23505:idempotency_key_reused_with_different_payload',
                         'pause_paused_site': '23514',
                         'resume_without_version': '23514:site_expected_version_required',
                         'stale_version': '23514:site_version_conflict',
                         'reconciliation_required': '23514',
                         'foreign_review': '23503',
                         'resume_no_grant': '42501',
                         'before_recorded_event': '23514:site_lifecycle_out_of_order'},
 'pause_resume': ['PAUSED', 1, 'ACTIVE', 2],
 'history_append_only': {'update_lifecycle': '23514', 'delete_site': '23514', 'truncate_lifecycle': '23514', 'gap': '23514'}}),
    'support': _eq({'grant_negatives': {'no_grant': '42501',
                     'foreign_consent': '23503',
                     'past_expiry': '23514',
                     'over_72_hours': '23514',
                     'self_grant': '23514',
                     'foreign_scope': '23503'},
 'conflicts': {'other_actor': '23505:idempotency_key_reused_by_another_actor', 'payload': '23505'},
 'paused_site_grant': '23514:support_site_not_active',
 'replay_other_session_time_zone': True,
 'uniform_refusal_unaudited': 6,
 'audit': ['ACTIVE_GRANT',
           'TENANT_NOT_ACTIVE',
           'OUT_OF_SCOPE',
           'OUT_OF_SCOPE',
           'ACTIVE_GRANT',
           'GRANTER_AUTHORITY_ENDED',
           'ACTIVE_GRANT',
           'SCOPE_NOT_CURRENT',
           'EXPIRED'],
 'history_append_only': {'delete_audit': '23514', 'truncate_audit': '23514', 'update_grant': '23514', 'delete_grant': '23514'}}),
    'no_img_inheritance': _eq({'workspaces_other_tenants': 0,
 'refusals': {'create_in_img': '42501',
              'img_business_as_parent': '23503',
              'pause_img_site_via_new_root': '23503',
              'pause_img_site_via_img_root': '42501',
              'grant_img_scope': '23503'},
 'support_in_new_tenant': '2 uniform refusals',
 'inherited_rows': 0}),
    # Independent re-review of 703406a: the five should-fix items (granter authority revival, several grants, scope parent chain,
    # concurrent BUSINESS scope close vs. CreateSite, BUSINESS scope delete).
    'review2_should_fix': _eq({'no_revival': {'before': 'ACTIVE_GRANT', 'revoked': 'GRANTER_AUTHORITY_ENDED', 'authority_granted_again': 'GRANTER_AUTHORITY_ENDED', 'new_grant_under_new_authority': True}, 'multiple_grants': {'both_valid': 'ACTIVE_GRANT', 'latest_granter_revoked': 'ACTIVE_GRANT_VIA_OTHER_GRANT', 'only_revoked_granter': 'GRANTER_AUTHORITY_ENDED'}, 'parent_chain': {'current': ['ACTIVE_GRANT', 'ACTIVE_GRANT', 'ACTIVE_GRANT'], 'business_suspended': ['ACTIVE_GRANT', 'SCOPE_NOT_CURRENT', 'SCOPE_NOT_CURRENT'], 'grant_under_suspended_business': '23503:support_scope_not_current_in_tenant', 'business_resumed': 'ACTIVE_GRANT', 'entity_scope_closed': ['SCOPE_NOT_CURRENT', 'SCOPE_NOT_CURRENT', 'SCOPE_NOT_CURRENT']}, 'concurrent_close': {'close_first': '23503:site_business_not_active_in_tenant', 'create_first': '23514:site_scope_outside_business_scope', 'close_while_waiting': '23503:site_business_not_active_in_tenant', 'site_scopes_outside_business': 0, 'sites_under_closed_business': 0, 'repeatable_read_scope_write': 'C1E03'}, 'business_scope_delete': {'with_site': '23514:site_scope_outside_business_scope', 'without_site': 'OK', 'site_scopes_outside_business': 0}}),
    # M042: GrantSupport needs a configured D1 mode (no default); every granting tenant is configured REVERSIBLE through the reviewed pipeline.
    'support_lifecycle': _eq({'A': 'REVERSIBLE', 'IMG': 'REVERSIBLE', 'RR': 'REVERSIBLE'}),
    'decisions': _eq({'writes': 21, 'replays': 6, 'recorded': 27, 'unbound': 0})
,
    'restore': _restricted_restore})



# M039 G1 synthetic isolation guard (CR-MC04-B02-SYNTHETIC-FIRST-DISPOSITION-01 item 4): every probe pinned exactly.
def _iso_restore(e, g):
    if not isinstance(e, dict) or set(e) != {'live_marker', 'synthetic_rows_restored', 'definer_visible', 'rearm', 'lineage_into_operational', 'fk_unvalidated_over_total'}:
        raise ValueError(g + ': isolation restore evidence has the wrong shape')
    if e['live_marker'] != 'none' or e['synthetic_rows_restored'] is not True or e['rearm'] != 'refused:23505' or e['lineage_into_operational'] != 'refused' \
            or e['definer_visible'] != {'platform_root_trust_record': 0, 'platform_trust_key': 0, 'platform_authority_grant': 0, 'platform_trust_key_event': 0}:
        raise ValueError(g + ': restored synthetic trust is not inert')
    _fk(e['fk_unvalidated_over_total'], g)
register('isolation_guard_postgres', [], {
    'marker_server_attested': _eq({'database_oid': True, 'provisioner': True, 'created_at': True}),
    'marker_immutable': _eq({'update': '23514', 'delete': '23514', 'truncate': '23514'}),
    'forged_marker': _eq({'superuser_direct': '42501', 'app_writer': '42501', 'app_reader': '42501', 'definer': '42501', 'session_flag_only': '42501',
                          'second_marker_by_provisioner': '23505', 'plain_still_unarmed': True}),
    'provisioner_shape': _eq({'given_login': None, 'granted_to_login_role': None, 'member_of_app_writer': None, 'given_bypassrls': None}),
    'unarmed': _eq({'root_classified_operational': True, 'synthetic_key_with_session_flag': '23514', 'direct_classification_write': '42501',
                    'reclassify_root': '23514', 'declassify_root': '23514', 'operational_key': 'OK'}),
    'armed_positive': _eq({'root_classified_synthetic': True, 'grant_inherits': True, 'definer_resolves_history': True, 'definer_resolves_grant': True,
                           'synthetic_key_with_flag': 'OK', 'synthetic_key_without_flag': '23514', 'operational_label_inherits_synthetic': True,
                           'expired_ceremony_synthetic_key': '23514', 'unclassified_root_invisible': True, 'definer_resolves_nothing_when_marker_dead': True}),
    'cross_scope': _eq({'copied_rows_present': True, 'definer_resolves_copied_grant': 0, 'privileged_resolves_copied_grant': 0,
                        'privileged_resolves_in_own_context': 1, 'copied_grant_state_change': '42501', 'key_under_copied_root': '42501',
                        'grant_under_unknown_root': '42501', 'grant_reclassify': '23514',
                        'privileged_ownership_grant_copied': False, 'privileged_ownership_grant_own_context': True,
                        'owner_binds_scope_to_copied_grant': '23514', 'owner_binds_scope_in_own_context': 'OK',
                        'owner_membership_under_copied_grants': '23514', 'owner_membership_in_own_context': 'OK'}),
    'label_is_not_the_boundary': _eq({'classified_synthetic': True, 'active_in_own_context': True, 'active_after_copy_privileged': False,
                                      'definer_sees_copied_key': 0, 'event_after_copy': '42501'}),
    'restricted_roles': _eq({'writer_reads_marker': '42501', 'reader_reads_marker': '42501', 'writer_marker_fn': '42501',
                             'reader_marker_fn': '42501', 'definer_writes_classification': '42501', 'no_security_definer_added': 3, 'writer_reads_roots': '42501', 'writer_inserts_root': '42501', 'definer_inserts_root': '42501',
                             'definer_inserts_grant': '42501', 'no_api_function_touches_marker': 0}),
    'restore': _iso_restore})


# M040 verified-subject binding (CR-MC04-B02-SYNTHETIC-FIRST-DISPOSITION-01 item 5): every probe pinned exactly.
def _subject_restore(e, g):
    if not isinstance(e, dict) or set(e) != {'required', 'bindings_restored', 'restored_binding_usable', 'unbound_call', 'key_delete', 'fk_unvalidated_over_total'}:
        raise ValueError(g + ': subject binding restore evidence has the wrong shape')
    if e['required'] != 't' or e['bindings_restored'] is not True or e['restored_binding_usable'] != '0' or e['unbound_call'] != 'refused' or e['key_delete'] != 'refused':
        raise ValueError(g + ': a restored verified-only database is not fail-closed')
    _fk(e['fk_unvalidated_over_total'], g)
REFUSED_TOKENS = {'expired': 'expired', 'not_yet_valid': 'not_yet_valid', 'issued_in_future': 'not_yet_valid', 'lifetime_over_24h': 'lifetime', 'no_exp': 'time_claims',
                  'wrong_issuer': 'unknown_key', 'wrong_audience': 'audience', 'audience_array_without': 'audience', 'alg_none': 'malformed', 'alg_hs256': 'header',
                  'alg_es384_label': 'header', 'embedded_jwk': 'header', 'crit_header': 'header', 'unknown_kid': 'unknown_key', 'other_key_same_kid': 'signature',
                  'tampered_payload': 'signature', 'tampered_signature': 'signature', 'swapped_signature_halves': 'signature', 'non_canonical_base64': 'malformed',
                  'duplicate_sub': 'malformed', 'no_session': 'session', 'nil_session': 'session', 'anonymous': 'anonymous', 'empty_subject': 'subject',
                  'no_subject': 'subject', 'oversized': 'malformed', 'not_a_jws': 'malformed',
                  'no_aud': 'audience', 'aud_null': 'audience', 'aud_number': 'audience', 'exp_absurd': 'time_claims', 'iat_negative': 'time_claims',
                  'role_service': 'role'}
def _subject_coverage(e, g):
    if not isinstance(e, dict) or e.get('required') is not True or e.get('not_covered') != {}:
        raise ValueError(g + ': an api function that takes a subject is not covered by the binding guard')
    if e['refused_at_guard'] + len(e['input_refused_before_subject_use']) != e['subject_functions'] or e['subject_functions'] < 79:  # 36 at M040, +5 at M042, +16 at M043/M044, +4 at M045, +13 at M046/M047, +5 at M048
        raise ValueError(g + ': subject function census does not add up')
    if e['input_refused_before_subject_use'] != {'cast_review': '42501:authority held', '_consume_effect_approval': '55000:HELD: effect_basis_not_native', '_consume_native_effect_approval': '55000:HELD: effect_basis_not_native', 'enforce_effect': '55000:HELD: effect_basis_not_native', '_open_request': '23514:review_request_invalid', 'settings_append': '42501:authority held'}:  # M056: the two held effect functions and the private native consumer refuse on input before any subject use
        raise ValueError(g + ': unexpected input-first refusals')
    rest = {k: v for k, v in e.items() if k not in ('required', 'not_covered', 'refused_at_guard', 'input_refused_before_subject_use', 'subject_functions')}
    if rest != {'unbound_workspaces_writer': '42501', 'unbound_workspaces_reader': '42501', 'bound_workspaces': 1, 'bind_under_2s': True, 'bound_reader': 1,
                'bound_authorize': 1, 'bound_but_no_grant': '42501', 'impersonation': '42501', 'replay_next_transaction': '42501', 'same_token_new_transaction': 1,
                'autocommit_bind_then_call': '42501', 'audit': {'rows_positive': True, 'digest_only': True, 'key': True, 'subjects': True, 'token_text_stored': 0},
                'binding_update': '23514', 'binding_delete': '23514'}:
        raise ValueError(g + ': verified-only behaviour differs')
register('subject_binding_postgres', [], {
    'es256_verifier': _eq({'valid_accepted': '24/24', 'forged_accepted': 0, 'r_zero': False, 'r_equal_n': False, 's_zero': False, 'point_on_curve': True, 'point_off_curve': False}),
    'compatibility': _eq({'required': False, 'unbound_workspaces': 1, 'unbound_authorize': 'OK', 'bind': 'not_configured'}),
    'role_safety': _eq({'writer_pins_key': '42501', 'reader_pins_key': '42501', 'definer_pins_key': '42501', 'writer_reads_keys': '42501', 'writer_writes_binding': '42501',
                        'reader_reads_bindings': '42501', 'writer_becomes_definer': '42501', 'writer_calls_guard': '42501', 'writer_calls_verifier': '42501',
                        'off_curve_key': '23514', 'pinned_retired': '23514'}),
    'key_immutability': _eq({'pinned_at_server_stamped': True, 'change_issuer': '23514', 'change_point': '23514', 'delete': '23514', 'truncate': '23514',
                             'second_issuer': '23514', 'second_audience': '23514', 'same_issuer_rotation_key': 'OK'}),
    'retention': _eq({'expired_removed': 'OK', 'live_removed': '23514'}),
    'verified': _subject_coverage,
    'refused_tokens': _eq(REFUSED_TOKENS),
    'accepted_variants': _eq({'audience_array_with': 'OK', 'no_iat': 'OK', 'typ_jwt': 'OK', 'is_anonymous_false': 'OK', 'role_authenticated': 'OK'}),
    'runtime': _eq({'bound_workspaces': 1, 'legacy_workspaces': '42501', 'bound_mismatched_subject': 'restricted_unauthenticated', 'bound_expired': 'restricted_unauthenticated'}),
    'retired': _eq({'retired_at_stamped': True, 'still_required': True, 'bind_with_retired_key': 'unknown_key', 'unbound_call': '42501', 'unretire': '23514'}),
    'restore': _subject_restore})



# M041 policy-derived quorum (Owner Option 1, CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01): one fixture per branch and per switch, pinned exactly.
_QM, _QN, _SELF = '23514:review_quorum_mismatch', '23514:review_quorum_not_configured', '23514:the requester cannot review their own request'
register('quorum_policy_postgres', [], {
    'parse': _eq({'one': 1, 'two': 2, 'twenty': 20, 'zero': None, 'twenty_one': None, 'negative': None, 'fraction': None, 'one_point_zero_text': None,
                  'string': None, 'boolean': None, 'null': None, 'array': None, 'absent': None}),
    'roles': _eq({'c10_app_writer': 0, 'c10_app_reader': 0, 'public': 0, 'writer_calls_require': '42501', 'definer_or_foreign_owned': 0}),
    'genesis': _eq({'register_stated_other': _QM, 'register_required': 3, 'register_short_of_quorum': 'PENDING', 'register_at_quorum': 'APPROVED',
                    'publish_stated_other': _QM, 'publish_stated_equal': 'OK', 'publish_required': 3}),
    # setup for 'lowering': a second action (count 1) published later governs the review route; the route policy only ever raises
    'second_action': _eq({'register_required': 3, 'publish_required': 3}),
    'effect': _eq({'stated_lower': '23514:review_quorum_mismatch',
 'stated_higher': '23514:review_quorum_mismatch',
 'stated_equal_required': 3,
 'derived_required': 3,
 'requester_votes': '23514:the requester cannot review their own request',
 'two_of_three': 'PENDING',
 'same_reviewer_twice': '23505',
 'three_of_three': 'APPROVED',
 'enforced': '55000:HELD: effect_basis_not_native'}),
    # another action's newer, lower count never lowers this action's quorum (independent review of fdbcac6, must-fix 2)
    'lowering': _eq({'route_governed_by_second_action': True, 'publish_stated_other': _QM, 'register_required': 3, 'publish_required': 3, 'register_stated_proposal_count': _QM, 'register_stated_two': _QM, 'register_short_of_quorum': 'PENDING'}),
    'switch': _eq({'new_required': 1, 'new_one_vote': 'APPROVED', 'open_required': 3, 'open_two_votes': 'PENDING', 'open_third_vote': 'APPROVED',
                   'requester_votes_at_one': _SELF}),
    'raising': _eq({'register_required': 4, 'stated_in_force': _QM, 'proposal_without_count': _QN}),
    'artifact_binding': _eq({'stored_count': 1, 'artifact_matches_hash': True, 'registration_request': '23514:review_artifact_mismatch', 'requests_opened': 0,
                             'no_evidence_artifact': '23514:review_artifact_mismatch'}),
    'legacy': _eq({'effective_still': True, 'effect_unstated': _QN, 'effect_stated': _QN, 'change_without_count': _QN, 'change_with_count': 'required:2'}),
    'no_security_definer_added': _eq(3)})


# M042 (Owner record CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01): RevokeSupport, CloseSite and D1 SUPPORT_LIFECYCLE.suspension_mode
# (REVERSIBLE / TERMINAL, no default), one fixture per branch and per switch, pinned exactly.
register('support_site_close_postgres', [], {
    'not_configured': _eq({'read_current': None,
     'grant_tenant_root': '23514:support_lifecycle_not_configured',
     'grant_site': '23514:support_lifecycle_not_configured',
     'request_without_route_policy': '23514:review_route_unavailable',
     'other_tenant_grant': '23514:support_lifecycle_not_configured'}),
    'configure': _eq({'route_quorum': 2,
     'mode_invalid': '23514:support_lifecycle_mode_invalid',
     'mode_null': '23514:support_lifecycle_mode_invalid',
     'business_scope': '42501:authority held',
     'no_authority': '42501:authority held',
     'unknown_subject': '42501:authority held',
     'stated_quorum_other': '23514:review_quorum_mismatch',
     'stated_quorum_equal': 'OK',
     'required': 2,
     'payload_keys': ['family_key', 'suspension_mode'],
     'requester_votes': '23514:the requester cannot review their own request',
     'apply_before_approval': '23514:review_request_unknown',
     'one_vote': 'SUBMITTED',
     'same_reviewer_twice': '23505',
     'two_votes': 'APPROVED',
     'apply_by_other_configurer': '42501:authority held',
     'apply_without_authority': '42501:authority held',
     'apply_other_tenant': '23514:review_request_unknown',
     'applied': {'version_no': 1, 'mode': 'REVERSIBLE'},
     'apply_again': '23514:support_lifecycle_request_used',
     'request_unchanged': '23514:support_lifecycle_unchanged',
     'read': {'current': {'version_no': 1, 'mode': 'REVERSIBLE'}, 'versions': 1, 'open_requests': [['TERMINAL', 'SUBMITTED']]},
     'read_by_reviewer': 'REVERSIBLE',
     'read_without_authority': '42501'}),
    'db_guard': _eq({'direct_row_baseline': 'ACCEPTED_THEN_ROLLED_BACK',
     'direct_insert_unapproved_request': '23514:a support lifecycle version requires its own approved, independently reviewed request extending the '
                                         'newest version',
     'direct_insert_approval_of_other_request': '23514:a support lifecycle version requires its own approved, independently reviewed request extending '
                                                'the newest version',
     'direct_insert_reused_request': '23514:a support lifecycle version requires its own approved, independently reviewed request extending the newest '
                                     'version',
     'direct_insert_other_actor': '23514:a support lifecycle version requires its own approved, independently reviewed request extending the newest '
                                  'version',
     'direct_insert_other_action_decision': '23514:a support lifecycle version requires its own approved, independently reviewed request extending the '
                                            'newest version',
     'direct_insert_payload_mismatch': '23514:a support lifecycle version requires its own approved, independently reviewed request extending the newest '
                                       'version',
     'direct_insert_version_gap': '23514:a support lifecycle version requires its own approved, independently reviewed request extending the newest '
                                  'version',
     'apply_after_review_window': '23514:support_lifecycle_review_window_closed',
     'direct_insert_after_review_window': '23514:a support lifecycle version requires its own approved, independently reviewed request extending the '
                                          'newest version',
     'update': '23514',
     'delete': '23514',
     'truncate': '0A000',
     'request_payload_extra_key': '23514:ConfigureSupportLifecycle request requires exactly the SUPPORT_LIFECYCLE family, a mode, the prior setting, the '
                                  "tenant root and the requester's current authority",
     'grant_bound': {'m': 'REVERSIBLE', 'v': 1},
     'direct_grant_unbound': '23514:a support grant must bind the support lifecycle version in force when it is granted',
     'direct_grant_wrong_mode': '23514:a support grant must bind the support lifecycle version in force when it is granted'}),
    'reversible': _eq({'bound': {'m': 'REVERSIBLE', 'v': 1},
     'before': 'ACTIVE_GRANT',
     'pause': 'PAUSED',
     'revoked_by_pause': None,
     'while_paused': 'SITE_PAUSED',
     'grant_on_paused_site': '23514:support_site_not_active',
     'resume': 'ACTIVE',
     'after_resume': 'ACTIVE_GRANT'}),
    'switch': _eq({'stale_request': '23514:support_lifecycle_stale',
     'requester_cannot_review': '23514',
     'reviewer_without_authority': '42501',
     'applied': {'version_no': 2, 'mode': 'TERMINAL'},
     'open_grant_keeps': {'m': 'REVERSIBLE', 'v': 1},
     'new_grant_binds': {'m': 'TERMINAL', 'v': 2},
     'before_pause': {'reversible': 'ACTIVE_GRANT', 'terminal': 'ACTIVE_GRANT'},
     'revocations': {'reversible': None, 'terminal': {'cause': 'SITE_PAUSED', 'v': 2, 'event': 'PAUSE'}},
     'while_paused': {'reversible': 'SITE_PAUSED', 'terminal': 'REVOKED'},
     'after_resume': {'reversible': 'ACTIVE_GRANT', 'terminal': 'REVOKED'},
     'regrant_after_terminal': {'m': 'TERMINAL', 'v': 2},
     'regrant_access': 'ACTIVE_GRANT'}),
    'legacy': _eq({'configured_mode': 'TERMINAL',
     'bound': {'m': None, 'v': None},
     'before': 'ACTIVE_GRANT',
     'revoked_by_pause': None,
     'while_paused': 'SITE_PAUSED',
     'after_resume': 'ACTIVE_GRANT'}),
    'revoke': _eq({'no_authority': '42501:authority held',
     'reason_required': '23514:support_revocation_reason_required',
     'other_tenant_grant': '23503:support_grant_not_in_tenant',
     'unknown_grant': '23503:support_grant_not_in_tenant',
     'reader_waited_for_commit': True,
     'reader_after_commit': 'REVOKED',
     'replay': True,
     'replay_other_actor': '23505:idempotency_key_reused_by_another_actor',
     'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
     'already_revoked': '23514:support_grant_already_revoked',
     'cause': 'CONSENT_WITHDRAWN',
     'after_pause_resume': 'REVOKED',
     'history_append_only': {'update': '23514', 'delete': '23514', 'truncate': '23514'}}),
    'close': _eq({'switch_back': {'version_no': 3, 'mode': 'REVERSIBLE'},
     'no_authority': '42501:authority held',
     'version_required': '23514:site_expected_version_required',
     'version_conflict': '23514:site_version_conflict',
     'reason_required': '23514:site_close_reason_required',
     'review_required': '23503:evidence_reference_not_in_tenant',
     'reconciliation_required': '23514:site_reconciliation_required',
     'foreign_review': '23503:evidence_reference_not_in_tenant',
     'not_live': '23514:effective_time_not_live',
     'from_active': 'CLOSED',
     'replay': True,
     'state': 'CLOSED',
     'scope_ended': True,
     'grant_revoked': {'cause': 'SITE_CLOSED', 'v': None, 'event': 'CLOSE'},
     'access_after_close': 'REVOKED',
     'pause_after_close': '23514:site_state_does_not_allow_pause',
     'resume_after_close': '23514:site_state_does_not_allow_resume',
     'close_again': '23514:site_state_does_not_allow_close',
     'grant_on_closed_site': '23503:support_scope_not_current_in_tenant',
     'reextend_scope': '23514:closed_site_scope_is_final',
     'delete_scope': '23514:closed_site_scope_is_final',
     'new_scope_for_closed_site': '23514:closed_site_scope_is_final',
     'definer_ends_business_scope_rows': '0',
     'business_close_with_open_site': '23514',
     'paused_grant_kept': None,
     'paused_access': 'SITE_PAUSED',
     'from_paused': 'CLOSED',
     'paused_grant_revoked': {'cause': 'SITE_CLOSED', 'v': None, 'event': 'CLOSE'},
     'business_close_after_site_closed': 'OK',
     'history_append_only': '23514'}),
    'roles': _eq({'c10_app_writer': {'public_writers': 5, 'internal': 0, 'tables': 0},
     'c10_app_reader': {'public_writers': 0, 'internal': 0, 'tables': 0},
     'writer_reads_table': '42501',
     'definer_owned': 6,
     'security_definer_outside_api': 3,
     'forced_rls': 2}),
    'audit_codes': _eq(['ACTIVE_GRANT', 'REVOKED', 'SITE_PAUSED'])
})


# M043 pack catalog and profile activation (Owner B-5, B-16, D-06 no default, D-09 held), re-pinned at 049 (slice D hold text; B-15 exact-release activation, Owner 2026-12-07): faithful holds and the hold_lifted_preview, pinned exactly.
register('profile_activation_postgres', [], {
    'faithful': _eq({'activate_exact_release_pass': {'assignments': 0, 'replayed': False, 'state': 'ACTIVE'},
 'activate_fail_verdict': '55000:HELD: activation proof is not a PASS evidence receipt',
 'activate_invalid': '23514:activation_request_invalid',
 'activate_mixed_release_pass': '55000:HELD: activation proof is not a PASS of the activation release',
 'activate_no_grant': '42501:authority held',
 'activate_not_live': '23514:effective_time_not_live',
 'activate_other_release_pass': '55000:HELD: activation proof is not a PASS of the activation release',
 'activate_without_pass_proof': '55000:HELD: activation proof is not a PASS evidence receipt',
 'activate_wrong_preview': '40001:preview_mismatch',
 'activation_release_bound': True,
 'assignments': 0,
 'compose_alpha': {'reasons': ['capability_not_registered:cap.alpha', 'method_version_unresolved:cap.alpha'],
                   'replayed': False,
                   'result': 'REJECTED'},
 'compose_duplicate_pack': '23514:compose_duplicate_pack_version',
 'compose_empty': {'reasons': [], 'result': 'COMPATIBLE'},
 'compose_invalid': '23514:compose_request_invalid',
 'compose_key_reused_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'compose_key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'compose_no_grant': '42501:authority held',
 'compose_replay': True,
 'compose_unknown_business': '23503:compose_subject_not_found',
 'holds': {'capability_check': 1,
           'capability_rows': 0,
           'pass_receipts': 2,
           'receipt_result_check': "CHECK (((result = ANY (ARRAY['OPEN'::text, 'NOT_RUN'::text])) OR ((result = ANY (ARRAY['PASS'::text, "
                                   "'FAIL'::text])) AND (authority_decision_id IS NOT NULL) AND (release_identity_id IS NOT NULL))))"},
 'mode_app_role_insert': '42501:permission denied for schema pro',
 'mode_history': '1=REFUSE,2=SUPERSEDE',
 'mode_initially': None,
 'mode_invalid': '23514:reactivation_setting_invalid',
 'mode_key_reused_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'mode_key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'mode_no_grant': '42501:authority held',
 'mode_out_of_order_insert': '23514:reactivation settings are contiguous',
 'mode_replay': True,
 'mode_row_delete': '23514:business_reactivation_setting identity is immutable',
 'mode_row_update': '23514:business_reactivation_setting identity is immutable',
 'mode_set': {'mode': 'REFUSE', 'replayed': False, 'seq': '1'},
 'mode_stale': '40001:stale_expected_version',
 'mode_switch': 'SUPERSEDE',
 'mode_unchanged': '23514:reactivation_mode_unchanged',
 'mode_unknown_business': '23503:business_not_found',
 'plans': 'f-1=REJECTED,f-2=ACTIVE',
 'preview_empty': {'eligibility': [], 'open_obligations': [], 'reactivation_mode': None},
 'preview_rejected_plan': '23514:activation_plan_not_previewable',
 'preview_unknown_plan': '23503:activation_plan_not_found',
 'retire_invalid': '23514:retire_request_invalid',
 'retire_no_grant': '42501:authority held',
 'retire_nothing_written': {'assignment_events': 0, 'retire_transitions': 0, 'transition_occurrences': 0},
 'retire_unknown_assignment': '23503:assignment_not_found',
 'security_definer_outside_api': 3,
 'superuser_assignment_insert': '23503:insert or update on table "capability_assignment" violates foreign key constraint '
                                '"capability_assignment_capability_id_fkey"',
 'superuser_capability_insert': '23514:new row for relation "capability" violates check constraint "capability_platform_attestation_dependency"',
 'superuser_pass_receipt': '23514:evidence_receipt identity is immutable',
 'transition_activate': '23514:activate_is_recorded_by_activate_profile_only',
 'transition_invalid': '23514:capability_transition_invalid',
 'transition_no_grant': '42501:authority held',
 'transition_unknown_assignment': '23503:assignment_not_found',
 'transition_without_review': '23514:capability_transition_invalid'}),
    'hold_lifted_preview': _eq({'acceptance': False,
 'lifted_holds': ['B-2 pol.capability CHECK(false)', 'B-15 aud.evidence_receipt result CHECK'],
 'holds_after_lift': {'capability_check': 0, 'receipt_result_check': None, 'capability_rows': 4, 'pass_receipts': 3},
 'compose': {'result': 'COMPATIBLE', 'members': 'cap.alpha:REQUIRED:ELIGIBLE,cap.beta:PACK:ELIGIBLE'},
 'preview': {'eligibility': [{'eligible': True, 'action_key': 'cap.alpha'}, {'eligible': True, 'action_key': 'cap.beta'}],
             'open_obligations': 0,
             'reactivation': {'mode': None, 'active_plan_id': None}},
 'activate_not_pass_proof': '55000:HELD: activation proof is not a PASS evidence receipt',
 'activate_other_release_pass': '55000:HELD: activation proof is not a PASS of the activation release',
 'activate_mixed_release_pass': '55000:HELD: activation proof is not a PASS of the activation release',
 'pack_proof_other_release': {'compose': 'COMPATIBLE', 'activate': '55000:HELD: pack proof is not a PASS of the activation release'},
 'activate': {'state': 'ACTIVE', 'assignments': 2, 'superseded': False, 'withdrawn': 0, 'replayed': False},
 'activate_replay': {'state': 'ACTIVE', 'assignments': 2, 'superseded': False, 'withdrawn': 0, 'replayed': True},
 'activate_again': '23514:activation_requires_PREVIEWED_plan',
 'd06': {'not_configured': '23514:business_reactivation_not_configured',
         'preview_after_mode_switch': '40001:preview_stale: eligibility, obligations or reactivation setting changed',
         'refuse': '23514:business_has_an_active_plan',
         'open_obligations_before': 2,
         'supersede_without_review': '23514:supersede_requires_review_policy_and_disposition',
         'supersede_unknown_disposition': '23503:evidence_reference_not_in_tenant',
         'supersede_wrong_policy': '55000:HELD: effect_basis_not_native',
         'supersede_review_of_other_digest': '55000:HELD: effect_basis_not_native',
         'supersede_self_approved': '55000:HELD: effect_basis_not_native',
         'supersede_waits_for_every_assignment_lock': True,
         'supersede': '55000:HELD: effect_basis_not_native',
         'after_supersede': {'plans': 'l-1=ACTIVE,l-2=PREVIEWED',
                             'old_assignments': ['ACTIVE', 'ACTIVE'],
                             'withdraw_events': None,
                             'transition_batch': None,
                             'repeat_supersede_same_plan': '55000:HELD: effect_basis_not_native',
                             'approval_reused_directly': '55000:HELD: effect_basis_not_native',
                             'open_assignments': 2,
                             'history_rows': 2},
         'switch_back_to_refuse': '23514:business_has_an_active_plan',
         'switch_back_keeps_active_plan': 'ACTIVE',
         'mode_history': '1=REFUSE,2=SUPERSEDE,3=REFUSE'},
 'c293': {'unapproved': '55000:HELD: effect_basis_not_native',
          'policy_mismatch': '55000:HELD: effect_basis_not_native',
          'unknown_disposition': '23503:evidence_reference_not_in_tenant',
          'not_live': '23514:effective_time_not_live',
          'self_approved': '55000:HELD: effect_basis_not_native',
          'pause': '55000:HELD: effect_basis_not_native',
          'replay': '55000:HELD: effect_basis_not_native',
          'key_reused_other_payload': '55000:HELD: effect_basis_not_native',
          'stale_version': '55000:HELD: effect_basis_not_native',
          'pause_from_paused': '40001:stale_expected_version',
          'eligibility_unchanged': True,
          'resume': '40001:stale_expected_version',
          'withdraw': '40001:stale_expected_version',
          'resume_from_withdrawn': '40001:stale_expected_version',
          'events': None,
          'superuser_event_out_of_order': '23514:capability assignment events are contiguous',
          'superuser_event_illegal_kind': '55000:capability assignment event RESUME not allowed from WITHDRAWN',
          'superuser_event_update': '23514:capability_assignment_event identity is immutable',
          'superuser_assignment_reopen': '55000:capability assignment history is immutable except closing an open assignment',
          'superuser_transition_delete': '23514:capability_transition identity is immutable',
          'app_role_event_insert': '42501:permission denied for schema pro',
          'probe_events': 1},
 'retire_pack': {'required_member': '23514:assignment_is_not_from_a_pack',
                 'unknown_disposition': '23503:evidence_reference_not_in_tenant',
                 'positive': 1,
                 'replay': True,
                 'already_closed': '23514:assignment_already_closed',
                 'state': 'WITHDRAWN',
                 'audit': [{'transition': 'RETIRE_PACK',
                            'actor_is_operator': True,
                            'decision_recorded': True,
                            'disposition_plan': True,
                            'effective_at': True,
                            'recorded_after': True,
                            'no_review_by_design': True,
                            'events': 'WITHDRAW#1:true',
                            'occurrence': True}],
                 'superuser_event_without_review': '23514:capability assignment event must carry its batch review (none only for '
                                                   'RETIRE_PACK)'},
 'd09': {'compose': 'COMPATIBLE',
         'members': 'cap.alpha:REQUIRED:ELIGIBLE,cap.beta:PACK:ELIGIBLE,cap.cond:CONDITIONAL:HELD',
         'activate': '55000:HELD: conditional method activation is held (D-09)'},
 'catalog_drift': {'activate': '40001:preview_stale: catalog changed',
                   'preview': '40001:catalog_changed_since_compose',
                   'compose': ['pack_incompatible:pack1']},
 'underscore_action_key': {'result': 'REJECTED', 'reasons': ['method_version_unresolved:cap_x', 'method_version_not_applicable']},
 'plan_row_rewrite': '55000:activation plan changes only by its state progression',
 'ledger_or_grant_side_effects': {'ledger_schemas': 'fin,inv,pay', 'ledger_rows': 0, 'platform_billing_rows': 0, 'authority_grants_created': 0},
 'security_definer_outside_api': 3}),
    'app_writer_executable': _eq('activate_profile,compose_profile,preview_activation,retire_pack,set_business_reactivation,transition_capability_assignment'),
    'api_owned_by_definer': _eq(8),
    'forced_rls': _eq(9)
})


# M044 platform commercial lifecycle (Owner B-1 synthetic-only lane producer, B-8/B-9 held, D-04 per plan version no default), pinned exactly.
register('commercial_lifecycle_postgres', [], {
    'plain': _eq({'no_live_marker': True,
 'lane_producer': '55000:TransitionActivationLane has no admitted executable producer',
 'lanes_on': {'OWNED_OPERATION': False,
              'INDEPENDENT_ONBOARDING': False,
              'COMMERCIAL_BILLING': False,
              'PUBLIC_CHANNEL': False,
              'PROVIDER': False,
              'PAID_INFRA': False,
              'IMG_BRIDGE': False},
 'superuser_lane_insert': '55000:TransitionActivationLane has no admitted executable producer',
 'superuser_independent_class': '55000:qualified native class writer unavailable for this class',
 'publish_without_platform_grant': '42501:platform_authority_not_current',
 'operational_root': 'OPERATIONAL',
 'operational_review': '42501:platform_authority_not_current',
 'operational_publish': '42501:platform_authority_not_current',
 'operational_rows': 0,
 'lane_rows': 0,
 'security_definer_outside_api': 3}),
    'lanes': _eq({'before': {'OWNED_OPERATION': False,
            'INDEPENDENT_ONBOARDING': False,
            'COMMERCIAL_BILLING': False,
            'PUBLIC_CHANNEL': False,
            'PROVIDER': False,
            'PAID_INFRA': False,
            'IMG_BRIDGE': False},
 'no_producer_for_lane': '55000:HELD: no synthetic producer for this lane',
 'invalid_state': '23514:lane_request_invalid',
 'no_platform_grant': '42501:platform_authority_not_current',
 'review_of_other_request': '42501:lane_review_not_independent_synthetic_approval',
 'self_review': '42501:lane_review_not_independent_synthetic_approval',
 'reviewer_without_grant': '42501:platform_authority_not_current',
 'on': {'lane': 'INDEPENDENT_ONBOARDING', 'state': 'ACTIVE', 'revision': '1', 'replayed': False},
 'replay': True,
 'key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'review_reused_new_key': '40001:stale_expected_revision',
 'other_actor_same_key': '23505:idempotency_key_reused_by_another_actor',
 'operator_without_grant': '42501:platform_authority_not_current',
 'after_on': True,
 'superuser_insert_still_held': '55000:TransitionActivationLane has no admitted executable producer',
 'app_role_insert': '42501:permission denied for schema sas',
 'lane_row_update': '23514:activation_policy_version identity is immutable'}),
    'provision': _eq({'lane_off': '55000:HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE',
 'no_grant': '42501:platform_authority_not_current',
 'review_of_other_request': '42501:provisioning_review_not_independent_approval_of_this_request',
 'self_review': '42501:provisioning_review_not_independent_approval_of_this_request',
 'positive': {'tenant_class': 'INDEPENDENT', 'replayed': False},
 'replay': True,
 'key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'review_reused_new_key': '23505:provisioning_review_already_consumed',
 'already_classified': '23514:tenant_already_classified',
 'consent_from_other_tenant': '23503:evidence_reference_not_in_tenant',
 'class_now': 'INDEPENDENT',
 'superuser_independent_class': '55000:qualified native class writer unavailable for this class',
 'class_row_update': '23514:tenant_class_history identity is immutable'}),
    'plans': _eq({'free_no_payable': {'state': 'PUBLISHED_CANDIDATE', 'replayed': False},
 'replay': True,
 'key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'review_reused_new_key': '23505:plan_review_already_consumed',
 'free_zero_informational': 'PUBLISHED_CANDIDATE',
 'free_not_configured': 'PUBLISHED_CANDIDATE',
 'paid_candidate': 'PUBLISHED_CANDIDATE',
 'free_nonzero_price': '23514:plan_price_floor',
 'paid_zero_price': '23514:plan_price_floor',
 'paid_with_free_statement': '23514:free_statement_only_on_free_plan',
 'unknown_free_statement': '23514:plan_request_invalid',
 'held_capability': '55000:HELD: held capability cannot be published in a plan',
 'review_of_other_request': '42501:plan_review_not_independent_approval_of_this_request',
 'self_review': '42501:plan_review_not_independent_approval_of_this_request',
 'no_grant': '42501:platform_authority_not_current',
 'review_validity_over_24h': '23514:platform_review_invalid',
 'review_validity_past': '23514:platform_review_invalid',
 'expired_review': '42501:platform_review_expired',
 'revoked_reviewer': '42501:platform_review_reviewer_not_current',
 'published_plan_update': '55000:published plan version is immutable',
 'unpublished_fixture_plan_update': 'ALLOWED',
 'free_statement_by_version': {'free-a/1': 'NO_PAYABLE', 'free-n/1': 'UNSET', 'free-z/1': 'ZERO_INFORMATIONAL', 'paid-std/1': 'UNSET'}}),
    'subscription': _eq({'eligible_before': False,
 'unclassified_tenant': '55000:HELD: platform subscription requires a current INDEPENDENT tenant class',
 'no_grant': '42501:authority held',
 'paid_plan_on_free_transition': '23514:free_transition_requires_zero_price_plan',
 'invalid_interval': '23514:subscription_request_invalid',
 'unknown_transition': '23514:subscription_request_invalid',
 'activate_paid_lane_off': '55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE',
 'renew_paid_without_commercial_review': '23514:subscription_request_invalid',
 'schedule_plan_change': '55000:HELD: no selected executor applies a future-effective plan change (B-14)',
 'unapproved': '42501:review_not_an_approval_of_this_effect',
 'approval_of_other_transition': '42501:review_not_an_approval_of_this_effect',
 'policy_mismatch': '23514:review_policy_version_mismatch',
 'activate': {'state': 'ACTIVE', 'effects': 3, 'replayed': False},
 'replay': {'state': 'ACTIVE', 'effects': 3, 'replayed': True},
 'key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'stale_version': '40001:stale_expected_version',
 'approval_reused_directly': '55000:HELD: effect_basis_not_native',
 'eligible_after_activate': {'alpha': True, 'beta': True, 'uncovered': False},
 'plan_entitlements': 2,
 'self_approval': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'suspend': {'state': 'SUSPENDED', 'effects': 1, 'replayed': False},
 'eligible_after_suspend': False,
 'resume': {'state': 'ACTIVE', 'effects': 3, 'replayed': False},
 'eligible_after_resume': True,
 'propose_paid': {'state': 'ACTIVE', 'effects': 1, 'replayed': False},
 'eligible_after_proposal': True,
 'cancel': {'state': 'CANCELLED', 'effects': 1, 'replayed': False},
 'eligible_after_cancel': False,
 'state_now': 'CANCELLED',
 'term_states': 'ACTIVE,SUSPENDED,ACTIVE,CANCELLED,PROPOSED',
 'superuser_subscription_insert': '55000:qualified native entitlement writer unavailable',
 'superuser_plan_entitlement': '55000:qualified native entitlement writer unavailable for this source',
 'superuser_entitlement_rewrite': '55000:qualified native entitlement writer unavailable',
 'superuser_term_rewrite': '55000:qualified native entitlement writer unavailable',
 'app_role_term_insert': '42501:permission denied for schema sas'}),
    'd04': _eq({'option_a_no_payable': 'NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)',
 'option_b_zero_informational': '55000:HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)',
 'concurrent_overlapping_subscription': '23514:tenant_has_an_overlapping_subscription_term',
 'option_b_cancelled': 'CANCELLED',
 'not_configured': '23514:free_statement_not_configured',
 'not_configured_cancelled': 'CANCELLED',
 'switch_published': 'PUBLISHED_CANDIDATE',
 'switch_existing_subscription_keeps_version': 'NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)',
 'switch_new_subscription': '55000:HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)',
 'configure_published': 'PUBLISHED_CANDIDATE',
 'unset_version_subscription_still_refused': '23514:free_statement_not_configured',
 'configured_version_subscription': 'NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)',
 'open_obligations': 0,
 'paid_proposal_new_subscription': {'state': 'PROPOSED', 'effects': 1, 'replayed': False},
 'paid_proposal_access': False,
 'paid_invoice_lane_off': '55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE',
 'no_grant': '42501:platform_authority_not_current',
 'unknown_subscription': '23503:subscription_not_found'}),
    'renewal': _eq({'renew': {'state': 'ACTIVE', 'effects': 2, 'replayed': False},
 'renew_row_not_switched': {'term_kept': True, 'plan_kept': True, 'state': 'ACTIVE', 'version': 2},
 'renewed_state_after_original_end': 'ACTIVE',
 'renewed_eligible_after_original_end': True,
 'renew_twice_from_original_end': '23514:renewal_must_continue_the_active_term',
 'renew_onto_other_plan': '55000:HELD: a renewal onto another plan version is a future-effective plan change (B-14)',
 'cancel_up_to_original_end_only': '23514:cut_over_must_keep_term_end_and_plan',
 'cancel': {'state': 'CANCELLED', 'effects': 3, 'replayed': False},
 'cancelled_eligible_now': False,
 'cancelled_state_after_original_end': 'CANCELLED',
 'cancelled_eligible_after_original_end': False,
 'cancelled_terms': 'ACTIVE,CANCELLED,CANCELLED',
 'cancelled_entitlements': 'ACTIVE,VOID',
 'suspend': {'state': 'SUSPENDED', 'effects': 3, 'replayed': False},
 'suspended_eligible_now': False,
 'suspended_state_after_original_end': 'SUSPENDED',
 'suspended_eligible_after_original_end': False,
 'resume_to_original_end_only': '23514:resume_restores_exactly_the_suspended_span',
 'resume': {'state': 'ACTIVE', 'effects': 2, 'replayed': False},
 'resumed_eligible_now': True,
 'resumed_state_after_original_end': 'ACTIVE',
 'resumed_eligible_after_original_end': True,
 'resumed_terms': 'ACTIVE,SUSPENDED,ACTIVE,CANCELLED',
 'final_cancel': {'state': 'CANCELLED', 'effects': 1, 'replayed': False},
 'final_state_after_original_end': 'CANCELLED',
 'final_terms': 'ACTIVE,SUSPENDED,ACTIVE,CANCELLED,CANCELLED',
 'final_entitlements': 'ACTIVE,ACTIVE,VOID',
 'renew_from_voided_instant': {'state': 'ACTIVE', 'effects': 2, 'replayed': False},
 'voided_and_live_at_that_instant': 'ACTIVE,VOID',
 'renewed_y_cancelled': 'CANCELLED',
 'superuser_void_rewrite': '55000:qualified native entitlement writer unavailable'}),
    'settlement': _eq({'lanes_off': {'provider_receipt': '55000:HELD: PROVIDER lane is not ACTIVE (no activated adapter)',
               'cash_receipt': '55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE',
               'manual_bank_refund': '55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE',
               'credit_note': '55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE'},
 'refund_without_original': '23514:settlement_request_invalid',
 'credit_note_with_channel': '23514:settlement_request_invalid',
 'zero_amount': '23514:settlement_amount_must_be_positive (FREE yields no payable)',
 'no_grant': '42501:platform_authority_not_current',
 'billing_direct_insert': {'issuer_binding': '55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)',
                           'platform_invoice': '55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)',
                           'platform_invoice_line': '55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY '
                                                    'posting)',
                           'platform_settlement': '55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY '
                                                  'posting)',
                           'issuer_posting_receipt': '55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY '
                                                     'posting)'}}),
    'lanes_on': _eq({'COMMERCIAL_BILLING': 'ACTIVE',
 'PROVIDER': 'ACTIVE',
 'lanes': {'OWNED_OPERATION': False,
           'INDEPENDENT_ONBOARDING': True,
           'COMMERCIAL_BILLING': True,
           'PUBLIC_CHANNEL': False,
           'PROVIDER': True,
           'PAID_INFRA': False,
           'IMG_BRIDGE': False},
 'activate_paid': '55000:HELD: no admitted issuer binding / commercial activation review writer (B-8)',
 'paid_invoice': '55000:HELD: issuer binding and FIN/PAY posting not admitted (B-8, B-9)',
 'settlement': {'provider_receipt': '23503:platform_invoice_not_found',
                'cash_receipt': '23503:platform_invoice_not_found',
                'manual_bank_refund': '23503:platform_invoice_not_found',
                'credit_note': '23503:platform_invoice_not_found'}}),
    'switch_off': _eq({'disabled': '2',
 'lane_on': False,
 'new_onboarding': '55000:HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE',
 'existing_class': 'INDEPENDENT',
 'existing_tenant_can_still_subscribe': 'ACTIVE',
 'lane_revisions': 'COMMERCIAL_BILLING#1=ACTIVE,INDEPENDENT_ONBOARDING#1=ACTIVE,INDEPENDENT_ONBOARDING#2=DISABLED,PROVIDER#1=ACTIVE'}),
    'lane_revision': _eq({'disable': '2',
 'stale_approval_old_revision': '40001:stale_expected_revision',
 'stale_approval_current_revision': '42501:lane_review_not_independent_synthetic_approval',
 'lane_still_off': False,
 'same_reviewer_reapproves': '3',
 'lane_on_again': True}),
    'marker_death': _eq({'live_marker': 'dead',
 'lanes': {'OWNED_OPERATION': False,
           'INDEPENDENT_ONBOARDING': False,
           'COMMERCIAL_BILLING': False,
           'PUBLIC_CHANNEL': False,
           'PROVIDER': False,
           'PAID_INFRA': False,
           'IMG_BRIDGE': False},
 'lane_producer': '55000:TransitionActivationLane has no admitted executable producer',
 'publish': '42501:platform_authority_not_current',
 'plan_eligible': False,
 'activate': '55000:HELD: platform commercial state requires the live synthetic marker',
 'renew': '55000:HELD: platform commercial state requires the live synthetic marker',
 'history_kept': 'ACTIVE',
 'live_again': True,
 'lanes_again': True,
 'plan_eligible_again': True}),
    'suspended_tenant': _eq({'s6_cancelled': 'CANCELLED',
 'cancel_cut_before_current_term_start': '23514:cut_over_must_follow_the_current_term_start',
 'xa_cancel': {'state': 'CANCELLED', 'effects': 1, 'replayed': False},
 'suspend_cut_before_current_term_start': '23514:cut_over_must_follow_the_current_term_start',
 'xb_suspend': {'state': 'SUSPENDED', 'effects': 1, 'replayed': False},
 'short_term': {'state': 'ACTIVE', 'effects': 3, 'replayed': False},
 'platform_branch_for_active_tenant': '55000:HELD: the platform renewal branch serves only a SUSPENDED tenant; an ACTIVE tenant renews through '
                                      'TransitionPlatformSubscription',
 'lapsed_state': 'EXPIRED',
 'cancelled_state_after_span': 'CANCELLED',
 'suspended_state_after_span': 'SUSPENDED',
 'tenant_renew_after_cancelled_span': '23514:renewal_must_continue_the_active_term',
 'tenant_admin_renew_while_suspended': '42501:authority held',
 'tenant_admin_activate_while_suspended': '42501:authority held',
 'platform_no_grant': '42501:platform_authority_not_current',
 'platform_renew_cancelled': '23514:platform_renewal_refused_for_a_cancelled_or_suspended_subscription',
 'platform_renew_suspended': '23514:platform_renewal_refused_for_a_cancelled_or_suspended_subscription',
 'cancelled_terms': 'ACTIVE,CANCELLED',
 'suspended_terms': 'ACTIVE,SUSPENDED',
 'eligible_after_refusals': False,
 'platform_self_review': '42501:platform_renewal_review_not_independent_approval_of_this_request',
 'platform_other_plan': '55000:HELD: a renewal onto another plan version is a future-effective plan change (B-14)',
 'platform_renew': {'state': 'ACTIVE', 'renewal_kind': 'LAPSED', 'effects': 3, 'replayed': False},
 'platform_replay': {'state': 'ACTIVE', 'renewal_kind': 'LAPSED', 'effects': 3, 'replayed': True},
 'platform_review_reused': '23505:platform_renewal_review_already_consumed',
 'state_now': 'ACTIVE',
 'plan_eligible': True,
 'term_link': True,
 'platform_renew_continue': {'state': 'ACTIVE', 'renewal_kind': 'CONTINUE', 'effects': 3, 'replayed': False},
 'terms': 'ACTIVE,ACTIVE,ACTIVE',
 'tenant_state': {'state': 'SUSPENDED', 'unchanged': True},
 'xl_cancel': 'CANCELLED',
 'platform_replay_after_cancel': {'state': 'CANCELLED', 'renewal_kind': 'LAPSED', 'effects': 3, 'replayed': True}}),
    'security_definer_outside_api': _eq(3),
    'api_functions_owned_by_definer': _eq(17),
    'app_writer_executable': _eq('issue_platform_invoice,provision_independent_tenant,publish_platform_plan,record_platform_settlement,renew_platform_subscription,review_platform_command,transition_activation_lane,transition_platform_subscription'),
    'forced_rls': _eq(11)
})

# M045 tenant suspension (SuspendTenant / ResumeTenant, append-only sas.tenant_lifecycle, TERMINAL support effect; Owner Q-1/Q-2 open), pinned exactly.
register('tenant_suspension_postgres', [], {
    'fixture': _eq({'A_class': 'INDEPENDENT', 'B_class': 'OWNED_EMPIRE', 'X_class': None, 'A_subscription': 'ACTIVE', 'marker_live': True}),
    'roles': _eq({'new_security_definer_outside_api': 0,
 'api_definer_owned_pinned': 7,
 'app_writer_executable': 'platform_suspend_tenant,resume_tenant,suspend_tenant',
 'app_reader_executable': 0,
 'public_execute': 0,
 'forced_rls': True,
 'app_table_privileges': 0,
 'app_update_tenant': False,
 'writer_reads_history': '42501:permission denied for schema sas',
 'writer_calls_transition': '42501:permission denied for function _tenant_transition',
 'writer_calls_revoke': '42501:permission denied for function _revoke_support',
 'writer_calls_actor': '42501:permission denied for function _platform_tenant_actor'}),
    'baseline': _eq({'A_s1_terminal': 'ACTIVE_GRANT',
 'A_s2_reversible': 'ACTIVE_GRANT',
 'B_s3_reversible': 'ACTIVE_GRANT',
 'B_s4_legacy': 'ACTIVE_GRANT',
 'X_s5_terminal': 'ACTIVE_GRANT'}),
    'platform_refusals': _eq({'tenant_member_without_platform_grant': '42501:platform_authority_not_current',
 'tenant_owner_without_platform_grant': '42501:platform_authority_not_current',
 'root_principal_holding_grant': '42501:platform_authority_not_current',
 'resume_only_grant': '42501:platform_authority_not_current',
 'unknown_subject': '42501:platform_authority_not_current',
 'null_tenant': '42501:platform_authority_not_current',
 'nonexistent_tenant': '23503:tenant_not_found',
 'owned_tenant_held': '55000:HELD: an owned tenant has no commercial suspension; its separate explicit security/operational hold has no contract',
 'unresolved_class_held': '55000:HELD: tenant class is not resolved; commercial suspension needs a current INDEPENDENT class',
 'missing_reason': '23514:tenant_suspension_reason_required',
 'foreign_policy': '23503:tenant_suspension_policy_not_in_force',
 'absent_policy': '23503:tenant_suspension_policy_not_in_force',
 'stale_version': '23514:tenant_version_conflict',
 'backdated': '23514:effective_time_not_live',
 'future_dated': '23514:effective_time_not_live',
 'invalid_key': '23514:idempotency_key_invalid',
 'nothing_written': True}),
    'platform_suspend': _eq({'suspend': {'state': 'SUSPENDED', 'version': 2, 'evidence': 0, 'effects': 1, 'replayed': False},
 'projection': 'SUSPENDED v1',
 'event': {'seq': 1,
           'kind': 'SUSPEND',
           'basis': 'COMMERCIAL',
           'tenant_class': 'INDEPENDENT',
           'branch': 'PLATFORM',
           'actor_is_psusp': True,
           'grant_and_root_recorded': True,
           'decision': None,
           'policy_recorded': True,
           'effective_at_is_stated': True,
           'version_next': True,
           'reason': ' arrears  '},
 'terminal_revoked': True,
 'untouched': True,
 'grant_rows_unchanged': True,
 'access': {'A_s1_terminal': 'REVOKED', 'A_s2_reversible': 'TENANT_NOT_ACTIVE', 'X_s5_terminal': 'ACTIVE_GRANT'},
 'replay': {'state': 'SUSPENDED', 'version': 2, 'evidence': 0, 'effects': 1, 'replayed': True},
 'other_actor_same_key': '23505:idempotency_key_reused_by_another_actor',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'suspend_suspended': '23514:tenant_state_does_not_allow_suspend',
 'one_event_one_revocation': 'SUSPEND/1',
 'owner_cannot_act': '42501:authority held',
 'term_keeps_running': 'ACTIVE',
 'plan_entitlements_unchanged': {'a': 1, 'n': 1}}),
    'tenant_suspend': _eq({'member_without_grant': '42501:authority held',
 'outsider': '42501:authority held',
 'other_tenant_scope': '42501:authority held',
 'empty_reason': '23514:tenant_suspension_reason_required',
 'foreign_policy': '23503:tenant_suspension_policy_not_in_force',
 'stale_version': '23514:tenant_version_conflict',
 'backdated': '23514:effective_time_not_live',
 'suspend_without_expected_version': {'state': 'SUSPENDED', 'version': 2, 'evidence': 0, 'effects': 0, 'replayed': False},
 'event': {'kind': 'SUSPEND',
           'basis': 'TENANT_ADMINISTRATOR',
           'tenant_class': 'OWNED_EMPIRE',
           'branch': 'TENANT',
           'actor_is_owner': True,
           'decision': 'SuspendTenant:true',
           'platform_grant': None},
 'revocations': 0,
 'access': {'B_s3_reversible': 'TENANT_NOT_ACTIVE', 'B_s4_legacy': 'TENANT_NOT_ACTIVE'},
 'own_key_replay_after_suspension': {'state': 'SUSPENDED', 'version': 2, 'evidence': 0, 'effects': 0, 'replayed': True},
 'own_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'other_subject_same_key': '42501:authority held',
 'new_suspension_of_suspended': '42501:authority held'}),
    'resume': _eq({'platform_scoped_grant': '42501:platform_authority_not_current',
 'grant_for_other_tenant_x': '42501:platform_authority_not_current',
 'grant_for_other_tenant_b': '42501:platform_authority_not_current',
 'suspend_grant_holder': '42501:platform_authority_not_current',
 'tenant_owner': '42501:platform_authority_not_current',
 'expected_version_missing': '23514:tenant_expected_version_required',
 'stale_version': '23514:tenant_version_conflict',
 'foreign_review': '23503:evidence_reference_not_in_tenant',
 'no_review': '23503:evidence_reference_not_in_tenant',
 'empty_reconciliation': '23514:tenant_reconciliation_required',
 'duplicate_reconciliation': '23514:tenant_reconciliation_required',
 'null_reconciliation': '23514:tenant_reconciliation_required',
 'foreign_reconciliation': '23503:evidence_reference_not_in_tenant',
 'reconciliations_1001': '23514:tenant_reconciliation_required',
 'backdated': '23514:effective_time_not_live',
 'review_registered_by_resumer': '42501:tenant_resume_review_not_independent',
 'review_registered_by_suspender': '42501:tenant_resume_review_not_independent',
 'still_suspended': 'SUSPENDED:true',
 'resume_independent': {'state': 'ACTIVE', 'version': 3, 'evidence': 3, 'effects': 0, 'replayed': False},
 'event': {'kind': 'RESUME',
           'basis': None,
           'resume_basis_kind': 'SUBSCRIPTION_TERM',
           'resume_basis_is_current_term': True,
           'review_recorded': True,
           'reconciliations': 2,
           'actor_is_presA': True,
           'version_next': True},
 'projection': 'ACTIVE',
 'history_state': 'ACTIVE,SUSPENDED,SUSPENDED,ACTIVE',
 'access': {'A_s1_terminal': 'REVOKED', 'A_s2_reversible': 'ACTIVE_GRANT'},
 'revocation_row_kept': 1,
 'replay': {'state': 'ACTIVE', 'version': 3, 'evidence': 3, 'effects': 0, 'replayed': True},
 'same_key_other_reconciliations': '23505:idempotency_key_reused_with_different_payload',
 'resume_active': '23514:tenant_state_does_not_allow_resume',
 'owner_acts_again': 'OK',
 'owned_grant_for_other_tenant': '42501:platform_authority_not_current',
 'resume_owned': {'state': 'ACTIVE', 'version': 3, 'evidence': 2, 'effects': 0, 'replayed': False},
 'owned_basis': 'OWNED_MEMBERSHIP:true',
 'owned_access': {'B_s3_reversible': 'ACTIVE_GRANT', 'B_s4_legacy': 'ACTIVE_GRANT'},
 'owned_suspended_again': {'state': 'SUSPENDED', 'version': 4, 'evidence': 0, 'effects': 1, 'replayed': False},
 'owned_terminal_revoked_with_decision': 1,
 'owned_membership_ended': '23514:owned_membership_not_current'}),
    'concurrency': _eq({'reader_first_writer_waited': True,
 'reader_first_reader_saw': ['ACTIVE_GRANT', 'ACTIVE_GRANT'],
 'reader_first_writer': 'SUSPENDED',
 'reader_first_after': 'TENANT_NOT_ACTIVE',
 'writer_first_reader_waited': True,
 'writer_first_writer': 'ACTIVE',
 'writer_first_reader_saw': 'ACTIVE_GRANT'}),
    'verified_subject': _eq({'tenant_suspend': '42501:subject is not verified in this transaction',
 'platform_suspend': '42501:subject is not verified in this transaction',
 'resume': '42501:subject is not verified in this transaction',
 'keys_left': 0}),
    'read_committed': _eq({'platform_suspend_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot '
                                     'prove current authority',
 'tenant_suspend_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove '
                                'current authority'}),
    'marker_death': _eq({'live_marker': 'dead',
 'resume_owned': '42501:platform_authority_not_current',
 'platform_suspend_independent': '42501:platform_authority_not_current',
 'tenant_branch_unaffected': 'SUSPENDED_THEN_ROLLED_BACK',
 'live_again': True,
 'A_after': 'ACTIVE'}),
    'unresolved_class': _eq({'tenant_admin_suspend': '55000:HELD: tenant class is not resolved; a suspension needs a current class to be resumable',
 'nothing_written': 'ACTIVE:null:0'}),
    'no_history_suspension': _eq({'resume_writer': '55000:HELD: this suspension has no admitted resolution path',
 'forged_resume_event': '23514:tenant_lifecycle_basis_not_resumable',
 'superuser_flip': '23514:tenant_suspension_changes_only_through_its_lifecycle',
 'state': 'SUSPENDED'}),
    'lapsed_term': _eq({'A_state': 'ACTIVE',
 'cancel': 'CANCELLED',
 'short_term': 'ACTIVE',
 'suspend': {'state': 'SUSPENDED', 'version': 6, 'evidence': 0, 'effects': 0, 'replayed': False},
 'own_administrators_cannot_renew': '42501:authority held',
 'term_state_now': 'EXPIRED',
 'resume_after_lapse': '23514:tenant_entitlement_not_current',
 'cancelled_state_now': 'CANCELLED',
 'platform_renewal_of_cancelled': '23514:platform_renewal_refused_for_a_cancelled_or_suspended_subscription',
 'platform_renewal': {'state': 'ACTIVE', 'renewal_kind': 'LAPSED', 'effects': 2, 'replayed': False},
 'tenant_still_suspended': 'SUSPENDED',
 'resume_after_platform_renewal': {'state': 'ACTIVE', 'version': 7, 'evidence': 2, 'effects': 0, 'replayed': False},
 'resume_basis_is_renewed_term': True,
 'A_final': 'ACTIVE:SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME'}),
    'integrity': _eq({'superuser_flip_into_suspended': '23514:tenant_suspension_changes_only_through_its_lifecycle',
 'superuser_flip_out_of_suspended': '23514:tenant_suspension_changes_only_through_its_lifecycle',
 'superuser_flip_same_version': '23514:tenant_suspension_changes_only_through_its_lifecycle',
 'superuser_suspended_to_closed': '23514:tenant_suspension_changes_only_through_its_lifecycle',
 'definer_flip': '23514:tenant_suspension_changes_only_through_its_lifecycle',
 'definer_other_state': '42501:new row violates row-level security policy for table "tenant"',
 'history_update': '23514:tenant_lifecycle identity is immutable',
 'history_delete': '23514:tenant_lifecycle identity is immutable',
 'history_truncate': '23514:tenant_lifecycle identity is immutable',
 'forged_tenant_event_without_own_decision': "23514:tenant lifecycle event requires the actor's own SuspendTenant decision at the tenant root",
 'forged_platform_event_wrong_capability': '23514:tenant lifecycle event requires a current live synthetic platform grant for the exact capability '
                                           'and scope',
 'forged_commercial_of_owned_class': '23514:new row for relation "tenant_lifecycle" violates check constraint "tenant_lifecycle_branch"',
 'forged_resume_self_reviewed': '23514:tenant_resume_review_not_independent',
 'forged_tenant_suspended_revocation': '23514:support_revocation_cause_mismatch',
 'tenant_suspended_without_setting': '23514:support_revocation_cause_mismatch',
 'consent_withdrawn_without_decision': '23514:new row for relation "support_revocation" violates check constraint "support_revocation_authority"',
 'tenant_cause_through_site_helper': '23514:support_revocation_cause_invalid',
 'histories': {'A': 'SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME', 'B': 'SUSPEND,RESUME,SUSPEND', 'X': None},
 'revocations': {'A': 2, 'B': 1, 'X': 0},
 'memberships_untouched': True,
 'plan_entitlements_only_from_044': True,
 'other_tenant_untouched': 'ACTIVE:ACTIVE_GRANT'}),
    'review_fixes': _eq({'s1_review_older_than_suspension': '23514:tenant_resume_review_not_fresh',
 's1_review_is_a_reconciliation': '23514:tenant_resume_review_is_a_reconciliation',
 'c3_replay_reordered_reconciliations': {'state': 'ACTIVE', 'version': 3, 'evidence': 3, 'effects': 0, 'replayed': True},
 'c3_stored_set_sorted': True,
 'c2_decision_reused_by_forged_event': '23505:duplicate key value violates unique constraint "tenant_lifecycle_decision_once"',
 's1_review_already_used': '23505:tenant_resume_review_already_used',
 's3_tenant_admin_suspend_of_unclassified': '55000:HELD: tenant class is not resolved; a suspension needs a current class to be resumable',
 'c1_tenant_created_suspended': '23514:tenant_suspension_changes_only_through_its_lifecycle',
 's2': {'suspend_1': 'SUSPENDED',
        'renewal_first_resume_wait': 'advisory',
        'renewal_first_renewal': 'CONTINUE:ACTIVE',
        'renewal_first_resume': 'ACTIVE',
        'renewal_first_completion_order': 'renewal,resume',
        'suspend_2': 'SUSPENDED',
        'resume_first_renewal_wait': 'advisory',
        'resume_first_resume': 'ACTIVE',
        'resume_first_renewal': '55000:HELD: the platform renewal branch serves only a SUSPENDED tenant; an ACTIVE tenant renews through '
                                'TransitionPlatformSubscription',
        'renewals_recorded': 'ts-renew-s2a',
        'A_final': 'ACTIVE:SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME'},
 'm1_owner_version_rewind_relift': '23514:tenant_version_must_advance_by_one',
 'm1_definer_version_rewind_relift': '23514:tenant_version_must_advance_by_one',
 'm1_owner_version_jump': '23514:tenant_version_must_advance_by_one',
 'm1_definer_version_rewind': '23514:tenant_version_must_advance_by_one',
 'm1_B_unchanged': 'SUSPENDED:v4'}),
    'plain': _eq({'no_live_marker': True,
 'no_root': '42501:platform_authority_not_current',
 'root_classification': 'OPERATIONAL',
 'operational_grants_classified': 'OPERATIONAL,OPERATIONAL',
 'operational_root_platform_suspend': '42501:platform_authority_not_current',
 'operational_root_no_grant': '42501:platform_authority_not_current',
 'operational_tenant_grant_resume': '42501:platform_authority_not_current',
 'lifecycle_rows': 0}),
    'precondition': _eq({'without_044': 'refused: 045 requires 044', 'nothing_applied': 't'}),
    'restore': _eq({'owner_acl_policy_census_equal': True,
 'row_census_equal': True,
 'fk_unvalidated_over_total': '0/1758',  # 388 through 047; +14 FKs at 048; +32 FKs at 049; +37 FKs at 050; +20 FKs at 051; +7 FKs at 052; +16 FKs at 053; +13 FKs at 054; +57 FKs at 055; B03 (provisional): +9 at 058, +12 at 059, +14 at 060, +2 at 061, +18 at 062, +15 at 063, +25 at 064; +5 at 065 (HW1); +0 at 066 (HW2); UI screens: +0 at 067..078; TR (Q04, lane numbers 067..071): +0 at 079 (HW3), +0 at 080 (HW4), +1 at 081 (HW5), +1 at 082 (HW6), +0 at 083 (TR-001); B04 (Q06, FIN lane numbers 067..069): +24 at 084 (B04-S1), +0 at 085 (LEAD-K3-UNION), +9 at 086 (B04-S2), +8 at 087 (B04-S3); Q07: +32 at 088 (B04-S4), +31 at 089, +148 at 090, +145 at 091, +15 at 092, +58 at 093, +26 at 094, +86 at 095, +112 at 096 (B04-S12), total measured on 001..099 = 0/1381, one more than the handoff patches sum (653), 097..100 add no REFERENCES clause; UI-07/UI-13 B04 reads (Q08): +0 at 101..102; G-FIN-02 (FIN lane 082): +15 at 103 (B04-S7-MD1), measured on 001..103 = 0/1396; B03-S4-R1: +0 at 104; RD-082 opening pair (Control CORE10_Q_BATON_CONTROL_3 C3-08): +1 at 105 (B03-RD082-R1, ops.artifact_typed_subject.opening_import_intent_id), measured on 001..105 = 0/1397; B04-H21-DEMO-MARKER (H-2.1, Owner H-13.5): +1 at 107 (foundation.demo_environment_binding.marker_id), measured on 001..107 = 0/1398; B03-C168 (K-130): +2 at 112 (mdm.attribute_version.synthetic_marker_id, iam.grantable_action_history.action_key), measured on 001..112 = 0/1400; B04-E1-JOURNAL (card #169): +3 at 113 (fin.journal.synthetic_marker_id, fin.journal_line business and site of business), measured on 001..113 = 0/1403; +0 at 114; +9 at 115 (K-133 mdm.business_item_profile: tenant, synthetic marker, business, item, stock / purchase / sales units, predecessor, command receipt), measured on 001..115 = 0/1412; +2 at 131 (B02-H2136-WORKSPACE-OWNER); +6 at 132 (B04-K158-DEFAULT-APPROVAL); +2 at 134 (B04-K156-EFFECT-SUBJECT); +1 at 136 (B04-E4-RECEIPT-NOTE); +1 at 141 (B04-K138-DIRECT-PURCHASE); +2 at 143 (B04-W2-INVOICE-POST); +5 at 144 (B04-W3-SUPPLIER-PAYMENT); +7 at 146 (B04-W2-RESOLVE-MATCH); +3 at 147 (B04-W3-BANK-ACCOUNT); +13 at 150 (B04-W4-CASH-SHIFT); +2 at 151 (B04-W4-CASH-PAYMENT); +1 at 152 (B04-W4-CASH-COMMANDS); +1 at 158 (B04-E5-STOCK-SHEET); +7 at 159 (B04-E5-ISSUE-WASTE); +1 at 160 (B04-E6-COUNT); +7 at 165 (B04-ENG-BUSINESS-OPTION); +2 at 166 (B04-E7-LOTS-FEFO); +16 at 167 (B04-W4-EXPENSE); +8 at 172 (B04-W4-EXPENSE-BACK); +9 at 175 (B05-SALES-SETTINGS); +19 at 176 (B05-5-PRICE-LIST); +21 at 177 (B05-3-COUNTER-SALE); +10 at 180 (B05-7-SALE-TAKEN-BACK); +1 at 181 (B05-CASH-REFUND); +15 at 184 (B05-8-PART-RETURNED); +1 at 185 (B05-CASH-BACK-FOR-PART); +1 at 187 (B05-RETURN-SLIP); +1 at 190 (B05-CUSTOMER-ADVANCE); +6 at 194 (B04-ENG-LOT-DATE); +3 at 195 (B04-ENG-SLIP-WITHDRAW); +14 at 196 (B05-1-RECIPE); +3 at 202 (B04-TENANT-LINKS); +8 at 210 (B04-W4-EXPENSE-ACCOUNT); +1 at 211 (B04-W4-BANK-RETURN); +25 at 213 (B05-2-ORDER); +19 at 214 (B05-2-YIELD); +33 at 215 (B05-2-TRANSFORM); +12 at 216 (B05-2-UNDO); +4 at 217 (B04-ENG-ACCOUNT-NAME); +22 at 224 (B04-ENG-TRANSFER); +1 at 257 (B04-K212-SUPPLIER-IN-CASH); +7 at 264 (B04-K213-REVERSE-SUPPLIER-PAYMENT); +3 at 268 (B04-ENG-SUPPLIER-RETURN); +5 at 269 (B04-ENG-SUPPLIER-CREDIT); +8 at 270 (B04-ENG-SUPPLIER-CREDIT-BACK)
 'restricted_behaviour_after_restore': True,
 'projection_guard_after_restore': 'refused',
 'version_rewind_after_restore': 'refused',
 'history_immutable_after_restore': 'refused',
 'platform_resume_after_restore': '42501:platform_authority_not_current',
 'synthetic': {'live_marker': 'none',
               'synthetic_rows_restored': True,
               'definer_visible': {'platform_root_trust_record': 0,
                                   'platform_trust_key': 0,
                                   'platform_authority_grant': 0,
                                   'platform_trust_key_event': 0},
               'rearm': 'refused:23505',
               'lineage_into_operational': 'refused'}})
})

# M046 resource budget and mode (EvaluateResourceBudget / SetResourceMode, synthetic-only platform authority, R1 RESOURCE_DEGRADATION no default; Owner question on SetResourceMode review open), pinned exactly.
register('resource_mode_postgres', [], {
    'unarmed': _eq({'direct_request_row': '55000',
 'evaluate': '42501:authority held',
 'evidence_fixture': '55000:HELD: platform resource records exist only under synthetic platform trust in an armed database (operational root trust '
                     'and provider measurement are held)',
 'marker': None,
 'operational_grant': 'OK',
 'operational_root_class': 'OPERATIONAL',
 'request': '42501:authority held',
 'set_mode': '42501:authority held',
 'status': '42501:authority held'}),
    'armed': _eq({'grant_class': 'SYNTHETIC', 'marker_live': True, 'root_class': 'SYNTHETIC'}),
    'not_configured': _eq({'evaluate': '23514:resource_policy_not_configured',
 'policy_read': 0,
 'set_unknown_receipt': '23503:resource_budget_receipt_unknown',
 'status': {'export': 'ADMIT', 'mandatory': 'ADMIT', 'mode': None, 'optional': 'HELD', 'stale': True}}),
    'authority': _eq({'expired_grant': '42501:authority held',
 'no_grant': '42501:authority held',
 'root_as_actor': '42501:authority held',
 'serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority',
 'tenant_admin_evaluate': '42501:authority held',
 'tenant_admin_request': '42501:authority held',
 'tenant_admin_set': '42501:authority held',
 'tenant_admin_status': '42501:authority held',
 'tenant_scoped_platform_grant': '42501:authority held',
 'unknown_subject': '42501:authority held',
 'witness_as_actor': '42501:authority held',
 'writer_calls_internal': '42501',
 'wrong_capability': '42501:authority held'}),
    'configure': _eq({'applied': {'version_no': 1},
 'apply_after_reject': '23514:resource_policy_not_approved',
 'apply_after_window': '23514:resource_policy_review_window_closed',
 'apply_again': '23514:resource_policy_request_used',
 'apply_before_approval': '23514:resource_policy_not_approved',
 'apply_by_other_configurer': '42501:authority held',
 'apply_by_reviewer': '42501:authority held',
 'direct_insert_after_window': '23514:resource_policy_review_window_closed',
 'direct_insert_at_window_end': '23514:resource_policy_review_window_closed',
 'direct_insert_in_window_control': 'rolled back',
 'invalid_age': '23514:resource_policy_invalid',
 'invalid_critical': '23514:resource_policy_invalid',
 'invalid_decision': '23514:review_decision_invalid',
 'invalid_order': '23514:resource_policy_invalid',
 'invalid_reviewers': '23514:resource_policy_invalid',
 'lower_quorum_one_vote': '23514:resource_policy_not_approved',
 'lower_quorum_required': 2,
 'no_key': '23514:idempotency_key_required',
 'one_vote': 'PENDING',
 'payload_keys': ['critical_at_pct', 'family_key', 'max_measurement_age_minutes', 'required_reviewer_count', 'restrict_at_pct', 'warn_at_pct'],
 'read_versions': [[1, 60, 80, 90, 60, 2], [2, 61, 80, 90, 60, 2], [3, 60, 80, 90, 60, 2]],
 'read_without_authority': '42501:authority held',
 'reject_state': 'REJECTED',
 'replay': True,
 'replay_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'request_unchanged': '23514:resource_policy_unchanged',
 'requester_with_review_grant': '23514:review_by_requester',
 'requester_without_review_grant': '42501:authority held',
 'required': 2,
 'review_after_apply': '23514:review_request_closed',
 'review_after_reject': '23514:review_request_closed',
 'reviewer_without_grant': '42501:authority held',
 'root_reviews': '42501:authority held',
 'same_reviewer_twice': '23505:review_already_recorded',
 'second_applied': 2,
 'stale_apply': '23514:resource_policy_stale',
 'state_after_quorum': [[65, 'REJECTED'], [61, 'APPROVED'], [62, 'APPROVED']],
 'third_applied': 3,
 'two_votes': 'APPROVED',
 'window_29_days_direct_control': 'rolled back',
 'window_expired_state': 'EXPIRED',
 'window_open_state': 'APPROVED',
 'window_over_30_days': '23514:resource_policy_request_window_invalid',
 'window_over_30_days_direct': '23514:new row for relation "resource_policy_request" violates check constraint "resource_policy_request_check"',
 'window_past': '23514:resource_policy_request_window_invalid'}),
    'evaluate': _eq({'actual_quota_not_absolute': 'NORMAL',
 'at_quota': 'UNAVAILABLE',
 'duplicate_metric': '23514:resource_metrics_invalid: duplicate_metric',
 'empty': '23514:resource_metrics_invalid: metrics_shape',
 'evaluation_changes_no_mode': 0,
 'evidence_before_window_end': '23514:resource_metrics_invalid: evidence_time',
 'evidence_of_other_project': '23514:resource_metrics_invalid: evidence',
 'extra_key': '23514:resource_metrics_invalid: metric_shape',
 'future_measurement': '23514:resource_measured_at_invalid',
 'invalid_project': '23514:resource_project_invalid',
 'measured_without_quota': '23514:resource_metrics_invalid: measured_value',
 'most_severe': 'RESTRICTED',
 'negative_usage': '23514:resource_metrics_invalid: measured_value',
 'normal': {'mode': 'NORMAL', 'replayed': False},
 'not_array': '23514:resource_metrics_invalid: metrics_shape',
 'nothing_measured': 'UNAVAILABLE',
 'numeric_not_string': '23514:resource_metrics_invalid: metric_shape',
 'pct_59': 'NORMAL',
 'pct_60': 'WARN',
 'pct_80': 'RESTRICTED',
 'pct_90': 'CRITICAL',
 'receipt': {'evidence_hash_matches': True, 'first_metric': 'egress', 'policy_version': 3, 'version': 1},
 'replay': True,
 'replay_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'same_instant_other_key': '23505:resource_measurement_already_evaluated',
 'stale_measurement': '23514:resource_measurement_not_fresh',
 'stale_metric': 'UNAVAILABLE',
 'unknown': 'UNAVAILABLE',
 'unknown_evidence': '23514:resource_metrics_invalid: evidence',
 'unknown_with_zero': '23514:resource_metrics_invalid: unknown_is_not_zero',
 'window_after_measurement': '23514:resource_metrics_invalid: window',
 'zero_quota': 'UNAVAILABLE'}),
    'mode': _eq({'above_evidence': 2,
 'below_evidence': '23514:resource_mode_below_evidence',
 'chain_contiguous': True,
 'expected_version_missing': '23514:resource_mode_expected_version_required',
 'expected_version_wrong': '23514:resource_mode_version_conflict',
 'first': {'mode': 'NORMAL', 'replayed': False, 'version': 1},
 'history': ['NORMAL', 'WARN', 'RESTRICTED', 'CRITICAL', 'NORMAL', 'UNAVAILABLE'],
 'invalid_mode': '23514:resource_mode_invalid',
 'no_auto_downgrade': 'CRITICAL',
 'no_key': '23514:idempotency_key_required',
 'older_evidence': '23514:resource_receipt_older_than_mode',
 'other_actor': 4,
 'reason_missing': '23514:resource_mode_reason_required',
 'receipt_binds_its_project': '23514:resource_mode_version_conflict',
 'recommended': 'RESTRICTED',
 'recover': 5,
 'replay': True,
 'replay_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'restricted': 3,
 'status': {'export': 'ADMIT',
            'mandatory': 'HELD',
            'mode': 'UNAVAILABLE',
            'optional': 'HELD',
            'recommended': 'UNAVAILABLE',
            'stale': False,
            'version': 6},
 'status_other_project': None,
 'unavailable': 6,
 'unchanged': '23514:resource_mode_unchanged',
 'unknown_floor': '23514:resource_mode_below_evidence'}),
    'newest': _eq({'above_evidence_admission': ['HELD', 'ADMIT', 'ADMIT'],
 'cherry_pick': ['NORMAL', 'UNAVAILABLE', '23514:resource_receipt_not_newest'],
 'cherry_pick_newest_ok': 1,
 'critical_above_evidence_admission': ['HELD', 'ADMIT', 'ADMIT'],
 'newer_mode_unchanged': 'NORMAL',
 'newer_none': ['ADMIT', 'ADMIT', 'ADMIT'],
 'newer_restricted': ['HELD', 'ADMIT', 'ADMIT'],
 'newer_unavailable': ['HELD', 'HELD', 'ADMIT'],
 'race_admission': ['HELD', 'HELD', 'ADMIT'],
 'race_in_flight': 'UNAVAILABLE',
 'race_modes_recorded': 0,
 'race_set_after_commit': '23514:resource_receipt_not_newest',
 'race_set_before_commit': 'BLOCKED',
 'refresh_first': 1,
 'refresh_newer': 2,
 'refresh_same_receipt': '23514:resource_mode_unchanged',
 'status_newest': {'mandatory': 'HELD',
                   'mode': 'NORMAL',
                   'newest': 'UNAVAILABLE',
                   'newest_is_mode_receipt': False,
                   'optional': 'HELD',
                   'recommended': 'NORMAL'}}),
    'switch': _eq({'after_recommended': 'RESTRICTED',
 'applied': 4,
 'before_recommended': 'WARN',
 'existing_mode_kept': 'UNAVAILABLE',
 'new_receipt_floor': '23514:resource_mode_below_evidence',
 'new_receipt_policy': 4,
 'old_receipt_kept': {'resource_mode': 'WARN', 'v': 3},
 'old_receipt_recorded_floor': 1}),
    'freshness': _eq({'evaluate_too_old': '23514:resource_measurement_not_fresh',
 'set_fresh': 1,
 'set_on_stale_receipt': '23514:resource_receipt_not_fresh',
 'status_stale': {'export': 'ADMIT', 'mandatory': 'ADMIT', 'mode': 'NORMAL', 'optional': 'HELD', 'stale': True}}),
    'evidence_age': _eq({'control_fresh_evidence': 'NORMAL', 'evidence_older_than_max_age': '23514:resource_metrics_invalid: evidence_time'}),
    'effect': _eq({'CRITICAL': ['HELD', 'WARN', 'ADMIT'],
 'NORMAL': ['ADMIT', 'ADMIT', 'ADMIT'],
 'RESTRICTED': ['HELD', 'ADMIT', 'ADMIT'],
 'UNAVAILABLE': ['HELD', 'HELD', 'ADMIT'],
 'WARN': ['WARN', 'ADMIT', 'ADMIT'],
 'admission_no_mode': ['HELD', 'ADMIT', 'ADMIT', 'HELD'],
 'admission_null_instant': 'HELD',
 'admission_unavailable': ['HELD', 'HELD', 'ADMIT'],
 'null_mode': ['HELD', 'ADMIT'],
 'unknown_class': 'HELD'}),
    'db_guard': _eq({'budget_consistent_row': 'OK',
 'budget_other_actor_grant': '23514',
 'budget_wrong_recommendation': '23514',
 'definer_cannot_write_evidence': '42501',
 'delete_budget': '23514',
 'fresh_recommended': 'RESTRICTED',
 'mode_below_evidence': '23514',
 'mode_skip_version': '23514',
 'policy_without_request': '23514',
 'review_by_requester': '23514',
 'truncate_policy': '23514',
 'update_evidence': '23514',
 'update_mode': '23514'}),
    'dead_marker': _eq({'admission': ['HELD', 'ADMIT', 'ADMIT'],
 'definer_sees': {'b': 0, 'h': 0},
 'evaluate': '42501:authority held',
 'evidence_fixture': '55000',
 'marker': None,
 'policy_in_force': True,
 'request': '42501:authority held',
 'restored': True,
 'set_mode': '42501:authority held',
 'status': '42501:authority held'}),
    'roles': _eq({'c10_app_reader': {'internal': 0, 'public_functions': 0, 'tables': 0},
 'c10_app_writer': {'internal': 0, 'public_functions': 7, 'tables': 0},
 'definer_owned': 8,
 'forced_rls': 6,
 'security_definer_outside_api': ['pol.require_enforcement_current', 'pol.require_settings_audit', 'pol.require_settings_audit_matches'],
 'writer_reads_table': '42501'})
})

# M047 platform-owner support branch (platform GrantSupport / RevokeSupport, tenant consent and withdrawal, one record per GrantSupport decision; the support suite's platform mode; E-M047-01: a 045 resume of the tenant restores the REVERSIBLE platform-branch grant and keeps the TERMINAL one revoked), pinned exactly.
register('support_platform_branch_postgres', [], {
    'unarmed': _eq({'consent_issued': True,
 'forged_platform_row': '23514:a support grant must bind the support lifecycle version in force when it is granted',
 'marker': None,
 'operational_grant_class': 'OPERATIONAL',
 'operational_root_class': 'OPERATIONAL',
 'platform_grant': '42501:authority held',
 'platform_revoke': '42501:authority held'}),
    'armed': _eq({'marker_live': True, 'root_class': 'SYNTHETIC'}),
    'not_configured': _eq({'platform_grant': '23514:support_lifecycle_not_configured', 'tenant_grant': '23514:support_lifecycle_not_configured'}),
    'authority': _eq({'expired_grant': '42501:authority held',
 'no_grant': '42501:authority held',
 'other_tenant_grant': '42501:authority held',
 'platform_wide_grant': '42501:authority held',
 'revoke_platform_wide': '42501:authority held',
 'revoke_unknown_tenant': '42501:authority held',
 'revoke_wrong_capability': '42501:authority held',
 'root_principal': '42501:authority held',
 'serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority',
 'target_null_tenant': '42501:authority held',
 'target_other_tenant': '42501:authority held',
 'target_unknown_tenant': '42501:authority held',
 'tenant_administrator': '42501:authority held',
 'uniform': ['42501:authority held'],
 'unknown_subject': '42501:authority held',
 'writer_calls_internal': '42501'}),
    'consent': _eq({'ceiling_over_72h': '23514:support_expiry_outside_policy',
 'ceiling_past': '23514:support_expiry_outside_policy',
 'evidence_of_other_tenant': '23503:evidence_reference_not_in_tenant',
 'first_replayed': False,
 'no_authority': '42501:authority held',
 'no_key': '23514:idempotency_key_required',
 'not_at_root': '42501:authority held',
 'other_tenant_root': '42501:authority held',
 'platform_holder_cannot_consent': '42501:authority held',
 'principal_inactive': '23503:support_principal_not_active',
 'replay': True,
 'replay_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'replay_same_id': True,
 'revoke_holder_cannot_consent': '42501:authority held',
 'row': {'action_key': 'GrantSupport', 'allowed': True, 'at_root': True, 'by_owner': True, 'decided_for_owner': True},
 'scope_of_other_tenant': '23503:support_scope_not_current_in_tenant',
 'self_consent': '23514:support_self_grant',
 'serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority',
 'unknown_subject': '42501:authority held',
 'withdraw_again_other_reason': '23514:platform_support_consent_withdrawn',
 'withdraw_by_other_admin': False,
 'withdraw_ev_plan_as_consent': '23503:platform_support_consent_unknown',
 'withdraw_no_authority': '42501:authority held',
 'withdraw_platform_holder': '42501:authority held',
 'withdraw_reason_missing': '23514:platform_support_consent_reason_required',
 'withdraw_replay': True,
 'withdraw_unknown': '23503:platform_support_consent_unknown',
 'withdrawn_replayed': False}),
    'grant': _eq({'access': 'ACTIVE_GRANT',
 'access_other_scope': 'OUT_OF_SCOPE',
 'access_other_tenant': False,
 'audited': 1,
 'consent_evidence_as_consent': '23503:platform_support_consent_unknown',
 'consent_expired': '23514:platform_support_consent_expired',
 'consent_of_other_tenant': '23503:platform_support_consent_unknown',
 'consent_principal_mismatch': '23514:platform_support_consent_mismatch',
 'consent_scope_mismatch': '23514:platform_support_consent_mismatch',
 'consent_self_issued': '23514:platform_support_consent_self_issued',
 'consent_used': '23514:platform_support_consent_used',
 'consent_withdrawn': '23514:platform_support_consent_withdrawn',
 'expiry_beyond_consent': '23514:support_expiry_beyond_consent',
 'expiry_over_72h': '23514:support_expiry_outside_policy',
 'expiry_past': '23514:support_expiry_outside_policy',
 'first_replayed': False,
 'no_consent': '23503:platform_support_consent_unknown',
 'no_key': '23514:idempotency_key_required',
 'plan_artifact_as_consent': '23503:platform_support_consent_unknown',
 'platform_reuses_tenant_key': '23505:idempotency_key_reused_by_another_actor',
 'principal_inactive': '23503:support_principal_not_active',
 'principal_unknown': '23503:support_principal_not_active',
 'replay': True,
 'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'row': {'by_plat': True,
         'consent_evidence': True,
         'consent_named': True,
         'grant_named': True,
         'no_decision': True,
         'no_tenant_grant': True,
         'suspension_mode': 'REVERSIBLE',
         'v': 1},
 'scope_of_other_tenant': '23503:support_scope_not_current_in_tenant',
 'self_grant': '23514:support_self_grant',
 'tenant_branch_reuses_key': '23505:idempotency_key_reused_by_another_actor',
 'tenant_branch_still_works': 'ACTIVE_GRANT',
 'withdraw_used_consent': '23514:platform_support_consent_used'}),
    'revoke': _eq({'access_after': 'REVOKED',
 'again_new_key': '23514:support_grant_already_revoked',
 'first_replayed': False,
 'grant_capability_only': '42501:authority held',
 'not_in_tenant': '23503:support_grant_not_in_tenant',
 'platform_access_after_tenant_revoke': 'REVOKED',
 'platform_revocation_of_tenant_grant_cause': 'PLATFORM_REVOKED',
 'platform_revokes_tenant_grant': 'OK',
 'reason_missing': '23514:support_revocation_reason_required',
 'replay': True,
 'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'row': {'by_plat': True, 'cause': 'PLATFORM_REVOKED', 'grant_named': True, 'no_decision': True},
 'tenant_access_after': 'REVOKED',
 'tenant_again': '23514:support_grant_already_revoked',
 'tenant_revocation_row': {'cause': 'CONSENT_WITHDRAWN', 'decided': True, 'tenant_branch': True},
 'tenant_revokes_platform_grant': 'OK'}),
    'reader': _eq({'no_authority': '42501:authority held',
 'not_at_root': '42501:authority held',
 'other_tenant': '42501:authority held',
 'owner': ['CONSENT/PLATFORM/EXPIRED/',
           'CONSENT/PLATFORM/OPEN/',
           'CONSENT/PLATFORM/OPEN/',
           'CONSENT/PLATFORM/USED/',
           'CONSENT/PLATFORM/USED/',
           'CONSENT/PLATFORM/WITHDRAWN/WITHDRAWN',
           'CONSENT/PLATFORM/WITHDRAWN/WITHDRAWN',
           'GRANT/PLATFORM/REVOKED/CONSENT_WITHDRAWN',
           'GRANT/PLATFORM/REVOKED/PLATFORM_REVOKED',
           'GRANT/TENANT/REVOKED/PLATFORM_REVOKED'],
 'platform_grant_listed': True,
 'platform_holder': '42501:authority held',
 'revoke_holder': ['CONSENT/PLATFORM/EXPIRED/',
                   'CONSENT/PLATFORM/OPEN/',
                   'CONSENT/PLATFORM/OPEN/',
                   'CONSENT/PLATFORM/USED/',
                   'CONSENT/PLATFORM/USED/',
                   'CONSENT/PLATFORM/WITHDRAWN/WITHDRAWN',
                   'CONSENT/PLATFORM/WITHDRAWN/WITHDRAWN',
                   'GRANT/PLATFORM/REVOKED/CONSENT_WITHDRAWN',
                   'GRANT/PLATFORM/REVOKED/PLATFORM_REVOKED',
                   'GRANT/TENANT/REVOKED/PLATFORM_REVOKED'],
 'same_for_both': True,
 'tenant_b': ['CONSENT/PLATFORM/OPEN/'],
 'unknown_subject': '42501:authority held'}),
    'issuer': _eq({'access_after': 'CONSENT_AUTHORITY_ENDED',
 'access_before': 'ACTIVE_GRANT',
 'consent_names_issuer_grant': True,
 'forged_grant_on_consent': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is '
                            'current',
 'grant_on_consent_after': '23514:platform_support_consent_issuer_authority_ended',
 'issuer_consents_after': '42501:authority held',
 'old_grant_still_ended': 'CONSENT_AUTHORITY_ENDED',
 'reader_state_after': 'ISSUER_AUTHORITY_ENDED',
 'reader_state_before': 'OPEN',
 'reconsent_by_current_admin': 'ACTIVE_GRANT',
 'withdraw_orphan_consent_by_current_admin': False}),
    'use_time': _eq({'after_platform_grant_expiry': 'GRANTER_AUTHORITY_ENDED',
 'before_expiry': 'ACTIVE_GRANT',
 'dead_access': 'GRANTER_AUTHORITY_ENDED',
 'dead_forged_row': '23514:a platform-branch support record needs the current synthetic platform GrantSupport grant for this tenant',
 'dead_grant': '42501:authority held',
 'dead_marker': None,
 'dead_revoke': '42501:authority held',
 'marker_restored_access': 'ACTIVE_GRANT',
 'new_grant_answers': 'ACTIVE_GRANT',
 'regrant_does_not_revive': 'GRANTER_AUTHORITY_ENDED',
 'short_grant_named': True}),
    'site': _eq({'active': 'ACTIVE_GRANT',
 'close_revocation': {'cause': 'SITE_CLOSED', 'tenant_decided': True},
 'closed': 'REVOKED',
 'grant_on_paused_site': '23514:support_site_not_active',
 'paused': 'SITE_PAUSED',
 'paused_revocations': 0,
 'resumed': 'ACTIVE_GRANT'}),
    'db_guard': _eq({'authority_rule': "CHECK (((authority_decision_id IS NOT NULL) OR (cause = ANY (ARRAY['TENANT_SUSPENDED'::text, 'PLATFORM_REVOKED'::text]))))",
 'both_branches': '23514:new row for relation "support_grant" violates check constraint "support_grant_one_branch"',
 'cause_set': "CHECK ((cause = ANY (ARRAY['CONSENT_WITHDRAWN'::text, 'SITE_CLOSED'::text, 'SITE_PAUSED'::text, 'TENANT_SUSPENDED'::text, "
              "'PLATFORM_REVOKED'::text])))",
 'composed_shapes': {'consent_withdrawn_without_decision': '23514:support_revocation_authority',
                     'platform_revoked': 'OK',
                     'platform_revoked_with_decision': '23514:support_revocation_one_branch',
                     'platform_revoked_without_hash': '23514:support_revocation_explicit_shape',
                     'site_closed_with_reason_only': '23514:support_revocation_explicit_shape',
                     'site_closed_without_decision': '23514:support_revocation_authority',
                     'tenant_suspended_platform_branch_suspension': 'OK',
                     'tenant_suspended_tenant_branch_suspension': 'OK',
                     'tenant_suspended_with_platform_grant': '23514:support_revocation_one_branch'},
 'consent_backdated': "23514:a platform support consent needs the issuer's own GrantSupport decision at the tenant root, now",
 'consent_consistent_row': 'OK',
 'consent_evidence_mismatch': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is '
                              'current',
 'consent_issuer_grant_not_current': "23514:a platform support consent needs the issuer's own GrantSupport decision at the tenant root, now",
 'consent_issuer_is_principal': '23514:new row for relation "platform_support_consent" violates check constraint "platform_support_consent_check1"',
 'consent_missing': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is current',
 'consent_not_at_root': "23514:a platform support consent needs the issuer's own GrantSupport decision at the tenant root, now",
 'consent_over_72h': '23514:new row for relation "platform_support_consent" violates check constraint "platform_support_consent_check"',
 'consent_principal_mismatch': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority '
                               'is current',
 'consent_reused': '23505:duplicate key value violates unique constraint "support_grant_consent_single_use"',
 'consent_self_issued': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is '
                        'current',
 'consent_unknown': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is current',
 'consent_withdrawn': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is current',
 'consent_without_root_decision': "23514:a platform support consent needs the issuer's own GrantSupport decision at the tenant root, now",
 'consistent_row': 'OK',
 'decision_use_delete': '23514',
 'decision_use_update': '23514',
 'definer_consent_decision_of_withdrawal': '23514:platform_support_consent_decision_already_used',
 'definer_consent_first_use': 'OK',
 'definer_consent_fresh_control': 'rolled back',
 'definer_consent_reused_decision': '23514:platform_support_consent_decision_already_used',
 'definer_consent_stale_decision': "23514:a platform support consent needs the issuer's own GrantSupport decision at the tenant root, now",
 'definer_tenant_grant_decision_of_consent': '23514:support_grant_decision_already_used',
 'definer_tenant_grant_decision_of_withdrawal': '23514:support_grant_decision_already_used',
 'definer_withdrawal_decision_of_consent': '23514:consent_withdrawal_decision_already_used',
 'definer_withdrawal_first_use': 'OK',
 'definer_withdrawal_fresh_control': 'rolled back',
 'definer_withdrawal_reused_decision': '23514:consent_withdrawal_decision_already_used',
 'definer_withdrawal_stale_decision': "23514:a consent withdrawal needs an unused consent and the actor's own GrantSupport decision at its tenant "
                                      'root, now',
 'delete_revocation': '23514',
 'delete_withdrawal': '23514',
 'expiry_beyond_consent': '23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is '
                          'current',
 'holder_mismatch': '23514:a platform-branch support record needs the current synthetic platform GrantSupport grant for this tenant',
 'mode_setting_rule_kept': "CHECK (((cause = ANY (ARRAY['SITE_PAUSED'::text, 'TENANT_SUSPENDED'::text])) = (lifecycle_setting_id IS NOT NULL)))",
 'other_tenant_platform_grant': '23514:a platform-branch support record needs the current synthetic platform GrantSupport grant for this tenant',
 'platform_wide_grant': '23514:a platform-branch support record needs the current synthetic platform GrantSupport grant for this tenant',
 'race_consent_holds_tenant_grant_waits': {'first': 'OK',
                                           'rows': {'c': 1, 'claim': 'PLATFORM_CONSENT', 'g': 0},
                                           'second': '23514:support_grant_decision_already_used',
                                           'second_waited': True},
 'race_tenant_grant_holds_consent_waits': {'first': 'OK',
                                           'rows': {'c': 0, 'claim': 'SUPPORT_GRANT', 'g': 1},
                                           'second': '23514:platform_support_consent_decision_already_used',
                                           'second_waited': True},
 'revocation_checks': ['support_revocation_authority',
                       'support_revocation_cause_check',
                       'support_revocation_event_shape',
                       'support_revocation_explicit_shape',
                       'support_revocation_idempotency_key_check',
                       'support_revocation_mode_setting',
                       'support_revocation_one_branch',
                       'support_revocation_payload_hash_check',
                       'support_revocation_reason_check',
                       'support_revocation_revoked_at_check'],
 'revocation_neither_branch': '23514:new row for relation "support_revocation" violates check constraint "support_revocation_one_branch"',
 'revocation_platform_as_consent_withdrawn': '23514:new row for relation "support_revocation" violates check constraint '
                                             '"support_revocation_authority"',
 'revocation_platform_with_event': '23514:new row for relation "support_revocation" violates check constraint "support_revocation_event_shape"',
 'revocation_platform_without_reason': '23514:new row for relation "support_revocation" violates check constraint '
                                       '"support_revocation_explicit_shape"',
 'revocation_site_cause': '23514:support_revocation_cause_mismatch',
 'revocation_wrong_capability': '23514:a platform-branch support record needs the current synthetic platform RevokeSupport grant for this tenant',
 'revoke_capability_as_grant': '23514:a platform-branch support record needs the current synthetic platform GrantSupport grant for this tenant',
 'tenant_row_with_consent': '23514:new row for relation "support_grant" violates check constraint "support_grant_one_branch"',
 'tenant_row_without_decision': '23514:new row for relation "support_grant" violates check constraint "support_grant_one_branch"',
 'tenant_row_without_grant': '23514:new row for relation "support_grant" violates check constraint "support_grant_one_branch"',
 'update_consent': '23514',
 'update_grant': '23514',
 'withdraw_twice': '23505:duplicate key value violates unique constraint "platform_support_consent_withdrawal_tenant_id_consent_id_key"',
 'withdraw_used_consent': "23514:a consent withdrawal needs an unused consent and the actor's own GrantSupport decision at its tenant root, now"}),
    'platform_suspension': _eq({'before': {'reversible': 'ACTIVE_GRANT', 'terminal': 'ACTIVE_GRANT'},
 'event': {'basis': 'COMMERCIAL', 'branch': 'PLATFORM', 'no_decision': True, 'tenant_class': 'INDEPENDENT'},
 'modes': 'REVERSIBLE,TERMINAL',
 'platform_grant_on_suspended_tenant': '23514:tenant_not_active',
 'resume': {'effects': 0, 'replayed': False, 'state': 'ACTIVE', 'version_next': True},
 'resume_event': {'branch': 'PLATFORM', 'by_platform_grant': True, 'kind': 'RESUME', 'resume_basis_kind': 'SUBSCRIPTION_TERM'},
 'resumed_access': {'reversible': 'ACTIVE_GRANT', 'terminal': 'REVOKED'},
 'resumed_revocations': {'reversible': 0, 'terminal': 1},
 'reversible_access': 'TENANT_NOT_ACTIVE',
 'reversible_revocations': 0,
 'subscription': 'ACTIVE',
 'suspend': {'effects': 1, 'state': 'SUSPENDED'},
 'tenant_a_class': 'INDEPENDENT',
 'tenant_class': 'INDEPENDENT',
 'terminal_access': 'REVOKED',
 'terminal_revocation': [{'authority_decision_id': None,
                          'cause': 'TENANT_SUSPENDED',
                          'mode_bound': True,
                          'platform_grant_id': None,
                          'this_event': True}]}),
    'suspension': _eq({'reader_after': '42501:authority held',
 'reversible_access': 'TENANT_NOT_ACTIVE',
 'reversible_not_revoked': 0,
 'revoked_terminal_platform_grant': {'cause': 'TENANT_SUSPENDED', 'decided': True, 'platform_grant_id': None},
 'state': 'SUSPENDED',
 'terminal_access': 'REVOKED'}),
    'roles': _eq({'c10_app_reader': {'internal': 0, 'public_functions': 0, 'tables': 0},
 'c10_app_writer': {'internal': 0, 'public_functions': 6, 'tables': 0},
 'definer_owned': 6,
 'forced_rls': 6,
 'security_definer_outside_api': ['pol.require_enforcement_current', 'pol.require_settings_audit', 'pol.require_settings_audit_matches'],
 'writer_reads_table': '42501'}),
    'audit_codes': _eq(['ACTIVE_GRANT', 'CONSENT_AUTHORITY_ENDED', 'GRANTER_AUTHORITY_ENDED', 'OUT_OF_SCOPE', 'REVOKED', 'SITE_PAUSED', 'TENANT_NOT_ACTIVE'])
})

# 048 slice A staff authority core (C10-DEC-0013): roles, H1, bootstrap, AddMember, GrantAuthority, RevokeAuthority, epochs, R-04 graph lock and races; exact
register('staff_authority_postgres', [], {
    'roles': _eq({'api_definer_owned_pinned': 4,
 'app_reader_executable': 0,
 'app_table_privileges': 0,
 'app_writer_executable': 'add_member,choose_first_owner_actions,grant_authority,revoke_authority',
 'definer_outside_api': 3,
 'definer_registry_writes': 0,
 'forced_rls': True,
 'public_execute': 0,
 'writer_calls_bootstrap': '42501:permission denied for schema iam',
 'writer_reads_registry': '42501:permission denied for schema iam',
 'writer_registers_action': '42501:permission denied for schema iam'}),
    'h1_compat': _eq({'add_member': '55000:HELD: provider-signed subject binding is not configured',
 'choose': '55000:HELD: provider-signed subject binding is not configured',
 'grant': '55000:HELD: provider-signed subject binding is not configured',
 'nothing_written': 0,
 'provision_bootstrap_leg': '55000:HELD: provider-signed subject binding is not configured',
 'revoke': '55000:HELD: provider-signed subject binding is not configured'}),
    'h1_bound': _eq({'other_subject': '42501:subject is not verified in this transaction',
 'unbound_choose': '42501:subject is not verified in this transaction',
 'unbound_grant': '42501:subject is not verified in this transaction'}),
    'bootstrap': _eq({'a': {'actions': 'AddMember,approval_settings.propose,approval_settings.read,approval_settings.withdraw,GrantAuthority,RevokeAuthority',
       'memberships': 1,
       'owner_is_bootstrap_principal': True,
       'revisions': 'GRANT:1,GRANT:2,GRANT:3,GRANT:4,GRANT:5,GRANT:6',
       'shape': True,
       'src': 'FIXED_B02_ADMIN'},
 'a_after_replay_memberships': 1,
 'c': {'actions': 'AddMember,approval_settings.read,CreateSite,GrantAuthority,RevokeAuthority',
       'memberships': 1,
       'owner_is_bootstrap_principal': True,
       'revisions': 'GRANT:1,GRANT:2,GRANT:3,GRANT:4,GRANT:5',
       'shape': True,
       'src': 'OWNER_CHOICE'},
 'choose': {'epoch': None, 'hold': None, 'replayed': False, 'state': 'RECORDED'},
 'choose_after_bootstrap': '23514:first_owner_already_bootstrapped',
 'choose_again_other_list': '23505:first_owner_choice_already_recorded',
 'choose_refusals': {'duplicate': '23514:first_owner_choice_invalid',
                     'empty': '23514:first_owner_choice_invalid',
                     'held_action': '23514:action_not_grantable: held',
                     'not_bootstrap_principal': '42501:first_owner_choice_requires_bootstrap_principal',
                     'platform_action': '23514:action_not_grantable: unknown',
                     'unknown_action': '23514:action_not_grantable: unknown'},
 'choose_replay': {'epoch': None, 'hold': None, 'replayed': True, 'state': 'RECORDED'},
 'ineligible': '23514:first_owner_ineligible',
 'ineligible_rolled_back': 0,
 'legacy': {'bootstrap': None, 'class': 'INDEPENDENT'},
 'owner_cannot_publish': '42501:authority held',
 'owner_reads': 'OK',
 'provision_a': {'class': 'INDEPENDENT', 'replayed': False},
 'provision_a_again_other_key': '23505:provisioning_review_already_consumed',
 'provision_a_replay': True,
 'race': {'bootstraps': 1, 'outcomes': ['23505:provisioning_review_already_consumed', 'OK']}}),
    'add_member': _eq({'duplicate': '23505:member_already_current',
 'empty_membership_has_no_permission': '42501:authority held',
 'inactive_principal': '23514:principal_not_active',
 'member_cannot_add': '42501:authority held',
 'outsider': '42501:authority held',
 'past_valid_to': '23514:membership_interval_invalid',
 'replay': {'epoch': None, 'hold': None, 'replayed': True, 'state': 'COMMITTED'},
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'staff': {'epoch': None, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'staff2': {'epoch': None, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'staff3': {'epoch': None, 'hold': None, 'replayed': False, 'state': 'COMMITTED'}}),
    'grant': _eq({'deny': {'grant': {'epoch': 10, 'hold': None, 'replayed': False, 'state': 'COMMITTED'}, 'staff_reads': '42501:authority held'},
 'held': {'competency': {'epoch': None,
                         'hold': 'COMPETENCY_UNSUPPORTED',
                         'kept': True,
                         'no_grant': True,
                         'reason': 'COMPETENCY_UNSUPPORTED',
                         'replayed': False,
                         'revisions': 0,
                         'state': 'HELD',
                         'stored': 'HELD',
                         'version': 'CR-B02-048/authority/v1'},
          'context_rule': {'epoch': None,
                           'hold': 'CONTEXT_RULE_UNSUPPORTED',
                           'kept': True,
                           'no_grant': True,
                           'reason': 'CONTEXT_RULE_UNSUPPORTED',
                           'replayed': False,
                           'revisions': 0,
                           'state': 'HELD',
                           'stored': 'HELD',
                           'version': 'CR-B02-048/authority/v1'},
          'denied_fields': {'epoch': None,
                            'hold': 'FIELD_NARROWING_UNSUPPORTED',
                            'kept': True,
                            'no_grant': True,
                            'reason': 'FIELD_NARROWING_UNSUPPORTED',
                            'replayed': False,
                            'revisions': 0,
                            'state': 'HELD',
                            'stored': 'HELD',
                            'version': 'CR-B02-048/authority/v1'},
          'exact_record': {'epoch': None,
                           'hold': 'RECORD_SELECTOR_NARROWING_UNSUPPORTED',
                           'kept': True,
                           'no_grant': True,
                           'reason': 'RECORD_SELECTOR_NARROWING_UNSUPPORTED',
                           'replayed': False,
                           'revisions': 0,
                           'state': 'HELD',
                           'stored': 'HELD',
                           'version': 'CR-B02-048/authority/v1'},
          'exact_record_missing_ref': '23514:grant_request_invalid',
          'field_allowlist': {'epoch': None,
                              'hold': 'FIELD_NARROWING_UNSUPPORTED',
                              'kept': True,
                              'no_grant': True,
                              'reason': 'FIELD_NARROWING_UNSUPPORTED',
                              'replayed': False,
                              'revisions': 0,
                              'state': 'HELD',
                              'stored': 'HELD',
                              'version': 'CR-B02-048/authority/v1'},
          'predicate': {'epoch': None,
                        'hold': 'RECORD_SELECTOR_NARROWING_UNSUPPORTED',
                        'kept': True,
                        'no_grant': True,
                        'reason': 'RECORD_SELECTOR_NARROWING_UNSUPPORTED',
                        'replayed': False,
                        'revisions': 0,
                        'state': 'HELD',
                        'stored': 'HELD',
                        'version': 'CR-B02-048/authority/v1'},
          'request_preserved': True},
 'receipt': {'delete': '23514:authority_command identity is immutable',
             'terms_update': '23514:grant_terms identity is immutable',
             'update': '23514:authority_command identity is immutable'},
 'refusals': {'backdated': '23514:grant_interval_not_live',
              'bad_currency': '23514:grant_request_invalid',
              'bad_key': '23514:grant_request_invalid',
              'cap_on_nonmonetary': '23514:grant_amount_on_nonmonetary_action',
              'cap_without_currency': '23514:grant_amount_currency_pair_required',
              'currency_without_cap': '23514:grant_amount_currency_pair_required',
              'delegable_deny': '23514:grant_deny_not_delegable',
              'deny_with_cap': '23514:grant_deny_carries_no_amount',
              'empty_interval': '23514:grant_interval_invalid',
              'held_action': '23514:action_not_grantable: held',
              'member_without_grant_authority': '42501:authority held',
              'missing_field_mode': '23514:grant_request_invalid',
              'missing_selector': '23514:grant_request_invalid',
              'not_member': '23514:grantee_not_current_member',
              'nothing_written': 0,
              'other_tenant_scope': '23503:grant_scope_not_in_tenant',
              'platform_action': '23514:action_not_grantable: unknown',
              'self_grant': '42501:self_grant_forbidden',
              'unknown_action': '23514:action_not_grantable: unknown',
              'unknown_property': '23514:grant_request_invalid'},
 'registry_drift': '23514:action_not_grantable: registry_drift',
 'registry_unrelated_key_ok': {'epoch': 9, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'replay': {'epoch': 7, 'hold': None, 'replayed': True, 'state': 'COMMITTED'},
 'root': {'epoch': 7, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'staff_reads': 'OK',
 'zero_cap': {'c': '0.00000000', 'currency': 'XTS'}}),
    'delegation': _eq({'child': {'epoch': 13, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'delegated_leaf_fact': 'UNRESOLVED_DELEGATION',
 'grandchild': {'epoch': 14, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'grandchild_delegable_amplified': '23514:parent_grant_not_delegable',
 'refusals': {'cap_amplified': '23514:delegation_exceeds_parent',
              'delegated_deny': '23514:delegated_deny_unsupported',
              'deny_only_parent': '23514:parent_grant_not_allow',
              'interval_beyond_parent': '23514:delegation_exceeds_parent',
              'non_delegable_parent': '23514:parent_grant_not_delegable',
              'non_holder': '42501:delegation_requires_parent_holder',
              'null_cap_under_capped_parent': '23514:delegation_exceeds_parent',
              'other_action': '23514:delegation_action_or_scope_mismatch',
              'self': '42501:self_grant_forbidden',
              'unknown_parent': '23503:parent_grant_not_in_tenant',
              'wrong_currency': '23514:delegation_currency_mismatch'}}),
    'revoke': _eq({'already_revoked': '23514:grant_already_revoked',
 'cascade': {'count': 3, 'ids': True, 'replayed': False, 'state': 'COMMITTED'},
 'cascade_rows': {'actor': True, 'instants': 1, 'matched': True, 'reason': '  cascade test  ', 'revisions': 3},
 'delegator_revokes_own': {'epoch': None, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'member_without_authority': '42501:authority held',
 'other_tenant': '23503:grant_not_in_tenant',
 'read_revoke': {'revoke': 'COMMITTED', 'staff_reads': '42501:authority held'},
 'reason_required': '23514:revocation_reason_required',
 'replay': True,
 'revoked_parent_cannot_delegate': '23514:parent_grant_not_current',
 'unknown_grant': '23503:grant_not_in_tenant'}),
    'review_fixes': _eq({'denied_delegator': '42501:delegator_denied',
 'owner': {'deny_owner': '42501:owner_protected',
           'owner_revokes_own_bootstrap': '42501:owner_bootstrap_grant_protected',
           'owner_still_grants': 'COMMITTED',
           'owner_still_reads': 'OK',
           'revoke_owner_bootstrap': '42501:owner_bootstrap_grant_protected'},
 'poison': {'delegate_to_owner': '23514:grantee_holds_root_grant',
            'owner_fact': 'ROOT_ALLOW_FACT',
            'owner_still_grants': 'COMMITTED',
            'root_after_delegation': '23514:grantee_holds_delegation',
            'scheduled_delegation': 'COMMITTED'},
 'scope_below_root': {'epoch': 1,  # 051 (slice C) lifts the 048 D-2 hold: a grant at a current ENTITY scope commits (R-08 OFF: exact scope only)
                      'hold': None,
                      'hold_reason': None,
                      'kept': True,
                      'no_grant': False,
                      'replayed': False,
                      'state': 'COMMITTED'},
 'selector': {'exact_with_predicate': '23514:grant_request_invalid',
              'nothing_written': 0,
              'predicate_with_record_ref': '23514:grant_request_invalid',
              'scope_all_with_predicate': '23514:grant_request_invalid',
              'scope_all_with_record_ref': '23514:grant_request_invalid'},
 'self_deny': {'owner_may_revoke': 'COMMITTED', 'revoke_own_deny': '42501:self_deny_revocation_forbidden', 'still_denied': 'DENY_FACT'}}),
    'epoch': _eq({'definer_wrong_epoch': '23514:authority revision epoch must be the next epoch of its scope',
 'gapless': True,
 'superuser_insert': '55000:verified native authority transition unavailable',
 'update': '23514:authority_revision identity is immutable',
 'writer_insert': '42501:permission denied for schema iam'}),
    'graph_lock': _eq({'definer_cannot_retarget': '42501:permission denied for table authority_grant',
 'definer_rc_child_over_cap': '23514:grant exceeds parent bounds',
 'definer_rc_child_within_cap': 'OK:rolled back',
 'definer_repeatable_read_child': '25000:grant graph edits require a serializable transaction',
 'owner_rc_edit_keeps_009': '25000:grant graph edits require a serializable transaction',
 'owner_repeatable_read_edit': '25000:grant graph edits require a serializable transaction',
 'owner_serializable_bound': '23514:grant exceeds parent bounds',
 'owner_serializable_cycle': '23514:cyclic parent grant',
 'writer_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                           'authority'}),
    'concurrency': _eq({'reader_vs_revoke': {'after': '42501:authority held', 'reader': 'OK', 'revoke': 'COMMITTED', 'revoke_waited': True},
 'retry_other_connection': True,
 'revoke_vs_delegation': {'delegation': '23514:parent_grant_not_current', 'delegation_waited': True, 'no_child': 0, 'no_partial_receipt': 0},
 'two_delegations': {'gapless': True, 'outcomes': ['COMMITTED', 'COMMITTED']}})
})

# 049 slice D evidence, verification and audit chain (C10-DEC-0013; R-10 = kha; H2 part): RecordEvidence, AssignIndependentCheck, ResolveDiscrepancy, independence settings, audit hash chain, RLS context; exact
register('evidence_verification_postgres', [], {
    'fixture': _eq({'artifacts': 16, 'releases': 3}),
    'roles': _eq({'aud_functions_invoker_pinned': 3,
 'c10_app_reader': {'internal': 0, 'public_functions': 0, 'tables': 0},
 'c10_app_writer': {'internal': 0, 'public_functions': 4, 'tables': 0},
 'forced_rls': 9,
 'functions_present': 9,
 'global_registry_policies': ['evidence_subject_kind:SELECT:true', 'verification_work_kind:SELECT:true'],
 'internal_definer_owned_pinned_invoker': 2,
 'public_execute': 0,
 'receipt_insert_policy': '((tenant_id = aud.rls_tenant()) AND (authority_decision_id IS NOT NULL))',
 'security_definer_outside_api': ['pol.require_enforcement_current', 'pol.require_settings_audit', 'pol.require_settings_audit_matches'],
 'tables_present': 9,
 'tenant_scoped_policies': 7,
 'unscoped_new_policies': 0,
 'writer_calls_internal': '42501:permission denied for function _aud_context',
 'writer_calls_verify': '42501:permission denied for schema aud',
 'writer_context_reset': 4,
 'writer_reads_table': '42501:permission denied for schema aud',
 'writers_definer_owned_pinned': 4}),
    'registry': _eq({'admit_missing_table': '23514:evidence_subject_kind_not_a_tenant_table',
 'app_writer_release': '42501:permission denied for schema aud',
 'delete': '23514:evidence_subject_kind identity is immutable',
 'kinds': ['ast.asset:HELD:false',
           'aud.release_identity:ADMITTED:true',
           'hr.worker:HELD:false',
           'int.adapter_version:HELD:false',
           'mdm.item:HELD:false',
           'mdm.party:HELD:false',
           'ops.evidence_artifact:ADMITTED:false',
           'ops.occurrence:ADMITTED:false',
           'org.business:ADMITTED:false',
           'org.site:ADMITTED:false',
           'pol.policy_version:ADMITTED:false',
           'pro.profile_version:HELD:false'],
 'release_bad_commit': '23514:new row for relation "release_identity" violates check constraint "release_identity_commit_ref_check"',
 'release_delete': '23514:release_identity identity is immutable',
 'release_duplicate': '23505:duplicate key value violates unique constraint "release_identity_tenant_id_release_key_environment_key"',
 'release_future': '23514:release_identity_not_yet_registered',
 'release_update': '23514:release_identity identity is immutable',
 'update': '23514:evidence_subject_kind identity is immutable',
 'verdict_on_held': '23514:new row for relation "evidence_subject_kind" violates check constraint "evidence_subject_kind_verdict"'}),
    'evidence': _eq({'artifact_hash_mismatch': '23514:evidence_artifact_mismatch',
 'decision_used_once': 1,
 'documentary_rows_unchanged': 13,
 'duplicate_tuple': '23505:evidence_already_recorded',
 'environment_not_release_environment': '23514:evidence_environment_not_release_environment',
 'fail': {'release': 'a1', 'replayed': False, 'result': 'FAIL'},
 'foreign_scope': '42501:authority held',
 'held_kind': '55000:HELD: evidence subject kind hr.worker has no admitted subject table',
 'invalid_environment': '23514:evidence_request_invalid',
 'invalid_result': '23514:evidence_request_invalid',
 'native_counts': 'FAIL=1,OPEN=1,PASS=2',
 'no_grant': '42501:authority held',
 'null_subject': '23514:evidence_request_invalid',
 'open_on_artifact': {'release': None, 'replayed': False, 'result': 'OPEN'},
 'owner_delete_native': '23514:evidence_receipt identity is immutable',
 'owner_documentary_pass': '23514:evidence_receipt identity is immutable',
 'owner_flip_native': '23514:evidence_receipt identity is immutable',
 'owner_verdict_without_decision': '23514:new row for relation "evidence_receipt" violates check constraint "evidence_receipt_check"',
 'pass': {'release': 'a1', 'replayed': False, 'result': 'PASS'},
 'pass_audit_seq': 1,
 'pass_receipts_visible_to_043': 2,
 'pass_release_is_a1': True,
 'prod_pass': {'release': 'a2', 'replayed': False, 'result': 'PASS'},
 'replay': {'release': 'a1', 'replayed': True, 'result': 'PASS'},
 'replay_same_receipt': True,
 'same_key_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'stored': {'action_key': 'RecordEvidence',
            'actor': True,
            'contract_version': '0.4-semantic-audit-candidate',
            'd_action': 'RecordEvidence',
            'd_actor': True,
            'effects': '[]',
            'environment': 'SYNTH-STAGING',
            'native': True,
            'payload_result': 'PASS',
            'recorded': True,
            'rel': True,
            'result': 'PASS',
            'state': 'RECORDED',
            'subject_ref_kind': 'aud.release_identity'},
 'unknown_artifact': '23503:evidence_artifact_not_in_tenant',
 'unknown_kind': '23514:evidence_subject_kind_unknown',
 'unknown_release': '23503:evidence_subject_not_in_tenant',
 'verdict_on_documentary_subject': '55000:HELD: a PASS/FAIL verdict binds a registered release identity; ops.evidence_artifact records OPEN or '
                                   'NOT_RUN only'}),
    'assign': _eq({'assigned': {'independence': 'INDEPENDENT',
              'mode_source': 'DEFAULT',
              'replayed': False,
              'state': 'ASSIGNED',
              'work_kind': 'RULE_DEFINITION_DOCUMENT'},
 'assigner_observes': {'independence': 'INDEPENDENT', 'mode_source': 'DEFAULT'},
 'case_update': '23514:verification_case identity is immutable',
 'cutoff_before_capture': '23514:population_cutoff_before_capture',
 'cutoff_in_future': '23514:population_cutoff_in_future',
 'default_self_check': '42501:verification_observer_not_independent',
 'empty_rule': '23514:verification_request_invalid',
 'invalid': '23514:verification_request_invalid',
 'no_grant': '42501:authority held',
 'observer_not_member': '23514:observer_not_current_member',
 'observer_unknown': '23514:observer_not_current_member',
 'other_worker_observes': {'independence': 'INDEPENDENT', 'mode_source': 'DEFAULT'},
 'owner_forged_case': '23514:verification_case_independence_mismatch',
 'owner_self_check_case': '23514:verification_case_mode_mismatch',
 'replay': {'replayed': True, 'state': 'ASSIGNED'},
 'same_key_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'sample_digest': True,
 'stored': {'actor': True,
            'decision': 'AssignIndependentCheck',
            'hash': True,
            'mode': 'ANOTHER_PERSON',
            'observer': True,
            'population_ref_kind': 'ops.evidence_artifact',
            'setting_id': None,
            'worker': True},
 'unknown_population': '23503:population_not_in_tenant'}),
    'independence': _eq({'default_any_kind': 'ANOTHER_PERSON:DEFAULT',
 'default_everywhere': ['A:ANOTHER_PERSON:DEFAULT', 'B:ANOTHER_PERSON:DEFAULT'],
 'floor': ['A:ANOTHER_PERSON:MANDATORY_FLOOR', 'B:ANOTHER_PERSON:MANDATORY_FLOOR'],
 'floor_independent': {'independence': 'INDEPENDENT', 'mode_source': 'MANDATORY_FLOOR'},
 'floor_self_check': '42501:verification_observer_not_independent',
 'history': '1=SELF_CHECK_ALLOWED,2=ANOTHER_PERSON',
 'invalid_mode': '23514:verification_independence_invalid',
 'invalid_work_kind': '23514:verification_independence_invalid',
 'lowering_after_raise': '23514:mandatory_separation_cannot_be_lowered',
 'lowering_setting_refused': '23514:mandatory_separation_cannot_be_lowered',
 'missing_reason': '23514:verification_independence_invalid',
 'no_grant': '42501:authority held',
 'other_kind_still_default': 'ANOTHER_PERSON:DEFAULT',
 'owner_deletes_floor': '23514:mandatory_separation_cannot_be_lowered',
 'owner_lowers_floor': '23514:mandatory_separation_cannot_be_lowered',
 'owner_raises_floor': 'OK',
 'owner_self_check_setting': '23514:mandatory_separation_cannot_be_lowered',
 'owner_truncates_floor': '23514:mandatory_separation_cannot_be_lowered',
 'raising_setting': {'mode': 'ANOTHER_PERSON', 'replayed': False, 'seq': '2'},
 'replay': {'mode': 'SELF_CHECK_ALLOWED', 'replayed': True, 'seq': '1'},
 'same_key_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'self_check_under_setting': {'independence': 'SELF_CHECK', 'mode_source': 'SETTING'},
 'set': {'mode': 'SELF_CHECK_ALLOWED', 'replayed': False, 'seq': '1'},
 'setting_gap': '23514:verification_independence_setting_not_contiguous',
 'setting_update': '23514:verification_independence_setting identity is immutable',
 'stale': '40001:stale_expected_version',
 'stale_after_set': '40001:stale_expected_version',
 'tenant_b_still_default': '42501:verification_observer_not_independent',
 'unchanged': '23514:verification_independence_unchanged'}),
    'discrepancy': _eq({'corrected_without_correction': '23514:discrepancy_resolution_invalid',
 'correction_aud_action': '23514:correction_not_owning_domain',
 'correction_before_discrepancy': '23514:correction_precedes_discrepancy',
 'correction_delete': '23514:discrepancy_correction identity is immutable',
 'correction_ref_column': '23514:new row for relation "discrepancy" violates check constraint "discrepancy_correction_set_in_child"',
 'correction_reused': '23505:correction_receipt_already_used',
 'correction_unknown': '23503:correction_receipt_not_in_tenant',
 'created_resolved': '23514:discrepancy_created_open_only',
 'definer_resolve_without_resolution': '23514:discrepancy_state_changes_only_through_resolution',
 'duplicate_ids': '23514:discrepancy_resolution_invalid',
 'duplicate_observed': '23505:duplicate key value violates unique constraint "discrepancy_tenant_id_verification_case_id_observed_ref_key"',
 'evidence_1001': '23514:discrepancy_resolution_invalid',
 'evidence_before_discrepancy': '23514:reconciliation_precedes_discrepancy',
 'evidence_by_resolver': '42501:reconciliation_not_independent',
 'evidence_by_worker': '42501:reconciliation_not_independent',
 'resolver_is_worker': '42501:resolver_not_independent',
 'resolver_is_worker_other_case': '42501:resolver_not_independent',
 'evidence_documentary_not_run': '23514:reconciliation_not_verified',
 'evidence_fail': '23514:reconciliation_not_verified',
 'evidence_open': '23514:reconciliation_not_verified',
 'evidence_unknown': '23503:evidence_reference_not_in_tenant',
 'foreign_case': '23503:discrepancy_reference_not_in_tenant',
 'foreign_observed': '23503:discrepancy_reference_not_in_tenant',
 'held_expected_kind': '55000:HELD: discrepancy expected_ref_kind aud.acceptance_case has no table',
 'invalid_kind': '23514:discrepancy_resolution_invalid',
 'no_correction_required': {'replayed': False, 'state': 'RESOLVED'},
 'no_correction_with_correction': '23514:discrepancy_resolution_invalid',
 'no_evidence': '23514:reconciliation_evidence_required',
 'no_grant': '42501:authority held',
 'nothing_written': 0,
 'observed_evidence_receipt': {'replayed': False, 'state': 'RESOLVED'},
 'owner_correction_on_no_correction': '23514:discrepancy_resolution_invalid',
 'owner_delete': '23514:discrepancy identity is immutable',
 'owner_incomplete_resolution': '23514:discrepancy_state_changes_only_through_resolution',
 'owner_late_correction': '23514:discrepancy_not_open',
 'owner_overwrite_ref': '23514:discrepancy_state_changes_only_through_resolution',
 'owner_reopen': '23514:discrepancy_state_changes_only_through_resolution',
 'owner_resolution_direct': '23514:reconciliation_not_verified',
 'owner_resolve_without_resolution': '23514:discrepancy_state_changes_only_through_resolution',
 'replay': {'replayed': True, 'state': 'RESOLVED'},
 'resolution_update': '23514:discrepancy_resolution identity is immutable',
 'resolve_again': '23514:discrepancy_not_open',
 'resolved': {'replayed': False, 'state': 'RESOLVED'},
 'resolved_id': True,
 'same_key_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'states': 'RESOLVED,RESOLVED,OPEN,RESOLVED',
 'stored': {'correction_receipt': 'AdjustStockCount:RECORDED',
            'correction_receipt_ref': None,
            'corrections': 1,
            'evidence': 1,
            'exp': True,
            'obs': True,
            'resolution_kind': 'CORRECTED',
            'resolver': True,
            'state': 'RESOLVED',
            'version': '2'},
 'unknown_discrepancy': '23503:discrepancy_not_found',
 'unknown_expected_kind': '23514:discrepancy_reference_kind_invalid'}),
    'audit': _eq({'actions_A': 'AssignIndependentCheck=5,ConfigureVerificationIndependence=2,RecordEvidence=8,ResolveDiscrepancy=3',
 'delete': '23514:audit_record identity is immutable',
 'every_write_audited': True,
 'forge_fork': '23514:audit_chain_link_mismatch',
 'forge_wrong_hash': '23514:new row for relation "audit_record" violates check constraint "audit_record_hash_matches"',
 'forge_wrong_previous': '23514:audit_chain_link_mismatch',
 'fork_with_triggers_off': '23505:duplicate key value violates unique constraint "audit_record_tenant_id_seq_key"',
 'hash_ignores_timezone': True,
 'links': True,
 'native_writes_A': '18',
 'second_genesis_with_triggers_off': '23505:duplicate key value violates unique constraint "audit_record_tenant_id_seq_key"',
 'subjects_resolve': True,
 'tamper_rehashed': {'first_broken_seq': '3', 'ok': False},
 'tamper_without_rehash': '23514:new row for relation "audit_record" violates check constraint "audit_record_hash_matches"',
 'truncate': '23514:audit_record identity is immutable',
 'update': '23514:audit_record identity is immutable',
 'verify_A': {'first_broken_seq': None, 'head': True, 'length': 18, 'ok': True},
 'verify_B': {'first_broken_seq': None, 'head': True, 'length': 2, 'ok': True},
 'verify_after_rollback': True,
 'verify_unknown_tenant': {'length': 0, 'ok': True}}),
    'concurrency': _eq({'chain': {'added': 2, 'ok': True},
 'chain_after_parallel': {'first_broken_seq': None, 'ok': True},
 'first_seq': 1,
 'no_fork': True,
 'other_tenant_not_blocked': True,
 'parallel_writes': 6,
 'second_seq': 2,
 'second_session_waits': 'advisory',
 'second_still_waiting': 1}),
    'h2': _eq({'assign_foreign_observer': '23514:observer_not_current_member',
 'assign_foreign_population': '23503:population_not_in_tenant',
 'context_after_call': 'caller-value',
 'context_after_commit': '',
 'definer_audit_B_under_A': '42501:new row violates row-level security policy for table "audit_record"',
 'definer_context_A_foreign': {'audit_record': 0,
                               'discrepancy': 0,
                               'discrepancy_correction': 0,
                               'discrepancy_resolution': 0,
                               'release_identity': 0,
                               'verification_case': 0,
                               'verification_independence_setting': 0},
 'definer_context_A_own': {'audit_record': 27,
                           'discrepancy': 4,
                           'discrepancy_correction': 2,
                           'discrepancy_resolution': 3,
                           'release_identity': 2,
                           'verification_case': 5,
                           'verification_independence_setting': 10},
 'definer_documentary_receipt': '42501:new row violates row-level security policy for table "evidence_receipt"',
 'definer_global_registries': {'floors': 2, 'kinds': 12, 'write': '42501:permission denied for table verification_work_kind'},
 'definer_insert_B_under_A': '42501:new row violates row-level security policy for table "verification_independence_setting"',
 'definer_native_receipt_B_under_A': '42501:new row violates row-level security policy for table "evidence_receipt"',
 'definer_no_context': {'audit_record': 0,
                        'discrepancy': 0,
                        'discrepancy_correction': 0,
                        'discrepancy_resolution': 0,
                        'release_identity': 0,
                        'verification_case': 0,
                        'verification_independence_setting': 0},
 'definer_update_B_under_A': 0,
 'evidence_foreign_artifact': '23503:evidence_artifact_not_in_tenant',
 'evidence_foreign_release': '23503:evidence_subject_not_in_tenant',
 'evidence_other_tenant_authority': '42501:authority held',
 'owner_sees': {'audit_record': 30,
                'discrepancy': 5,
                'discrepancy_correction': 2,
                'discrepancy_resolution': 3,
                'release_identity': 4,
                'verification_case': 6,
                'verification_independence_setting': 11},
 'preexisting_receipt_read_cross_tenant': True,
 'preset_context': '23503:evidence_subject_not_in_tenant',
 'resolve_foreign_correction': '23503:correction_receipt_not_in_tenant',
 'resolve_foreign_discrepancy': '23503:discrepancy_not_found',
 'resolve_foreign_evidence': '23503:evidence_reference_not_in_tenant',
 'setting_other_tenant_authority': '42501:authority held'}),
    'read_committed': _eq({'assign_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                        'authority',
 'record_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                           'authority',
 'resolve_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                            'authority',
 'set_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                     'authority'}),
    'verified_subject': _eq({'compatibility_stage': True, 'guard_first': 4})
})

# 050 slice B business hierarchy (MC04 R-05..R-07; FG-05, FG-06, FG-08..FG-11): ProvisionLegalEntity (R-06 HELD), ProvisionBusiness, ConfigureLocation,
# TransitionBusinessLifecycle, Preflight/ProvisionBusinessHierarchy with setup receipt, PublishLocalePolicy; LOCATION scope kind; audit chain; exact
register('business_hierarchy_postgres', [], {
    'fixture': _eq({'review': 'real'}),
    'roles': _eq({'admission_before_effects': 9,
 'c10_app_reader': {'internal': 0, 'public_functions': 0, 'tables': 0},
 'c10_app_writer': {'internal': 0, 'public_functions': 7, 'tables': 0},
 'definer_scope_policies': ['c10_definer_end_business_scope:UPDATE',
                            'c10_definer_end_location_scope:UPDATE',
                            'c10_definer_end_site_scope:UPDATE',
                            'c10_definer_insert_org_scope:INSERT',
                            'c10_definer_insert_site_scope:INSERT',
                            'c10_definer_select:SELECT'],
 'forced_rls': 6,
 'functions_present': 12,
 'graph_lock_first': ['configure_location',
                      'provision_business',
                      'provision_business_hierarchy',
                      'provision_legal_entity',
                      'transition_business_lifecycle'],
 'guard_order': 6,
 'internal_definer_owned_pinned_invoker': 3,
 'no_custom_set_clause': 0,
 'public_execute': 0,
 'scope_constraints': ['business_scope_coverage',
                       'location_scope_no_overlap',
                       'scope_location_fk',
                       'scope_registry_scope_kind_check',
                       'tenant_entity_business_site_location_shape'],
 'security_definer_outside_api': ['pol.require_enforcement_current', 'pol.require_settings_audit', 'pol.require_settings_audit_matches'],
 'tables_present': 6,
 'tenant_scoped_policies': 5,
 'unscoped_new_policies': ['language_profile:SELECT'],
 'writer_calls_internal': '42501:permission denied for function _publish_locale',
 'writer_context_reset': 6,
 'writer_reads_table': '42501:permission denied for schema org',
 'writers_definer_owned_pinned': 7}),
    'language': _eq({'delete': '23514:language_profile identity is immutable',
 'digest_matches': True,
 'profiles': ['BN:bn:bn-BD:latn:b02-language-2', 'EN:en:en:latn:b02-language-2', 'ENG_BNG:bn:bn-BD:latn:b02-language-2'],
 'terminology': ['900e2343b3e99f1e67118ff2ace6b3b861a30759a589f54514596ba081e81c16'],
 'update': '23514:language_profile identity is immutable',
 'wrong_digest': '23514:new row for relation "language_profile" violates check constraint "language_profile_manifest_matches"'}),
    'legal_entity': _eq({'created': {'audit': True, 'replayed': False, 'scope': True},
 'currency_absent': '55000:HELD: NEEDS_INFORMATION base_currency',
 'currency_invalid': '23514:legal_entity_request_invalid',
 'foreign_evidence': '23503:evidence_reference_not_in_tenant',
 'foreign_scope': '42501:authority held',
 'future': '23514:effective_time_not_live',
 'jurisdiction_absent': '55000:HELD: NEEDS_INFORMATION jurisdiction_key',
 'key_invalid': '23514:legal_entity_request_invalid',
 'name_absent': '23514:legal_entity_request_invalid',
 'no_grant': '42501:authority held',
 'non_member': '42501:authority held',
 'not_live': '23514:effective_time_not_live',
 'nothing_written_on_refusal': 1,
 'owner_registration_insert': '42501:new row violates row-level security policy for table "legal_entity"',
 'registration_held': '55000:HELD: R-06 legal registration number rules are not decided; registration_ref must be absent',
 'replay': {'audit': True, 'replayed': True, 'scope': True},
 'replay_same_entity': True,
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'stored': {'action_key': 'ProvisionLegalEntity',
            'audits': 1,
            'base_currency': 'XTS',
            'contract_version': '0.4-semantic-audit-candidate',
            'current': True,
            'ev': True,
            'idempotency_key': 'le-1',
            'jurisdiction_key': 'XJ-SYNTH',
            'legal_name': 'Synthetic Legal Name',
            'open': True,
            'registration_ref': None,
            'rstate': 'RECORDED',
            'same_from': True,
            'scope_kind': 'ENTITY',
            'setup_key': 'le-1',
            'state': 'ACTIVE'}}),
    'business': _eq({'business_has_no_currency_column': 0,
 'counts': {'businesses': 1, 'policies': 1},
 'created': {'assoc': True, 'locale': True, 'replayed': False, 'scope': True},
 'currency_absent': '55000:HELD: NEEDS_INFORMATION base_currency',
 'currency_not_entity': '23514:business_currency_not_entity_currency',
 'entity_other_tenant': '23503:business_entity_not_current_in_tenant',
 'entity_unknown': '23503:business_entity_not_current_in_tenant',
 'locale_absent': '55000:HELD: NEEDS_INFORMATION locale',
 'locale_unknown': '23514:locale_profile_unknown',
 'name_invalid': '23514:business_request_invalid',
 'no_grant': '42501:authority held',
 'profile_not_ready': '23503:business_profile_not_ready',
 'profile_unknown': '23503:business_profile_not_ready',
 'replay': True,
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'second': {'currency': 'XTT', 'jurisdiction': 'XJ-OTHER', 'language_profile_key': 'ENG_BNG', 'locale': 'bn-BD'},
 'stored': {'action_key': 'ProvisionBusiness',
            'assoc_entity': True,
            'assoc_open': True,
            'change_mode': 'BOOTSTRAP',
            'contract_version': '0.4-semantic-audit-candidate',
            'currency': 'XTS',
            'current': True,
            'fallback_profile_keys': ['EN', 'BN'],
            'jurisdiction': 'XJ-SYNTH',
            'language_profile_key': 'BN',
            'locale': 'bn-BD',
            'lp_scope': True,
            'lp_version': '1',
            'manifest': True,
            'name': 'Synthetic Business',
            'no_review': True,
            'scope_entity': True,
            'scope_kind': 'BUSINESS',
            'setup_key': 'bz-1',
            'state': 'ACTIVE',
            'timezone': 'Asia/Dhaka',
            'version': '1'},
 'timezone_absent': '55000:HELD: NEEDS_INFORMATION timezone',
 'timezone_unknown': '23514:timezone_unknown'}),
    'location': _eq({'cap': {'n': 3, 'ok': True},
 'child': {'custodian': None, 'replayed': False},
 'code_invalid': '23514:location_request_invalid',
 'code_reused': '23505:location_code_already_used',
 'custodian_grants': 0,
 'custodian_link': {'state': 'ACTIVE', 'via_membership': True, 'who': True},
 'custodian_not_member': '23514:location_custodian_not_current_member',
 'custodian_other_tenant': '23514:location_custodian_not_current_member',
 'custodian_unknown': '23514:location_custodian_not_current_member',
 'delete': '23514:location identity is immutable',
 'kind_absent': '23514:location_request_invalid',
 'no_grant': '42501:authority held',
 'own_parent': '23514:new row for relation "location" violates check constraint "location_not_own_parent"',
 'parent_other_site': '23503:location_parent_not_in_site',
 'parent_unknown': '23503:location_parent_not_in_site',
 'replay': True,
 'retarget_parent': '23514:location identity is immutable',
 'root': {'custodian': True, 'replayed': False, 'scope': True},
 'same_code_other_site': False,
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'scope_outside_site': '23514:location_scope_outside_site_scope',
 'scope_shape': '23514:new row for relation "scope_registry" violates check constraint "tenant_entity_business_site_location_shape"',
 'scope_wrong_site': '23503:insert or update on table "scope_registry" violates foreign key constraint "scope_location_fk"',
 'scopes': ['L-BIN-1:LOCATION:true:true:true', 'L-ROOT:LOCATION:true:true:true', 'L-SHELF-1:LOCATION:true:true:true'],
 'site_other_tenant': '23503:location_site_not_active_in_tenant',
 'site_unknown': '23503:location_site_not_active_in_tenant'}),
    'lifecycle': _eq({'archive': {'replayed': False, 'state': 'ARCHIVED', 'version': '4'},
 'archive_with_site': '23514:business_archive_requires_closed_sites',
 'archived_scope_ended': True,
 'definer_state_without_history': '42501:new row violates row-level security policy for table "business"',
 'duplicate_reconciliation': '23514:business_lifecycle_request_invalid',
 'foreign_business': '23503:business_not_in_tenant',
 'foreign_review': '23503:evidence_reference_not_in_tenant',
 'history': 'PAUSE:ACTIVE>PAUSED:2,RESUME:PAUSED>ACTIVE:3,ARCHIVE:ACTIVE>ARCHIVED:4',
 'history_delete': '23514:business_lifecycle identity is immutable',
 'history_update': '23514:business_lifecycle identity is immutable',
 'invalid_transition': '23514:business_lifecycle_request_invalid',
 'no_grant': '42501:authority held',
 'no_reconciliation': '23514:business_lifecycle_request_invalid',
 'other_business_untouched': 'ACTIVE:1',
 'pause': {'replayed': False, 'state': 'PAUSED', 'version': '2'},
 'pause_again': '23514:business_state_does_not_allow_pause',
 'pause_replay': {'replayed': True, 'state': 'PAUSED', 'version': '2'},
 'paused_scope_not_current': True,
 'reason_absent': '23514:business_lifecycle_request_invalid',
 'resume': {'replayed': False, 'state': 'ACTIVE', 'version': '3'},
 'resume_active': '23514:business_state_does_not_allow_resume',
 'resume_archived': '23514:business_state_does_not_allow_resume',
 'site_under_paused': '23503:site_business_not_active_in_tenant',
 'stale': '23514:business_version_conflict'}),
    'hierarchy': _eq({'created': {'businesses': 1, 'locations': 2, 'replayed': False, 'sites': 1},
 'cycle': '23514:hierarchy_location_cycle',
 'digest_mismatch': '23514:hierarchy_preflight_digest_mismatch',
 'duplicate_location_code': '23514:hierarchy_request_invalid: businesses[0].sites[0].locations[1].location_code',
 'fault_after_site': {'businesses': 0, 'receipts': 0, 'refusal': 'P0001:injected fault after site insert', 'sites': 0},
 'forged_manifest': '23514:new row for relation "hierarchy_setup_receipt" violates check constraint "hierarchy_manifest_digest_matches"',
 'locale_absent': '55000:HELD: NEEDS_INFORMATION businesses[0].locale',
 'manifest_matches_rows': True,
 'new_entity_intent': '55000:HELD: a new legal entity intent is not supported here; provision the legal entity first (ProvisionLegalEntity)',
 'no_grant': '42501:authority held',
 'nothing_written': {'receipts': 0, 'sites': 0},
 'preflight': {'business_count': 1, 'location_count': 2, 'site_count': 1},
 'preflight_no_grant': '42501:authority held',
 'preflight_order_independent': True,
 'profile_not_ready': '23503:business_profile_not_ready',
 'receipt_update': '23514:hierarchy_setup_receipt identity is immutable',
 'replay': True,
 'same_intent_other_actor': '23505:hierarchy_intent_already_provisioned',
 'same_intent_other_key': {'replayed': True, 'same': True},
 'same_key_other_intent': '23505:idempotency_key_reused_with_different_payload',
 'self_parent': '23514:hierarchy_location_cycle',
 'site_code_used': '23505:hierarchy_site_code_already_used',
 'site_kind_absent': '55000:HELD: NEEDS_INFORMATION businesses[0].sites[0].site_kind',
 'stored': {'audits': 1,
            'entity': True,
            'intent': True,
            'locale': 'ENG_BNG:Asia/Dhaka:XTS:XJ-SYNTH',
            'manifest_hash': True,
            'nb': 1,
            'receipts': 1,
            'ref_held': True,
            'scopes': 4,
            'tree': ['H-BIN<H-ROOM', 'H-ROOM<-']},
 'timezone_absent': '55000:HELD: NEEDS_INFORMATION businesses[0].timezone',
 'unknown_entity': '55000:HELD: the hierarchy entity is not a current legal entity of this tenant',
 'unknown_parent_code': '23514:hierarchy_request_invalid: businesses[0].sites[0].locations[0].parent_location_code',
 'unknown_property': '23514:hierarchy_request_invalid: tenant_hint'}),
    'locale': _eq({'chain_linked': True,
 'delete': '23514:locale_policy identity is immutable',
 'final_version': 3,
 'forge_currency': '23514:locale_policy_legal_basis_mismatch',
 'forge_fork': '23514:locale_policy_chain_mismatch',
 'forge_jurisdiction': '23514:locale_policy_legal_basis_mismatch',
 'forge_retroactive': '23514:locale_policy_not_prospective',
 'forge_two_fields': '23514:locale_policy_mode_changes_other_field',
 'forge_without_review': '23514:new row for relation "locale_policy" violates check constraint "locale_policy_change_reviewed"',
 'forge_wrong_entity': '23514:locale_policy_scope_mismatch',
 'history': '1:BOOTSTRAP:BN:Asia/Dhaka:XTS:XJ-SYNTH,2:DISPLAY_LOCALE:EN:Asia/Dhaka:XTS:XJ-SYNTH,3:BUSINESS_TIMEZONE:EN:UTC:XTS:XJ-SYNTH',
 'initial': {'change_mode': 'BOOTSTRAP',
             'currency': 'XTS',
             'has_prior': False,
             'jurisdiction': 'XJ-SYNTH',
             'language_profile_key': 'BN',
             'locale': 'bn-BD',
             'reviewed': False,
             'timezone': 'Asia/Dhaka',
             'version': '1'},
 'locale_missing': '23514:locale_policy_request_invalid',
 'locale_only': {'replayed': False, 'version': 2},
 'locale_only_head': {'change_mode': 'DISPLAY_LOCALE',
                      'currency': 'XTS',
                      'has_prior': True,
                      'jurisdiction': 'XJ-SYNTH',
                      'language_profile_key': 'EN',
                      'locale': 'en',
                      'reviewed': True,
                      'timezone': 'Asia/Dhaka',
                      'version': '2'},
 'locale_only_invariant': {'business': True, 'entity': True, 'first': True},
 'locale_unknown': '23514:locale_profile_unknown',
 'locale_with_timezone': '23514:locale_policy_request_invalid',
 'mode_invalid': '23514:locale_policy_request_invalid',
 'no_grant': '42501:authority held',
 'public_writer_positive_path': 'NOT_RUN: PublishLocalePolicy approval requests open in slice E',
 'replay': True,
 'review_missing': '23514:locale_policy_request_invalid',
 'review_other_action': '42501:locale_policy_review_not_an_approval_of_this_change',
 'review_unknown': '23503:locale_policy_review_not_in_tenant',
 'scope_not_business': '23503:locale_policy_scope_not_current_business',
 'scope_other_tenant': '23503:locale_policy_scope_not_current_business',
 'stale': '23514:locale_policy_version_conflict',
 'timezone_missing': '23514:locale_policy_request_invalid',
 'timezone_only': {'replayed': False, 'version': 3},
 'timezone_only_head': {'change_mode': 'BUSINESS_TIMEZONE',
                        'currency': 'XTS',
                        'has_prior': True,
                        'jurisdiction': 'XJ-SYNTH',
                        'language_profile_key': 'EN',
                        'locale': 'en',
                        'reviewed': True,
                        'timezone': 'UTC',
                        'version': '3'},
 'timezone_only_invariant': {'business': True, 'entity': True, 'first': True},
 'timezone_unknown': '23514:timezone_unknown',
 'timezone_with_locale': '23514:locale_policy_request_invalid',
 'unchanged': '23514:locale_policy_unchanged',
 'update': '23514:locale_policy identity is immutable'}),
    'concurrency': _eq({'audit_chain': {'first_broken_seq': None, 'ok': True},
 'business': ['OK', 'REPLAYED'],
 'business_rows': 1,
 'hierarchy': ['OK', 'REPLAYED'],
 'hierarchy_rows': 1,
 'legal_entity': ['OK', 'REPLAYED'],
 'legal_entity_rows': 1,
 'lifecycle': ['23514:business_version_conflict', 'OK'],
 'lifecycle_rows': 1,
 'locale': ['23514:locale_policy_version_conflict', 'OK'],
 'locale_versions': 1,
 'location': ['23505:location_code_already_used', 'OK'],
 'location_rows': 1}),
    'h2': _eq({'business_other_tenant_entity': '23503:business_entity_not_current_in_tenant',
 'context_after_call': 'caller-value',
 'definer_business_other_tenant': 0,
 'definer_context_A_own': {'business_lifecycle': 4, 'hierarchy_setup_receipt': 2, 'locale_policy': 9, 'location': 9, 'location_custodian': 1},
 'definer_context_B': {'business_lifecycle': 0, 'hierarchy_setup_receipt': 0, 'locale_policy': 0, 'location': 0, 'location_custodian': 0},
 'definer_entity_scope_other_tenant': '42501:new row violates row-level security policy for table "scope_registry"',
 'definer_insert_A_under_B': 'invisible',
 'definer_no_context': {'business_lifecycle': 0, 'hierarchy_setup_receipt': 0, 'locale_policy': 0, 'location': 0, 'location_custodian': 0},
 'definer_tenant_scope': '42501:new row violates row-level security policy for table "scope_registry"',
 'lifecycle_other_tenant_business': '23503:business_not_in_tenant',
 'locale_other_tenant_scope': '23503:locale_policy_scope_not_current_business',
 'location_other_tenant_parent': '23503:location_parent_not_in_site',
 'preset_context': '23503:location_site_not_active_in_tenant'}),
    'read_committed': _eq({'business_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                          'authority',
 'entity_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                           'authority',
 'hierarchy_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove '
                              'current authority',
 'lifecycle_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                           'authority',
 'locale_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                        'authority',
 'location_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove '
                             'current authority'}),
    'audit': _eq({'actions': ['ConfigureLocation',
             'ProvisionBusiness',
             'ProvisionBusinessHierarchy',
             'ProvisionLegalEntity',
             'PublishLocalePolicy',
             'TransitionBusinessLifecycle'],
 'chain_A': {'first_broken_seq': None, 'ok': True},
 'chain_B': {'first_broken_seq': None, 'ok': True},
 'one_per_receipt': None})
})

# 051 slice C scoped authority (C10-DEC-0016 FND-B02-11..13; MC04 R-02, R-04, R-08 OFF, R-09; C/2 SwitchContext, C/3 ResolveScope): scoped resolver
# below the tenant root (exact scope only; DENY at the scope or an ancestor wins), context selection with a gap-free scope version, the role-key
# registry and versioned role assignment with the slice E lookup, and the command routes of the 038/042 site writers; H1 and H2 parts for slice C.
register('scoped_authority_postgres', [], {
    'roles': _eq({'admission_after_authority_before_effects': 7,
 'c10_app_reader': {'internal': 0, 'public_functions': 0, 'tables': 0},
 'c10_app_writer': {'internal': 0, 'public_functions': 8, 'tables': 0},
 'forced_rls': 3,
 'functions_present': 18,
 'graph_lock_first': ['assign_role_key', 'command_close_site', 'command_pause_site', 'register_role_key'],
 'guard_first': 10,
 'iam_invoker': 8,
 'inheritance_mode': 'OFF',
 'internal_definer_owned_pinned_invoker': 2,
 'no_custom_set_clause': 0,
 'producer_config': {'proconfig': ['search_path=pg_catalog'], 'prosecdef': False},
 'public_execute': 0,
 'registry': ['AssignRoleKey:NONMONETARY:assign_role_key:051:SUPPORTED:false',
              'RegisterRoleKey:NONMONETARY:register_role_key:051:SUPPORTED:false',
              'SwitchContext:NONMONETARY:switch_context:051:SUPPORTED:false'],
 'registry_states': ['NoSuchAction=UNKNOWN', 'SuspendTenant=HELD', 'SwitchContext=NONMONETARY', 'TransitionCapabilityAssignment=MONETARY'],
 'security_definer_outside_api': ['pol.require_enforcement_current', 'pol.require_settings_audit', 'pol.require_settings_audit_matches'],
 'tables_present': 3,
 'tenant_scoped_policies': ['context_selection:INSERT',
                            'context_selection:SELECT',
                            'role_assignment:INSERT',
                            'role_assignment:SELECT',
                            'role_key:INSERT',
                            'role_key:SELECT'],
 'unscoped_new_policies': 0,
 'writer_calls_internal': '42501:permission denied for function _mint_scoped',
 'writer_calls_lookup': '42501:permission denied for schema iam',
 'writer_context_reset': 7,
 'writer_reads_table': '42501:permission denied for schema iam',
 'writers_definer_owned_pinned': 8}),
    'h1_compat': _eq({'assign_role_key': '55000:HELD: provider-signed subject binding is not configured',
 'command_close_site': '55000:HELD: provider-signed subject binding is not configured',
 'command_create_site': '55000:HELD: provider-signed subject binding is not configured',
 'command_pause_site': '55000:HELD: provider-signed subject binding is not configured',
 'command_resume_site': '55000:HELD: provider-signed subject binding is not configured',
 'grant_below_root': '55000:HELD: provider-signed subject binding is not configured',
 'nothing_written': 0,
 'register_role_key': '55000:HELD: provider-signed subject binding is not configured',
 'resolve_scope': '55000:HELD: provider-signed subject binding is not configured',
 'switch_context': '55000:HELD: provider-signed subject binding is not configured'}),
    'h1_bound': _eq({'other_subject': '42501:subject is not verified in this transaction',
 'unbound_resolve': '42501:subject is not verified in this transaction',
 'unbound_route': '42501:subject is not verified in this transaction',
 'unbound_switch': '42501:subject is not verified in this transaction'}),
    'grants': _eq({'business_allow': {'epoch': 2, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'business_deny': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'capped': {'epoch': 2, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'chain_not_current': '23514:grant_scope_not_current',
 'delegable_parent': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'delegated_root_fact': 'NO_CURRENT_GRANT',
 'delegation_below_root': {'epoch': 2, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'deny_only_parent': '23514:parent_grant_not_allow',
 'entity': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'entity_stored': {'hold_reason': None, 'record_selector_kind': 'SCOPE_ALL', 'revisions': 'GRANT:1', 'scope': True, 'state': 'COMMITTED'},
 'location_allow': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'other_tenant_scope': '23503:grant_scope_not_in_tenant',
 'replay': {'epoch': 1, 'hold': None, 'replayed': True, 'state': 'COMMITTED'},
 'root_assign': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'root_fact_for_scoped': 'NO_CURRENT_GRANT',
 'site_allow': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'site_allow_under_deny': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'site_assign': {'epoch': 1, 'hold': None, 'replayed': False, 'state': 'COMMITTED'},
 'still_held_narrowing': {'epoch': None, 'hold': 'FIELD_NARROWING_UNSUPPORTED', 'replayed': False, 'state': 'HELD'}}),
    'resolver': _eq({'allow_other_branch': 'SCOPED_ALLOW_FACT',
 'capped': 'UNRESOLVED_CURRENCY',
 'chain': ['LOCATION:0', 'SITE:1', 'BUSINESS:2', 'ENTITY:3', 'TENANT:4'],
 'chain_ids': True,
 'delegated': 'DELEGATED_ALLOW_FACT',
 'delegator': 'SCOPED_ALLOW_FACT',
 'delegator_denied_at_ancestor': 'UNRESOLVED_ANCESTRY/DENY_FACT',
 'deny_at_ancestor_wins': 'DENY_FACT',
 'deny_at_scope': 'DENY_FACT',
 'exact_entity': 'SCOPED_ALLOW_FACT',
 'held_action': 'ACTION_NOT_REGISTERED',
 'location': 'SCOPED_ALLOW_FACT',
 'non_member': 'NOT_A_MEMBER',
 'not_inherited_business': 'ANCESTOR_GRANT_NOT_INHERITED',
 'not_inherited_location': 'NO_CURRENT_GRANT',
 'other_tenant_scope': 'SCOPE_NOT_CURRENT',
 'parent_revoked': 'UNRESOLVED_ANCESTRY',
 'paused_business': 'SCOPE_NOT_CURRENT',
 'r08_on_held': '55000:HELD: R-08 ancestor-scope inheritance is not decided; only the OFF switch is supported',
 'root_grant': 'ROOT_ALLOW_FACT',
 'root_without_grant': 'NO_CURRENT_GRANT',
 'unknown_action': 'ACTION_NOT_REGISTERED'}),
    'producer': _eq({'ancestor_deny': '23514:ALLOW scope decision is overridden by a current DENY grant',
 'ancestor_only': '23514:ALLOW scope decision requires a current ALLOW grant for this action and scope',
 'deny_decision': 'inserted',
 'exact_deny': '23514:ALLOW scope decision requires a current ALLOW grant for this action and scope',
 'other_membership': "23514:ALLOW scope decision below the tenant root requires the principal's own ACTIVE tenant-root membership and a current "
                     'scope chain',
 'root_allow_unchanged': 'inserted',
 'root_unchanged': '23514:ALLOW scope decision requires a current ALLOW grant for this action and scope',
 'scoped_allow': 'inserted'}),
    'resolve_scope': _eq({'allowed': {'allowed': True, 'reason_code': 'SCOPED_ALLOW_FACT'},
 'amount_held': '55000:HELD: amount resolution needs the native amount proof (H3); resolve without amount and currency',
 'amount_without_currency': '23514:resolve_scope_request_invalid',
 'bad_action_key': '23514:resolve_scope_request_invalid',
 'capped': {'allowed': False, 'reason_code': 'UNRESOLVED_CURRENCY'},
 'context_rule_held': '55000:HELD: record, field and context-rule resolution is not supported; grants are SCOPE_ALL with the registered default '
                      'fields',
 'delegated': {'allowed': True, 'reason_code': 'DELEGATED_ALLOW_FACT'},
 'denied': {'allowed': False, 'reason_code': 'DENY_FACT'},
 'denied_stored': 1,
 'field_paths_held': '55000:HELD: record, field and context-rule resolution is not supported; grants are SCOPE_ALL with the registered default '
                     'fields',
 'missing_scope': '23514:resolve_scope_request_invalid',
 'no_receipt': 0,
 'non_member': '42501:authority held',
 'not_inherited': {'allowed': False, 'reason_code': 'ANCESTOR_GRANT_NOT_INHERITED'},
 'record_refs_held': '55000:HELD: record, field and context-rule resolution is not supported; grants are SCOPE_ALL with the registered default '
                     'fields',
 'scope_other_tenant': '23503:resolve_scope_scope_not_in_tenant',
 'stored': {'action_key': 'SwitchContext', 'allowed': True, 'membership': True, 'principal': True, 'reason_code': 'SCOPED_ALLOW_FACT', 'scope': True},
 'unknown_action': {'allowed': False, 'reason_code': 'ACTION_NOT_REGISTERED'},
 'unknown_property': '23514:resolve_scope_request_invalid'}),
    'switch_context': _eq({'bad_key': '23514:context_request_invalid',
 'chain_linked': True,
 'current': {'scope': True, 'version': 3},
 'denied_by_ancestor': '42501:authority held',
 'entity': {'replayed': False, 'scope': True, 'version': 1},
 'entity_mismatch': '23514:context_hierarchy_mismatch',
 'forged_fork': '23514:context_selection_chain_mismatch',
 'hierarchy_mismatch': '23514:context_hierarchy_mismatch',
 'history': '1:ENTITY,2:SITE,3:SITE',
 'location': {'scope': True, 'version': 1},
 'no_grant_ancestor_only': '42501:authority held',
 'non_member': '42501:authority held',
 'not_uuid': '23514:context_request_invalid',
 'other_tenant_business': '23503:context_scope_not_current',
 'paused_business': '23503:context_scope_not_current',
 'receipt': {'audits': 1,
             'contract_version': '0.4-semantic-audit-candidate',
             'decision': 'SCOPED_ALLOW_FACT',
             'scope': True,
             'state': 'RECORDED',
             'v': '1'},
 'replay': {'replayed': True, 'scope': True, 'version': 1},
 'root': {'scope': True, 'version': 1},
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'site': {'replayed': False, 'scope': True, 'version': 2},
 'site_descendant_only': {'scope': True, 'version': 3},
 'tenant_mismatch': '23514:context_request_invalid',
 'tenant_missing': '23514:context_request_invalid',
 'unknown_property': '23514:context_request_invalid',
 'unknown_site': '23503:context_scope_not_current',
 'update': '23514:context_selection identity is immutable'}),
    'role_key': _eq({'bad_role_key': '23514:role_key_request_invalid',
 'delete': '23514:role_key identity is immutable',
 'duplicate_role': '23505:role_key_already_registered',
 'kind_unsupported': '23514:role_key_request_invalid',
 'no_grant': '42501:authority held',
 'non_member': '42501:authority held',
 'other_tenant_same_name': False,
 'registered': {'audit': True, 'replayed': False},
 'replay': True,
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'stored': ['reviewer.finance:REVIEWER:ROOT_ALLOW_FACT', 'reviewer.ops:REVIEWER:ROOT_ALLOW_FACT'],
 'update': '23514:role_key identity is immutable'}),
    'role_assignment': _eq({'again_current': '23514:role_assignment_already_current',
 'assign': {'operation': 'ASSIGN', 'replayed': False, 'version': 1},
 'bad_operation': '23514:role_assignment_request_invalid',
 'delete': '23514:role_assignment identity is immutable',
 'foreign_scope': '42501:authority held',
 'forge_other_membership': '23514:role_assignment_membership_mismatch',
 'forge_skip_version': '23514:role_assignment_chain_mismatch',
 'forge_wrong_prior': '23514:role_assignment_chain_mismatch',
 'history': 'ASSIGN:1:true,REVOKE:2:false,ASSIGN:3:false',
 'no_grant': '42501:authority held',
 'no_grant_at_scope': '42501:authority held',
 'non_member': '23514:role_assignee_not_current_member',
 'other_role_key': {'operation': 'ASSIGN', 'replayed': False, 'version': 1},
 'other_tenant_principal': '23514:role_assignee_not_current_member',
 'past_until': '23514:role_assignment_interval_invalid',
 'reassign': {'operation': 'ASSIGN', 'replayed': False, 'version': 3},
 'replay': {'operation': 'ASSIGN', 'replayed': True, 'version': 1},
 'revoke': {'operation': 'REVOKE', 'replayed': False, 'version': 2},
 'revoke_again': '23514:role_assignment_not_assigned',
 'revoke_with_until': '23514:role_assignment_request_invalid',
 'revoke_without_reason': '23514:role_assignment_request_invalid',
 'root_grant_cannot_reach': '42501:authority held',
 'root_scope': {'operation': 'ASSIGN', 'replayed': False, 'version': 1},
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'second_reviewer': {'operation': 'ASSIGN', 'replayed': False, 'version': 1},
 'self': '42501:self_role_assignment_forbidden',
 'stale': '23514:role_assignment_version_conflict',
 'stored': {'action_key': 'AssignRoleKey',
            'actor': True,
            'audits': 1,
            'decision_scope': True,
            'membership': True,
            'reason': 'synthetic rotation',
            'reason_code': 'SCOPED_ALLOW_FACT',
            'state': 'RECORDED'},
 'unknown_role': '23503:role_key_not_registered',
 'update': '23514:role_assignment identity is immutable'}),
    'lookup': _eq({'ancestor_not_inherited': {'reason': 'NOT_ASSIGNED', 'version': None},
 'descendant_not_inherited': {'reason': 'NOT_ASSIGNED', 'version': None},
 'eligible': {'reason': 'ELIGIBLE', 'version': 3},
 'expired': {'reason': 'ASSIGNMENT_EXPIRED', 'version': 1},
 'inactive_principal': 'MEMBERSHIP_NOT_CURRENT',
 'no_context': '42501:role lookup requires the tenant context',
 'not_assigned': {'reason': 'NOT_ASSIGNED', 'version': None},
 'other_context': '42501:role lookup requires the tenant context',
 'other_key': {'reason': 'ELIGIBLE', 'version': 1},
 'other_tenant_scope': {'reason': 'SCOPE_NOT_CURRENT', 'version': None},
 'root': {'reason': 'ELIGIBLE', 'version': 1},
 'second': {'reason': 'ELIGIBLE', 'version': 1},
 'unknown_key': {'reason': 'ROLE_KEY_UNKNOWN', 'version': None}}),
    'site_routes': _eq({'audit_subjects': ['CloseSite:org.site_lifecycle', 'CreateSite:org.site', 'PauseSite:org.site_lifecycle', 'ResumeSite:org.site_lifecycle'],
 'close': {'replayed': False, 'state': 'CLOSED', 'version': 3},
 'close_no_grant': '42501:authority held',
 'close_no_reason': '23514:site_close_reason_required',
 'create': {'audit': True, 'receipt': True, 'replayed': False, 'scope': True},
 'create_bad_key': '23514:site_command_request_invalid',
 'create_no_grant': '42501:authority held',
 'create_replay': {'replayed': True, 'same_receipt': True, 'same_site': True},
 'create_same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'legacy_key': '23505:idempotency_key_used_outside_command_route',
 'legacy_writer_untouched': 0,
 'pause': {'replayed': False, 'state': 'PAUSED', 'version': 1},
 'pause_again': '23514:site_state_does_not_allow_pause',
 'pause_replay': {'replayed': True, 'state': 'PAUSED', 'version': 1},
 'receipts': ['CreateSite:rs-1:RECORDED:true:1',
              'PauseSite:rs-p:RECORDED:true:1',
              'ResumeSite:rs-r:RECORDED:true:1',
              'CloseSite:rs-c:RECORDED:true:1'],
 'resume': {'replayed': False, 'state': 'ACTIVE', 'version': 2},
 'resume_stale': '23514:site_version_conflict',
 'site_scope_closed': True}),
    'after_close': _eq({'assign_closed': '42501:authority held',
 'grant_closed': '23503:grant_scope_not_in_tenant',
 'lookup_closed': {'reason': 'SCOPE_NOT_CURRENT', 'version': None},
 'resolve_closed': {'allowed': False, 'reason_code': 'SCOPE_NOT_CURRENT'},
 'switch_closed': '23503:context_scope_not_current'}),
    'h2': _eq({'assign_other_tenant_role': '23514:role_assignee_not_current_member',
 'context_after_call': 'caller-value',
 'context_after_replay': 'true:caller-value',
 'definer_context_A_own': {'context_selection': 6, 'role_assignment': 6, 'role_key': 3},
 'definer_context_B': {'context_selection': 0, 'role_assignment': 0, 'role_key': 0},
 'definer_insert_A_under_B': '42501:new row violates row-level security policy for table "role_key"',
 'definer_no_context': {'context_selection': 0, 'role_assignment': 0, 'role_key': 0},
 'preset_context': 'own tenant'}),
    'read_committed': _eq({'assign_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                        'authority',
 'register_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove '
                             'current authority',
 'resolve_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                            'authority',
 'route_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                          'authority',
 'switch_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current '
                        'authority'}),
    'concurrency': _eq({'assign_rows': 1,
 'assign_same_chain': ['23514:role_assignment_version_conflict', 'OK'],
 'assign_same_key': ['OK', 'REPLAYED'],
 'audit_chain': {'first_broken_seq': None, 'ok': True},
 'no_partial': 0,
 'register_same_role': ['23505:role_key_already_registered', 'OK'],
 'revoke_vs_assign': {'assign': '42501:authority held', 'assign_waited': True, 'revoke': 'COMMITTED'},
 'route_receipts': 1,
 'route_same_key': ['OK', 'REPLAYED'],
 'switch_gapless': True,
 'switch_two_keys': ['OK', 'OK']}),
    'audit': _eq({'actions': ['AssignRoleKey', 'CloseSite', 'CreateSite', 'PauseSite', 'RegisterRoleKey', 'ResumeSite', 'SwitchContext'],
 'chain_A': {'first_broken_seq': None, 'ok': True},
 'chain_B': {'first_broken_seq': None, 'ok': True},
 'one_per_receipt': None}),
})


# 052 slice E request lifecycle (C10-DEC-0013 FND-B02-17/18; MC04 H3 E part): RequestAction C/5, ReviewAction C/7 (ACKNOWLEDGE, expected version),
# TransitionRequest C/189 (WITHDRAW/EXPIRE; RETURN HELD), AdoptRequest C/6 (public HELD; owning-writer _adopt_request is the first T/460 writer, bound
# to the writer's own action key and effect digest; legacy cast_review refuses typed requests); exact
register('request_lifecycle_postgres', [], {
    'fixture': _eq({'evidence': 3, 'route_quorum': 2}),
    'roles': _eq({'c10_app_reader': {'internal': 0, 'public_functions': 0, 'tables': 0},
 'c10_app_writer': {'internal': 0, 'public_functions': 4, 'tables': 0},
 'cast_review_kept': 'c10_definer:true:true',
 'consumption_insert': {'i': True, 'p': ['c10_definer_insert:INSERT', 'c10_definer_select:SELECT']},
 'enforce_effect_app_execute': True,
 'forced_rls': True,
 'functions_present': 5,
 'internal_definer_owned_invoker': 1,
 'no_custom_parameter_set': 5,
 'policies': ['c10_definer_insert:INSERT:(tenant_id = aud.rls_tenant())', 'c10_definer_select:SELECT:(tenant_id = aud.rls_tenant())'],
 'public_execute': 0,
 'receipt_constraints': ['b01_receipt_evidence', 'command_receipt_intent_ref_check', 'command_receipt_request_fk', 'command_receipt_request_ref_check'],
 'registry': ['TransitionRequest:NONMONETARY:transition_request:052:SUPPORTED:false'],
 'security_definer_outside_api': ['pol.require_enforcement_current', 'pol.require_settings_audit', 'pol.require_settings_audit_matches'],
 'table_present': True,
 'writer_calls_internal': '42501:permission denied for function _adopt_request',
 'writer_reads_table': '42501:permission denied for schema pol',
 'writers_definer_owned_pinned': 4}),
    'request': _eq({'bad_action_key': '23514:request_action_invalid',
 'created': {'audit': True, 'replayed': False, 'required_reviewers': 2, 'route_is_policy': True, 'state': 'SUBMITTED', 'version': 1},
 'drift_registered': 'OK',
 'duplicate_evidence': '23514:request_action_invalid',
 'empty_reason': '23514:request_action_invalid',
 'foreign_evidence': '23503:evidence_reference_not_in_tenant',
 'monetary_action': '23514:action_is_monetary',
 'negative_source_version': '23514:request_action_invalid',
 'no_authority': '42501:authority held',
 'no_route_policy': '23514:review_route_unavailable',
 'nothing_written_by_refusals': 0,
 'outsider': '42501:authority held',
 'owner_typed_blank_reason': '23514:a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the '
                             "requester's current authority",
 'owner_typed_ok': 'OK',
 'owner_typed_other_action': '23514:a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the '
                             "requester's current authority",
 'owner_typed_with_amount': '23514:a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the '
                            "requester's current authority",
 'owner_untyped_nonmonetary': '55000:qualified native POL writer unavailable for this action',
 'payload_not_object': '23514:request_action_invalid',
 'registry_drift': '23514:action_subject_kind_drift',
 'replay': {'replayed': True, 'same': True, 'version': 1},
 'reserved_review': '23514:request_action_reserved',
 'reserved_settings': '23514:request_action_reserved',
 'same_key_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'same_key_other_window': '23505:idempotency_key_reused_with_different_payload',
 'stored': {'action_key': 'fixture.note.publish',
            'evidence': 1,
            'family': 'NONMONETARY_REQUEST',
            'has_amount': False,
            'hash_ok': True,
            'intent_version': 'CR-B02-REQUEST-LIFECYCLE-E/v1',
            'keys': ['action_key', 'evidence_ids', 'family_key', 'reason', 'requested_payload', 'source_expected_version'],
            'mode': 'APPLY_AFTER_REVIEW',
            'receipt': 'RequestAction:RECORDED:CR-B02-REQUEST-LIFECYCLE-E/v1',
            'receipt_actor': True,
            'sev': '7',
            'stage': 'review.1:2:PENDING',
            'stages': 1,
            'state': 'SUBMITTED',
            'target_direct_version': 'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1',
            'version': 1,
            'window_open': True},
 'unknown_evidence': '23503:evidence_reference_not_in_tenant',
 'unregistered_action': '23514:action_not_registered',
 'whitespace_reason': '23514:request_action_invalid',
 'window_in_past': '23514:request_action_invalid'}),
    'review': _eq({'ack_evidence': 1,
 'acknowledge': {'replayed': False, 'request_status': 'SUBMITTED', 'request_version': 1, 'stage_state': 'PENDING'},
 'acknowledge_not_counted': {'acknowledgements': 1, 'approvals': 1, 'stage': 'PENDING'},
 'acknowledge_replay': {'replayed': True, 'same': True},
 'after_approval': '23514:request_not_reviewable',
 'after_approval_current_version': '23514:request_not_reviewable',
 'approve_1': {'replayed': False, 'request_status': 'SUBMITTED', 'request_version': 1, 'stage_state': 'PENDING'},
 'approve_2': {'replayed': False, 'request_status': 'APPROVED', 'request_version': 2, 'stage_state': 'APPROVED'},
 'decisions': 'ACKNOWLEDGE,APPROVE,APPROVE',
 'foreign_evidence': '23503:evidence_reference_not_in_tenant',
 'invalid_decision': '23514:review_request_invalid',
 'legacy_cast_review': ['SUBMITTED', 'APPROVED'],
 'legacy_cast_review_typed': '23514:typed_request_requires_review_action',
 'legacy_cast_review_typed_second': '23514:typed_request_requires_review_action',
 'legacy_cast_review_typed_wrote': {'audits': 0, 'decisions': 0, 'receipts': 0, 'state': 'SUBMITTED:1'},
 'legacy_self_review': '23514:the requester cannot review their own request',
 'no_grant': '42501:authority held',
 'owner_self_acknowledge': '23514:review requires an independent, currently authorized reviewer, a pending stage and the exact request binding',
 'payload_hash_mismatch': '23514:request_payload_mismatch',
 'receipts': 3,
 'requester_self_review': '42501:reviewer_not_independent',
 'same_key_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'second_vote_after_acknowledge': '23505:reviewer_already_decided',
 'stale_version': '40001:stale_expected_version',
 'unknown_request': '42501:authority held',
 'unknown_stage': '23514:review_stage_unavailable',
 'whitespace_reason': '23514:review_request_invalid',
 'wrong_route_version': '23514:route_version_mismatch',
 'wrong_stage_key': '23514:review_stage_unavailable'}),
    'transition': _eq({'adopt_after_expire': '23514:request_expired',
 'adopt_after_withdraw': '23514:request_withdrawn',
 'adopt_withdrawn_approved': '23514:request_withdrawn',
 'cast_review_after_withdraw': '23514:typed_request_requires_review_action',
 'expire': {'replayed': False, 'state': 'EXPIRED', 'version': 2},
 'expire_too_early': '23514:request_not_expired',
 'expired_stages': 'EXPIRED',
 'invalid_transition': '23514:request_transition_invalid',
 'no_grant': '42501:authority held',
 'owner_row_delete': '23514:request_transition identity is immutable',
 'owner_row_truncate': '23514:request_transition identity is immutable',
 'owner_row_update': '23514:request_transition identity is immutable',
 'owner_row_wrong_actor': "23514:a request transition requires the request's current state and version, the allowed actor and its own TransitionRequest "
                          'decision and receipt',
 'owner_withdraw_approved_monetary': '23514:a resolved request cannot change state',
 'owner_withdraw_without_row': '23514:request state transition is not backed by its stages and decisions',
 'owner_withdrawn_back': '23514:a resolved request cannot change state',
 'return_held': '55000:HELD: a TransitionRequest RETURN is not decided; a reviewer returns a request with ReviewAction RETURN',
 'review_after_window': '23514:review_window_closed',
 'review_after_withdraw': '23514:request_not_reviewable',
 'review_after_withdraw_old_version': '40001:stale_expected_version',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'stale_version': '40001:stale_expected_version',
 'stored': {'actor_is_requester': True,
            'receipt': 'TransitionRequest:RECORDED:CR-B02-REQUEST-LIFECYCLE-E/v1',
            'request': 'WITHDRAWN:2',
            'row': 'WITHDRAW:SUBMITTED:1->WITHDRAWN:2',
            'stages': 'EXPIRED'},
 'unknown_request': '42501:authority held',
 'whitespace_reason': '23514:request_transition_invalid',
 'withdraw': {'effect_refs': [], 'evidence_ids': [], 'replayed': False, 'state': 'WITHDRAWN', 'version': 2},
 'withdraw_again': '23514:request_transition_not_allowed',
 'withdraw_approved_monetary': '23514:request_transition_not_allowed',
 'withdraw_approved_typed': {'replayed': False, 'state': 'WITHDRAWN', 'version': 3},
 'withdraw_by_other': '42501:transition_actor_not_allowed',
 'withdraw_pending_monetary': {'replayed': False, 'state': 'WITHDRAWN', 'version': 2},
 'withdraw_replay': {'replayed': True, 'same': True, 'state': 'WITHDRAWN'}}),
    'adopt': _eq({'adopted': {'approved_payload': {'n': 1, 'note': 'synthetic note'}, 'effects': 1, 'replayed': False, 'state': 'ADOPTED', 'version': 3},
 'after_failure': {'consumptions': 0, 'effects': 0, 'receipts': 0, 'request': 'APPROVED:2'},
 'atomic_failure': 'P0001:fixture effect failed',
 'binding_refusals_wrote': {'consumptions': 0, 'effects': 0, 'receipts': 0, 'requests': 'APPROVED:2,APPROVED:2'},
 'expire_adopted': '23514:request_already_adopted',
 'invalid_key': '23514:adopt_request_invalid',
 'monetary_not_adoptable': '23514:request_not_adoptable',
 'no_authority': '42501:authority held',
 'not_approved': '23514:request_not_approved',
 'not_requester': '42501:adopter_not_requester',
 'other_action_writer': '42501:adopt_action_mismatch',
 'other_action_writer_other_effect': '42501:adopt_action_mismatch',
 'other_effect_digest': '23514:adopt_effect_digest_mismatch',
 'other_effect_digest_extra_key': '23514:adopt_effect_digest_mismatch',
 'owner_adopted_back': '23514:a resolved request cannot change state',
 'owner_adopted_without_consumption': '23514:request state transition is not backed by its stages and decisions',
 'owner_adoption_receipt_ok_shape': 'OK',
 'owner_adoption_receipt_other_action': "23514:an adoption receipt requires the requester's approved typed request inside its review window",
 'owner_adoption_receipt_wrong_actor': "23514:an adoption receipt requires the requester's approved typed request inside its review window",
 'owner_committed_without_request': '23514:new row for relation "command_receipt" violates check constraint "b01_receipt_evidence"',
 'owner_consumption_delete': '23514:review_intent_consumption identity is immutable',
 'owner_consumption_update': '23514:review_intent_consumption identity is immutable',
 'owner_consumption_without_commit': '23514:review consumption requires exact apply-after-review basis',
 'owner_receipt_delete': '23514:command_receipt identity is immutable',
 'owner_receipt_update': '23514:command_receipt identity is immutable',
 'owner_second_adoption_receipt': "23514:an adoption receipt requires the requester's approved typed request inside its review window",
 'payload_mismatch': '23514:request_payload_mismatch',
 'public_exception_held': '55000:HELD: bounded exceptions (E7) are not built; an adoption that names one is held',
 'public_held': '55000:HELD: no owning-domain handler adopts action fixture.note.publish; an adoption happens only inside the owning writer',
 'public_replay': {'replayed': True, 'same_receipt': True, 'state': 'ADOPTED'},
 'replay': {'effects': 1, 'replayed': True, 'same_consumption': True, 'same_receipt': True, 'state': 'ADOPTED', 'version': 3},
 'review_adopted': '23514:request_not_reviewable',
 'same_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'second_key': '23505:request_already_adopted',
 'stale_version': '40001:stale_expected_version',
 'stored': {'actor_is_requester': True,
            'apply_digest': True,
            'apply_digest_binds_action_and_effect': True,
            'binding': True,
            'committed': True,
            'contract_version': 'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1',
            'effect_is_approved_payload': True,
            'effect_refs_exact': True,
            'final_decision': 'APPROVE:true',
            'occurrence': True,
            'receipt': True,
            'receipt_is_target_action': True,
            'receipt_state': 'COMMITTED',
            'request': 'ADOPTED:3',
            'request_ref': True,
            'stage_digest_length': 64},
 'window_closed': '23514:review_window_closed',
 'withdraw_adopted': '23514:request_already_adopted'}),
    'concurrency': _eq({'acknowledge_then_withdraw': {'acknowledge': 'SUBMITTED', 'final': 'WITHDRAWN:2', 'waited': True, 'withdraw': 'WITHDRAWN'},
 'cast_review_then_withdraw': {'cast_review': 'APPROVED', 'final': 'APPROVED:2', 'waited': True, 'withdraw': '40001:stale_expected_version'},
 'double_consumption': {'consumptions': 1, 'effects': 1, 'final': 'ADOPTED:3', 'first': 'ADOPTED', 'second': '23505:request_already_adopted', 'waited': True},
 'request_same_key': {'replayed': [False, True], 'same': True},
 'same_key_consumption': {'final': 'ADOPTED:3', 'first_replayed': False, 'second': '{"replayed":true,"effects":1}', 'waited': True},
 'withdraw_then_acknowledge': {'acknowledge': '40001:stale_expected_version', 'decisions': 0, 'final': 'WITHDRAWN:2', 'waited': True, 'withdraw': 'WITHDRAWN'}}),
    'audit': _eq({'chain_broken': None, 'chain_ok': True, 'every_write_audited': True, 'positive': True, 'subjects_resolve': True}),
    'h2': _eq({'adopt_other_tenant': '42501:authority held',
 'context_after_commit': '',
 'definer_context_A': {'foreign': 0, 'positive': True},
 'definer_context_B': {'foreign': 0, 'n': 0},
 'definer_insert_other_tenant': "23514:a request transition requires the request's current state and version, the allowed actor and its own TransitionRequest "
                                'decision and receipt',
 'definer_no_context': {'foreign': 0, 'n': 0},
 'foreign_member_request': '42501:authority held',
 'foreign_member_review': '42501:authority held',
 'preset_context': {'restored': True, 'state': 'WITHDRAWN'},
 'review_other_tenant': '42501:authority held',
 'transition_other_tenant': '42501:authority held'}),
    'read_committed': _eq({'adopt_request': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority',
 'owning_writer': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority',
 'request_action': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority',
 'review_action': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority',
 'transition_request': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority'}),
    'held': _eq({'adopt_exception': '55000:HELD: bounded exceptions (E7) are not built; an adoption that names one is held',
 'adopt_public': '55000:HELD: no owning-domain handler adopts action fixture.note.publish; an adoption happens only inside the owning writer',
 'transition_return': '55000:HELD: a TransitionRequest RETURN is not decided; a reviewer returns a request with ReviewAction RETURN'})
})


# 053 slice F capability registration (C10-DEC-0016 FND-B02-19, FND-19 / R-03, FND-B02-21; MC04 R-11, R-03 F part, R-12): synthetic-only C/9
# RegisterCapability under the live marker and exact environment identity (B-2 kept for every non-synthetic row), registry reconciliation
# (REGISTRY_DRIFT), C/105 PreviewActivation diff against the ACTIVE plan; FND-B02-20 (K-3 amended 57b9944): the method_version_ref family
# producer (RegisterRuleDefinition C/278 request, independent review, registration) under the same synthetic boundary; 031/052 guards replaced.
register('capability_method_postgres', [], {
    'plain': _eq({'capability_rows': 0,
 'method_request': '55000:HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)',
 'no_live_marker': True,
 'operational_review': '42501:platform_authority_not_current',
 'register': '55000:HELD: RegisterCapability has no admitted producer outside a live synthetic isolation context (B-2)',
 'superuser_method_definition': '42501:method_definition_requires_the_native_writer',
 'superuser_operational_insert': '23514:new row for relation "capability" violates check constraint "capability_platform_attestation_dependency"',
 'superuser_synthetic_claim': '42501:capability_registration_requires_the_native_writer'}),
    'boundary': _eq({'app_role_insert': '42501:permission denied for schema pol',
 'check_def': "CHECK (((NOT (attestation_class IS DISTINCT FROM 'SYNTHETIC'::text)) AND (state = 'REGISTERED'::text) AND (version = 1) AND "
              '(updated_at = created_at) AND (synthetic_marker_id IS NOT NULL) AND (environment_digest IS NOT NULL) AND (release_identity_id IS NOT '
              'NULL) AND (release_environment IS NOT NULL) AND (registered_by IS NOT NULL) AND (platform_grant_id IS NOT NULL) AND (review_id IS NOT '
              'NULL) AND (idempotency_key IS NOT NULL) AND (payload_hash IS NOT NULL)))',
 'definer_other_marker': '42501:capability_synthetic_marker_not_live',
 'definer_wrong_environment': '42501:capability_environment_identity_mismatch',
 'grantable_rows': 44,  # 34 through 053; +2 at 054 (EnrollDevice, RevokeDevice); +3 at 055 (DefineAttribute, ResolveEffectiveConfiguration, EnableTracking); +4 at 108 with handler_migration '050' (the 050 setup actions, K-3 B04-H135-SETUP-ACTIONS, #104); +1 at 133 with handler_migration '049' (RecordEvidence, K-160 (3), K-3 B04-K160-VALUATION-METHOD)
 'replica_operational_insert': '23514:new row for relation "capability" violates check constraint "capability_platform_attestation_dependency"',
 'rows_before': 0,
 'superuser_operational_insert': '23514:new row for relation "capability" violates check constraint "capability_platform_attestation_dependency"',
 'superuser_synthetic_claim': '42501:capability_registration_requires_the_native_writer'}),
    'register': _eq({'already_registered': '23505:capability_already_registered',
 'dependency_unknown': '23514:capability_dependency_not_current',
 'duplicate_dependency': '23514:capability_request_invalid',
 'dynamic_handler': '23514:capability_request_invalid',
 'expired_review': '42501:platform_review_expired',
 'held_four': {'A-01.01': '55000:HELD: capability A-01.01 is one of the four held capabilities',
               'E-10.02': '55000:HELD: capability E-10.02 is one of the four held capabilities',
               'G-02.05': '55000:HELD: capability G-02.05 is one of the four held capabilities',
               'I-06.07': '55000:HELD: capability I-06.07 is one of the four held capabilities'},
 'held_in_registry': '55000:HELD: action SuspendTenant is held in the registry',
 'invalid_key': '23514:capability_request_invalid',
 'key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'no_platform_grant': '42501:platform_authority_not_current',
 'no_review': '23514:capability_request_invalid',
 'no_selected_schema': '55000:HELD: no selected typed schema for action AddMember',
 'no_tenant_effect': {'active_capabilities': 0, 'assignments': 0, 'definitions': 0, 'entitlements': 0, 'grants': 0, 'platform_grants': 0},
 'other_actor_same_key': '23505:idempotency_key_reused_by_another_actor',
 'positive': {'replayed': False, 'state': 'REGISTERED'},
 'proof_fail': '55000:HELD: capability proof is not a PASS of the exact current release',
 'proof_not_run': '55000:HELD: capability proof is not a PASS of the exact current release',
 'proof_old_release': '55000:HELD: capability proof is not a PASS of the exact current release',
 'proof_other_tenant': '23503:capability_proof_not_in_tenant',
 'proof_unknown': '23503:capability_proof_not_in_tenant',
 'provider_paid': {'IssuePlatformInvoice': '55000:HELD: provider or paid capability IssuePlatformInvoice is not registrable (B-8/B-9)',
                   'ProvisionTenant': '55000:HELD: provider or paid capability ProvisionTenant is not registrable (B-8/B-9)',
                   'PublishPlatformPlan': '55000:HELD: provider or paid capability PublishPlatformPlan is not registrable (B-8/B-9)',
                   'RecordPlatformSettlement': '55000:HELD: provider or paid capability RecordPlatformSettlement is not registrable (B-8/B-9)',
                   'RenewPlatformSubscription': '55000:HELD: provider or paid capability RenewPlatformSubscription is not registrable (B-8/B-9)',
                   'TransitionActivationLane': '55000:HELD: provider or paid capability TransitionActivationLane is not registrable (B-8/B-9)',
                   'TransitionPlatformSubscription': '55000:HELD: provider or paid capability TransitionPlatformSubscription is not registrable '
                                                     '(B-8/B-9)'},
 'replay': {'replayed': True, 'same_id': True},
 'review_invalid_decision': '23514:platform_review_invalid',
 'review_key_reused_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'review_key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'review_of_other_request': '42501:capability_review_not_independent_synthetic_approval',
 'review_over_24h': '23514:platform_review_invalid',
 'review_reject': '42501:capability_review_not_independent_synthetic_approval',
 'review_replay': {'first': False, 'same_id': True, 'second': True},
 'reviewer_grant_only': '42501:platform_authority_not_current',
 'reviewer_without_grant': '42501:platform_authority_not_current',
 'revoked_reviewer': '42501:platform_review_reviewer_not_current',
 'row': {'action_key': 'SwitchContext',
         'attestation_class': 'SYNTHETIC',
         'environment_digest_matches': True,
         'handler_key': 'api.switch_context',
         'marker_live': True,
         'proof_tenant': True,
         'release_environment': 'SYNTH-STAGING',
         'release_is_current': True,
         'schema_version': '0.4-semantic-audit-candidate',
         'state': 'REGISTERED'},
 'row_delete': '23514:capability identity is immutable',
 'row_update': '23514:capability identity is immutable',
 'self_review': '42501:capability_review_not_independent_synthetic_approval',
 'unknown_action': '23514:capability_action_not_registered',
 'wrong_handler': '23514:capability_handler_not_allowlisted',
 'wrong_schema': '23514:capability_schema_not_selected'}),
    'dag': _eq({'dependency_app_insert': '42501:permission denied for schema pol',
 'dependency_edges': 'CreateSite->SwitchContext',
 'dependency_on_unregistered_id': '23514:capability_dependency_not_current',
 'dependency_row_update': '23514:capability_dependency identity is immutable',
 'dependency_superuser_insert': '42501:capability_dependency_requires_the_native_writer',
 'forged_cycle': {'CreateSite': 'REGISTRY_DRIFT', 'SwitchContext': 'REGISTRY_DRIFT'},
 'with_dependency': 'REGISTERED'}),
    'reconcile': _eq({'after_rollback': {'PauseSite': 'NONMONETARY', 'SwitchContext': 'NONMONETARY'},
 'facts': {'CreateSite': 'ROOT_ALLOW_FACT', 'SwitchContext': 'ROOT_ALLOW_FACT'},
 'forged_handler': {'fact': 'ACTION_NOT_REGISTERED', 'state': 'REGISTRY_DRIFT'},
 'forged_operational_marker_row': 'REGISTRY_DRIFT',
 'no_automatic_grant': 0,
 'states': {'AddMember': 'NONMONETARY',
            'CreateSite': 'NONMONETARY',
            'GrantAuthority': 'NONMONETARY',
            'NoSuchAction': 'UNKNOWN',
            'SuspendTenant': 'HELD',
            'SwitchContext': 'NONMONETARY'}}),
    'concurrency': _eq({'outcomes': ['23505:capability_already_registered', 'REGISTERED'], 'rows': 1}),
    'method_family': _eq({'approval_family_request_unchanged': "23514:RegisterRuleDefinition request requires the APPROVAL family, a definition hash and the requester's "
                                      'current authority',
 'definer_method_definition_without_approval': '23514:definition registration requires an approved, independently reviewed RegisterRuleDefinition '
                                               'request for exactly this definition',
 'definition_row': {'approval': True,
                    'artifact': True,
                    'family_key': 'method_version_ref',
                    'hash_ok': True,
                    'open_ended': True,
                    'schema_version': '0.4-semantic-audit-candidate',
                    'version_key': 'SwitchContext/1'},
 'definition_row_update': '23514:registered_definition identity is immutable',
 'no_grant_or_activation': {'active': 0, 'assignments': 0},
 'other_family_definition_unchanged': '55000:qualified native definition writer unavailable for this family',
 'register': {'audit': True, 'replayed': False, 'state': 'REGISTERED'},
 'register_approval_reused': '23505:approval_already_consumed',
 'register_backdated': '23514:method_definition_effective_window_invalid',
 'register_before_approval': '23514:review_request_unknown',
 'register_key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'register_not_requester': '42501:authority held',
 'register_overlap': '23514:method_version_overlaps_an_applicable_version',
 'register_window_invalid': '23514:method_definition_request_invalid',
 'request': {'audit': True, 'replayed': False, 'required_reviewers': 2},
 'request_hash_mismatch': '23514:method_definition_evidence_mismatch',
 'request_intent_expired': '23514:method_definition_evidence_mismatch',
 'request_intent_of_other_version': '23514:method_definition_evidence_mismatch',
 'request_invalid_version': '23514:method_definition_request_invalid',
 'request_key_reused_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'request_key_reused_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'request_no_authority': '42501:authority held',
 'request_parameters_invalid': '23514:method_definition_parameters_invalid',
 'request_replay': {'replayed': True, 'same': True},
 'request_row': {'action_key': 'RegisterRuleDefinition',
                 'family': 'method_version_ref',
                 'keys': ['action_key',
                          'definition_artifact_id',
                          'definition_hash',
                          'evidence_intent_id',
                          'family_key',
                          'schema_version',
                          'version_key'],
                 'state': 'SUBMITTED'},
 'request_state_after_review': 'APPROVED',
 'request_unknown_artifact': '23503:evidence_reference_not_in_tenant',
 'request_unknown_intent': '23503:evidence_reference_not_in_tenant',
 'request_unregistered_action': '55000:HELD: action GrantAuthority has no reconciled synthetic capability; a method version needs one',
 'request_version_already_registered': '23505:method_version_already_registered',
 'request_version_of_other_action': '23514:method_definition_request_invalid',
 'request_wrong_schema': '23514:method_definition_schema_not_selected',
 'requester_cannot_review': '42501:authority held',
 'route_quorum': 2,
 'superuser_method_definition': '42501:method_definition_requires_the_native_writer',
 'superuser_request_bad_payload': '23514:a method_version_ref RegisterRuleDefinition request requires exactly its typed payload, a live synthetic '
                                  "isolation context and the requester's current authority"}),
    'preview': _eq({'crafted_manifest_diff': {'capabilities': {'added': ['SwitchContext'], 'kept': [], 'removed': []},
                           'methods': {'added': ['SwitchContext:REQUIRED:ELIGIBLE'], 'changed': [], 'removed': []}},
 'cross_tenant_plan': '23503:activation_plan_not_found',
 'method_resolved_capability_still_held': {'reasons': ['capability_not_registered:SwitchContext'], 'result': 'REJECTED'},
 'no_effect': {'assignments': 0,
               'capabilities': 0,
               'definitions': 0,
               'entitlements': 0,
               'grants': 0,
               'method_members': 0,
               'pack_members': 0,
               'plan_states_changed': 1,
               'plans': 0},
 'non_member': '42501:authority held',
 'p1_activate': 'ACTIVE',
 'p1_diff': {'against_active_plan': False,
             'capabilities': {'added': [], 'kept': [], 'removed': []},
             'methods': {'added': [], 'changed': [], 'removed': []},
             'obligations': {'of_active_plan': [], 'outstanding': []},
             'packs': {'added': [], 'kept': [], 'removed': []},
             'roles': 'HELD: no role binding is part of an activation plan',
             'screens': 'HELD: no screen registry is bound to an activation plan'},
 'p2_compose': 'COMPATIBLE',
 'p2_diff': {'against_active_plan': True,
             'capabilities': {'added': [], 'kept': [], 'removed': []},
             'methods': {'added': [], 'changed': [], 'removed': []},
             'obligations': {'of_active_plan': [], 'outstanding': []},
             'packs': {'added': ['cm-pack/1'], 'kept': [], 'removed': []},
             'roles': 'HELD: no role binding is part of an activation plan',
             'screens': 'HELD: no screen registry is bound to an activation plan'},
 'p2_hash_stable': True,
 'redacted': {'capability_id': False, 'entitlement': False},
 'registration_alone_does_not_activate': {'reasons': ['capability_not_registered:SwitchContext', 'method_version_unresolved:SwitchContext'],
                                          'result': 'REJECTED'}}),
    'stale_release': _eq({'existing_state': 'NONMONETARY', 'register_with_old_pass': '55000:HELD: capability proof is not a PASS of the exact current release'}),
    'marker_death': _eq({'fact': 'ACTION_NOT_REGISTERED',
 'live_again': True,
 'live_marker': 'dead',
 'method_request': '55000:HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)',
 'register': '55000:HELD: RegisterCapability has no admitted producer outside a live synthetic isolation context (B-2)',
 'review': '42501:platform_authority_not_current',
 'states': {'CreateSite': 'REGISTRY_DRIFT', 'GrantAuthority': 'NONMONETARY', 'SwitchContext': 'REGISTRY_DRIFT'},
 'states_again': {'CreateSite': 'NONMONETARY', 'SwitchContext': 'NONMONETARY'}}),
    'security_definer_outside_api': _eq(3),
    'api_functions_owned_by_definer': _eq(8),  # 6 at 053; +2 at 065 (HW1): the typed overloads of request/register_method_definition
    'app_writer_executable': _eq('preview_activation,register_capability,register_method_definition,register_method_definition,request_method_definition,request_method_definition,review_capability_registration'),
    'forced_rls': _eq(4),
})

# Slice H (054) guards: the F4 resource admission registry and its call in every K-3 writer (K-4 step 4, K-5), the T/154 enrolled
# device producer (AP-02 EnrollDevice / C/196 RevokeDevice, MC04 RT-4) and the held Q-1/Q-2/Q-3/F5 branches (receipt key guards_postgres).
# Slice G (055) configuration engine (receipt key configuration_engine_postgres, tests/b02-configuration-engine-postgres.mjs): the exact test
# set and class of every test (P pass in G, H a HELD refusal that proves nothing was written, N not run until its named re-entry), every P and
# H test PASS, every N test NOT_RUN with its re-entry, and nothing failed (Owner decision 2026-12-08, owner_decision_g_partial_start_2026_12_08).
G055_TEST_CLASSES = {'A01': 'H',
 'A02': 'P',
 'A03': 'P',
 'A04': 'N',
 'A05': 'P',
 'A06': 'N',
 'A07': 'N',
 'A08': 'N',
 'A09': 'P',
 'A10': 'P',
 'A11': 'P',
 'A12': 'P',
 'A13': 'P',
 'A14': 'P',
 'A15': 'P',
 'A16': 'P',
 'A17': 'P',
 'B01': 'P',
 'B02': 'P',
 'B03': 'P',
 'B04': 'P',
 'B05': 'P',
 'B06': 'P',
 'C01': 'P',
 'C02': 'H',
 'C03': 'P',
 'C04': 'P',
 'D01': 'P',
 'D02': 'P',
 'D03': 'P',
 'D04': 'P',
 'D05': 'P',
 'D06': 'N',
 'D07': 'P',
 'E01': 'H',
 'E02': 'P',
 'E03': 'P',
 'E04': 'P',
 'F01': 'N',
 'F02': 'N',
 'F03': 'P',
 'F04': 'N',
 'F05': 'N',
 'F06': 'P',
 'F07': 'P',
 'F08': 'P',
 'F09': 'P',
 'F10': 'P',
 'F11': 'P',
 'G01': 'H',
 'G02': 'H',
 'G03': 'H',
 'G04': 'H',
 'G05': 'P',
 'G06': 'P',
 'G07': 'H',
 'G08': 'H',
 'G09': 'P',
 'G10': 'H',
 'G11': 'H',
 'H01': 'P',
 'H02': 'N',
 'H03': 'N',
 'H04': 'P',
 'H05': 'P',
 'H06': 'P',
 'H07': 'N',
 'H08': 'N',
 'H09': 'P',
 'H1-01': 'P',
 'H1-02': 'P',
 'K01': 'P',
 'K02': 'P',
 'O01': 'P',
 'R01': 'P',
 'R02': 'P',
 'R03': 'P'}


def _g055_tests(entry, gate):
    if not isinstance(entry, dict) or set(entry) != set(G055_TEST_CLASSES):
        raise ValueError(f'{gate}: test set differs; missing {sorted(set(G055_TEST_CLASSES) - set(entry or {}))} unexpected {sorted(set(entry or {}) - set(G055_TEST_CLASSES))}')
    for tid, cls in G055_TEST_CLASSES.items():
        t = entry[tid]
        if not isinstance(t, dict) or t.get('class') != cls:
            raise ValueError(f'{gate}.{tid}: class must be {cls}, got {t!r}')
        if cls == 'N':
            if t.get('status') != 'NOT_RUN' or not isinstance(t.get('not_run_reentry'), str) or not t['not_run_reentry'].strip():
                raise ValueError(f'{gate}.{tid}: a re-entry test must be NOT_RUN with its named re-entry')
        elif t.get('status') != 'PASS' or t.get('failed'):
            raise ValueError(f'{gate}.{tid}: must PASS, got {t.get("status")!r}')


# B03 held work HW6 (070, provisional; MC04 final ruling TR-04): C/78 and C/300 write the sim tables as c10_definer, so the census adds
# INSERT (ACL + c10_definer_insert policy) on the four tables and the typed-subject FK ops.artifact_typed_subject -> sim.simulation_run.
# sim_inventory (MC04 B02 exit ruling, Part A BEFORE c): the sim schema census (owner, ACL, RLS/force, policies, column ACLs, triggers,
# types, indexes, FKs, rows), direct SQL negatives for both app roles, and pg_dump restore equality.
register('configuration_engine_postgres', [], {
    'setup': _eq({'hierarchy': 10, 'marker': True, 'normal': 'NORMAL', 'unavailable': 'UNAVAILABLE'}),
    'counts': _eq({'total': 77, 'P': {'pass': 53, 'fail': 0}, 'H': {'pass': 11, 'fail': 0}, 'N': {'not_run': 13}}),
    'failed': _eq([]),
    'tests': _g055_tests,
    'sim_inventory': _eq({'schema_owner': 'postgres',
 'schema_acl': 'c10_definer:USAGE',
 'tables': ['assumption_set:postgres:rls=true:force=true',
            'impact_preview:postgres:rls=true:force=true',
            'scenario:postgres:rls=true:force=true',
            'simulation_run:postgres:rls=true:force=true'],
 'table_acl': ['assumption_set:c10_definer:INSERT',
               'assumption_set:c10_definer:SELECT',
               'impact_preview:c10_definer:INSERT',
               'impact_preview:c10_definer:SELECT',
               'scenario:c10_definer:INSERT',
               'scenario:c10_definer:SELECT',
               'simulation_run:c10_definer:INSERT',
               'simulation_run:c10_definer:SELECT'],
 'policies': ['assumption_set:c10_definer_insert:PERMISSIVE:{c10_definer}:INSERT',
              'assumption_set:c10_definer_select:PERMISSIVE:{c10_definer}:SELECT',
              'impact_preview:c10_definer_insert:PERMISSIVE:{c10_definer}:INSERT',
              'impact_preview:c10_definer_select:PERMISSIVE:{c10_definer}:SELECT',
              'scenario:c10_definer_insert:PERMISSIVE:{c10_definer}:INSERT',
              'scenario:c10_definer_select:PERMISSIVE:{c10_definer}:SELECT',
              'simulation_run:c10_definer_insert:PERMISSIVE:{c10_definer}:INSERT',
              'simulation_run:c10_definer_select:PERMISSIVE:{c10_definer}:SELECT'],
 'functions': 0,
 'sequences': 0,
 'app_privileges': 0,
 'app_schema_usage': 0,
 'app_column_privileges': 0,
 'column_acls': 0,
 'triggers': ['assumption_set:guard_configuration_producer',
              'assumption_set:preserve_configuration_history',
              'impact_preview:guard_configuration_producer',
              'impact_preview:preserve_configuration_history',
              'scenario:guard_configuration_producer',
              'scenario:preserve_configuration_history',
              'simulation_run:guard_configuration_producer',
              'simulation_run:preserve_configuration_history'],
 'types': 0,
 'indexes': ['assumption_set_formula',
             'assumption_set_pkey',
             'assumption_set_tenant_id_id_key',
             'assumption_set_tenant_id_scenario_id_revision_key',
             'impact_preview_evidence',
             'impact_preview_pkey',
             'impact_preview_run',
             'impact_preview_tenant_id_id_key',
             'impact_preview_tenant_id_scope_id_run_id_target_action_key__key',
             'scenario_owner',
             'scenario_pkey',
             'scenario_tenant_id_id_key',
             'scenario_tenant_id_scope_id_scenario_key_key',
             'simulation_run_assumption',
             'simulation_run_pkey',
             'simulation_run_tenant_id_id_key',
             'simulation_run_tenant_id_scenario_id_input_hash_key'],
 'fks': ['ops.artifact_typed_subject->sim.simulation_run:artifact_typed_subject_run:validated=true',
         'ops.configuration_source_member->sim.assumption_set:configuration_source_member_tenant_id_sim_assumption_set_i_fkey:validated=true',
         'pol.configuration_assignment_event->sim.impact_preview:configuration_assignment_event_tenant_id_preview_id_fkey:validated=true',
         'pol.tracking_version->sim.impact_preview:tracking_version_tenant_id_preview_id_fkey:validated=true',
         'sim.assumption_set->pol.registered_definition:assumption_set_tenant_id_formula_version_ref_fkey:validated=true',
         'sim.assumption_set->sas.tenant:assumption_set_tenant_id_fkey:validated=true',
         'sim.assumption_set->sim.scenario:assumption_set_tenant_id_scenario_id_fkey:validated=true',
         'sim.impact_preview->iam.scope_registry:impact_preview_tenant_id_scope_id_fkey:validated=true',
         'sim.impact_preview->ops.evidence_artifact:impact_preview_tenant_id_preview_evidence_id_fkey:validated=true',
         'sim.impact_preview->sas.tenant:impact_preview_tenant_id_fkey:validated=true',
         'sim.impact_preview->sim.simulation_run:impact_preview_tenant_id_run_id_fkey:validated=true',
         'sim.scenario->iam.principal:scenario_owner_principal_id_fkey:validated=true',
         'sim.scenario->iam.scope_registry:scenario_tenant_id_scope_id_fkey:validated=true',
         'sim.scenario->sas.tenant:scenario_tenant_id_fkey:validated=true',
         'sim.simulation_run->sas.tenant:simulation_run_tenant_id_fkey:validated=true',
         'sim.simulation_run->sim.assumption_set:simulation_run_tenant_id_assumption_set_id_fkey:validated=true',
         'sim.simulation_run->sim.scenario:simulation_run_tenant_id_scenario_id_fkey:validated=true'],
 'rows': 0,
 'direct_sql': {'c10_app_writer': 'permission denied for schema sim (5 statements)',
                'c10_app_reader': 'permission denied for schema sim (5 statements)'},
 'restore_equal': True}),
})


# Q-E2 (056, slice Q; Owner decision 2026-12-08 ka, MC04 rulings Q-E2 Part A and Part B 2026-12-08): receipt key effect_basis_postgres,
# tests/b02-effect-basis-postgres.mjs on 001-056. Every section pinned exactly from the measured receipt (identical across three runs):
# the public effect API and the shared consumer are HELD 55000, the private native engine and consumers carry no app EXECUTE, the
# subscription writer derives amount/currency/digest from the bound plan version, and the enforcement census holds only
# mandatory-approval rows from the native subscription writer (no below-threshold row, no fixture effect).
# MC04 B02 exit ruling 2026-12-08 (Part A BEFORE 056(b)/(c)): subscription adds reuse_* (distinct keys), native_* (both UNIQUE keys of
# pol.effect_enforcement, one-use at the native boundary), cap* (capped grant never ALLOWs) and policy_* (policy-version change);
# census native_rows 21. Pinned from the full strict receipt of this batch.
register('effect_basis_postgres', [], {
    'roles': _eq({'functions': {'_consume_effect_approval': 'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=false '
                                           'app_reader=false public=false',
               '_consume_native_effect_approval': 'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} '
                                                  'app_writer=false app_reader=false public=false',
               '_enforce_native_effect': 'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=false '
                                         'app_reader=false public=false',
               'enforce_effect': 'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=true '
                                 'app_reader=false public=false'},
 'native_arguments': 'p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_effect_digest text, '
                     'p_approval_request uuid',
 'native_mandatory_parameter': False,
 'direct_native_call': '42501:permission denied for function _enforce_native_effect',
 'direct_consume_call': '42501:permission denied for function _consume_effect_approval',
 'consume_native_arguments': 'p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_review uuid, p_policy uuid, p_digest text, '
                             'p_amount text, p_currency text',
 'direct_consume_native_call': '42501:permission denied for function _consume_native_effect_approval',
 'tps_app_execute': True,
 'security_definer_outside_api': 3}),
    'engine': _eq({'source_missing': 'C1E01:enforcement_held:SOURCE_MISSING',
 'no_approval': '55000:HELD: effect_basis_not_native',
 'input_invalid': 'C1E01:enforcement_held:INPUT_INVALID',
 'no_authority': '42501:authority held',
 'currency_mismatch': 'C1E01:enforcement_held:CURRENCY_MISMATCH',
 'understated_against_approval': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'unknown_approval': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'other_digest': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove '
                    'current authority',
 'integer_digits_19': 'C1E01:enforcement_held:INPUT_INVALID',
 'fraction_digits_7': 'C1E01:enforcement_held:INPUT_INVALID',
 'fraction_digits_8': 'C1E01:enforcement_held:INPUT_INVALID'}),
    'ruling': _eq({'understated_below_threshold': '55000:HELD: effect_basis_not_native',
 'understated_against_approval': '55000:HELD: effect_basis_not_native',
 'understated_through_native_writer_shape': '55000:HELD: effect_basis_not_native',
 'true_amount_with_approval': '55000:HELD: effect_basis_not_native',
 'wrong_currency': '55000:HELD: effect_basis_not_native',
 'missing_basis': '55000:HELD: effect_basis_not_native',
 'forged_digest': '55000:HELD: effect_basis_not_native',
 'forged_approval': '55000:HELD: effect_basis_not_native',
 'exactly_threshold_with_approval': '55000:HELD: effect_basis_not_native',
 'exactly_threshold_without_approval': '55000:HELD: effect_basis_not_native',
 'just_below_threshold': '55000:HELD: effect_basis_not_native',
 'same_key_first': '55000:HELD: effect_basis_not_native',
 'same_key_retry': '55000:HELD: effect_basis_not_native',
 'injected_rollback': '55000:HELD: effect_basis_not_native',
 'assert_enforced_unchanged': 'C1E01:enforcement_held:NOT_ENFORCED'}),
    'enforcement': _eq({'before_settings': '55000:HELD: effect_basis_not_native',
 'permitted_below_threshold': '55000:HELD: effect_basis_not_native',
 'replay_same_effect': '55000:HELD: effect_basis_not_native',
 'negatives': {'at_threshold_without_approval': '55000:HELD: effect_basis_not_native',
               'above_threshold_without_approval': '55000:HELD: effect_basis_not_native',
               'mandatory_below_threshold': '55000:HELD: effect_basis_not_native',
               'other_currency': '55000:HELD: effect_basis_not_native',
               'no_grant_for_action': '55000:HELD: effect_basis_not_native',
               'other_tenants_subject': '55000:HELD: effect_basis_not_native',
               'forged_token': 'enforcement_held:UNAUTHENTICATED',
               'bad_amount': '55000:HELD: effect_basis_not_native',
               'unregistered_action': '55000:HELD: effect_basis_not_native'},
 'boundary_below_threshold': '55000:HELD: effect_basis_not_native',
 'foreign_enforcement_id': '55000:HELD: effect_basis_not_native',
 'id_from_other_transaction': 'C1E01:enforcement_held:NOT_ENFORCED',
 'approval_state': 'APPROVED',
 'permitted_with_approval': '55000:HELD: effect_basis_not_native',
 'approval_negatives': {'other_amount': '55000:HELD: effect_basis_not_native',
                        'other_effect': '55000:HELD: effect_basis_not_native',
                        'approval_consumed': '55000:HELD: effect_basis_not_native',
                        'unknown_request': '55000:HELD: effect_basis_not_native',
                        'reviewer_is_actor': '55000:HELD: effect_basis_not_native'},
 'mandatory_with_approval': '55000:HELD: effect_basis_not_native',
 'revalidation_authority': '55000:HELD: effect_basis_not_native',
 'revalidation_settings': '55000:HELD: effect_basis_not_native',
 'barrier': {'inflight': '55000:HELD: effect_basis_not_native', 'revocation_waited': False, 'effect_committed': False},
 'after_revocation': '55000:HELD: effect_basis_not_native',
 'lifecycle': {'v1': '55000:HELD: effect_basis_not_native',
               'suspend_seq': 1,
               'suspended': '55000:HELD: effect_basis_not_native',
               'resume_seq': 2,
               'after_resume': '55000:HELD: effect_basis_not_native',
               'v2_threshold': '2000',
               'v2': '55000:HELD: effect_basis_not_native',
               'revoke_seq': 1,
               'revoked': '55000:HELD: effect_basis_not_native',
               'v3_effective': True,
               'v3': '55000:HELD: effect_basis_not_native',
               'v5_effective': True,
               'expired_effective': None,
               'expired': '55000:HELD: effect_basis_not_native'},
 'app_role_direct_table': '42501:permission denied for schema pol'}),
    'remediation': _eq({'read_committed_control': '55000:HELD: effect_basis_not_native',
 'repeatable_read_stale': '55000:HELD: effect_basis_not_native',
 'serializable_stale': '55000:HELD: effect_basis_not_native',
 'required_reviewers': 2,
 'request_state': 'APPROVED',
 'effect_approval_enforced': '55000:HELD: effect_basis_not_native',
 'effect_approval_enforced_mandatory': '55000:HELD: effect_basis_not_native'}),
    'subscription': _eq({'armed': True,
 'tenant_class': 'INDEPENDENT',
 'tenant_class_j': 'INDEPENDENT',
 'plan_prices': {'p100': '100.00000000|100|XTS',
                 'p1000': '1000.00000000|1000|XTS',
                 'p5000': '5000.00000000|5000|XTS',
                 'p12': '12.50000000|12.5|XTS',
                 'p6': '0.12345600|0.123456|XTS',
                 'p7': '0.12345670|0.1234567|XTS',
                 'p8': '0.12345678|0.12345678|XTS',
                 'pxtt': '100.00000000|100|XTT'},
 'approval_state': 'APPROVED',
 'free_no_valid_review': '42501:review_not_an_approval_of_this_effect',
 'free_amount_not_actual': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'free_wrong_currency': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'free_non_canonical_zero': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'free_policy_mismatch': '23514:review_policy_version_mismatch',
 'free_repeatable_read': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove '
                         'current authority',
 'free_serializable': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove '
                      'current authority',
 'free_injected_rollback': '22012:division by zero',
 'free_consumed_after_rollback': 0,
 'free_activate': {'state': 'ACTIVE',
                   'effects': 2,
                   'replayed': False,
                   'amount': '0',
                   'currency': 'XTS',
                   'outcome': 'PERMITTED_WITH_APPROVAL',
                   'mandatory': True,
                   'approval_matches': True},
 'free_replay': {'state': 'ACTIVE',
                 'effects': 2,
                 'replayed': True,
                 'amount': '0',
                 'currency': 'XTS',
                 'outcome': 'PERMITTED_WITH_APPROVAL',
                 'mandatory': True,
                 'approval_matches': True},
 'free_consumed_after_replay': 1,
 'free_key_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'free_stale_version': '40001:stale_expected_version',
 'free_eligible': True,
 'free_suspend': {'state': 'SUSPENDED',
                  'effects': 1,
                  'replayed': False,
                  'amount': '0',
                  'currency': 'XTS',
                  'outcome': 'PERMITTED_WITH_APPROVAL',
                  'mandatory': True,
                  'approval_matches': True},
 'free_eligible_suspended': False,
 'free_resume': {'state': 'ACTIVE',
                 'effects': 2,
                 'replayed': False,
                 'amount': '0',
                 'currency': 'XTS',
                 'outcome': 'PERMITTED_WITH_APPROVAL',
                 'mandatory': True,
                 'approval_matches': True},
 'free_cancel': {'state': 'CANCELLED',
                 'effects': 1,
                 'replayed': False,
                 'amount': '0',
                 'currency': 'XTS',
                 'outcome': 'PERMITTED_WITH_APPROVAL',
                 'mandatory': True,
                 'approval_matches': True},
 'free_eligible_cancelled': False,
 'race_same_new_subscription': {'first': 'ACTIVE', 'second': '40001:stale_expected_version', 'second_waited': True, 'consumed': 1},
 'race_cancel': {'state': 'CANCELLED',
                 'effects': 1,
                 'replayed': False,
                 'amount': '0',
                 'currency': 'XTS',
                 'outcome': 'PERMITTED_WITH_APPROVAL',
                 'mandatory': True,
                 'approval_matches': True},
 'race_two_new_subscriptions': {'first': 'ACTIVE',
                                'second': '23514:tenant_has_an_overlapping_subscription_term',
                                'second_waited': True,
                                'consumed': 1},
 'paid_understated': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'paid_understated_consumed': 0,
 'paid_true_price': {'state': 'PROPOSED',
                     'effects': 1,
                     'replayed': False,
                     'amount': '100',
                     'currency': 'XTS',
                     'outcome': 'PERMITTED_WITH_APPROVAL',
                     'mandatory': True,
                     'approval_matches': True},
 'paid_overstated': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'cross_tenant_subscription': '42501:subscription_not_in_tenant',
 'cross_tenant_subscription_consumed': 0,
 'paid_request_currency': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'paid_plan_currency': 'C1E01:enforcement_held:CURRENCY_MISMATCH',
 'paid_unknown_review': '42501:review_not_an_approval_of_this_effect',
 'paid_review_of_other_digest': '42501:review_not_an_approval_of_this_effect',
 'paid_other_tenants_review': '42501:review_not_an_approval_of_this_effect',
 'paid_other_tenants_scope': '42501:authority held',
 'paid_superuser_payload_rewrite': '23514:action request basis or version changed outside compare-and-set',
 'paid_changed_term_end': '42501:review_not_an_approval_of_this_effect',
 'paid_changed_plan': '42501:review_not_an_approval_of_this_effect',
 'paid_changed_version': '40001:stale_expected_version',
 'paid_unchanged': {'state': 'PROPOSED',
                    'effects': 1,
                    'replayed': False,
                    'amount': '100',
                    'currency': 'XTS',
                    'outcome': 'PERMITTED_WITH_APPROVAL',
                    'mandatory': True,
                    'approval_matches': True},
 'paid_threshold_understated': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'paid_at_threshold': {'state': 'PROPOSED',
                       'effects': 1,
                       'replayed': False,
                       'amount': '1000',
                       'currency': 'XTS',
                       'outcome': 'PERMITTED_WITH_APPROVAL',
                       'mandatory': True,
                       'approval_matches': True},
 'paid_above_threshold': {'state': 'PROPOSED',
                          'effects': 1,
                          'replayed': False,
                          'amount': '5000',
                          'currency': 'XTS',
                          'outcome': 'PERMITTED_WITH_APPROVAL',
                          'mandatory': True,
                          'approval_matches': True},
 'dec_trailing_zero_text_mismatch': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'dec_full_scale_request': '23514:review_request_invalid',
 'dec_canonical': {'state': 'PROPOSED',
                   'effects': 1,
                   'replayed': False,
                   'amount': '12.5',
                   'currency': 'XTS',
                   'outcome': 'PERMITTED_WITH_APPROVAL',
                   'mandatory': True,
                   'approval_matches': True},
 'dec_six': {'state': 'PROPOSED',
             'effects': 1,
             'replayed': False,
             'amount': '0.123456',
             'currency': 'XTS',
             'outcome': 'PERMITTED_WITH_APPROVAL',
             'mandatory': True,
             'approval_matches': True},
 'dec_seven': 'C1E01:enforcement_held:INPUT_INVALID',
 'dec_eight': 'C1E01:enforcement_held:INPUT_INVALID',
 'c1e02_authority': 'C1E02:enforcement_revalidation_failed:ACTOR_AUTHORITY',
 'c1e02_settings': 'C1E02:enforcement_revalidation_failed:SETTINGS_CHANGED',
 'c1e02_consumed': 0,
 'c1e02_then_commits': {'state': 'PROPOSED',
                        'effects': 1,
                        'replayed': False,
                        'amount': '100',
                        'currency': 'XTS',
                        'outcome': 'PERMITTED_WITH_APPROVAL',
                        'mandatory': True,
                        'approval_matches': True},
 'barrier': {'inflight': 'PROPOSED', 'revocation_waited': True},
 'revoked_executor': '42501:authority held',
 'settings_suspended': 'C1E01:enforcement_held:SOURCE_MISSING',
 'reuse_first': {'state': 'PROPOSED',
                 'effects': 1,
                 'replayed': False,
                 'amount': '100',
                 'currency': 'XTS',
                 'outcome': 'PERMITTED_WITH_APPROVAL',
                 'mandatory': True,
                 'approval_matches': True},
 'reuse_distinct_key': '40001:stale_expected_version',
 'reuse_distinct_key_next_version': '42501:review_not_an_approval_of_this_effect',
 'reuse_same_key_replay': {'state': 'PROPOSED',
                           'effects': 1,
                           'replayed': True,
                           'amount': '100',
                           'currency': 'XTS',
                           'outcome': 'PERMITTED_WITH_APPROVAL',
                           'mandatory': True,
                           'approval_matches': True},
 'reuse_facts': {'consumed': 1, 'transitions': 1, 'terms': 1},
 'reuse_refused_keys': 0,
 'reuse_concurrent': {'first': 'PROPOSED',
                      'second': '40001:stale_expected_version',
                      'second_waited': True,
                      'consumed': 1,
                      'transitions': 1,
                      'terms': 1},
 'reuse_rollback_race': {'first': '22012:division by zero', 'second': 'PROPOSED', 'second_waited': True},
 'reuse_after_rollback_third': '40001:stale_expected_version',
 'reuse_rollback_facts': {'consumed': 1, 'transitions': 1, 'terms': 1},
 'native_one_use_same_transaction': '23505:duplicate key value violates unique constraint '
                                    '"effect_enforcement_tenant_id_scope_id_action_key_effect_dig_key"',
 'native_one_use_single': 'ALLOWED (rolled back)',
 'native_unconsumed_after_probes': 0,
 'native_writer_commits': {'state': 'PROPOSED',
                           'effects': 1,
                           'replayed': False,
                           'amount': '100',
                           'currency': 'XTS',
                           'outcome': 'PERMITTED_WITH_APPROVAL',
                           'mandatory': True,
                           'approval_matches': True},
 'native_after_commit': '23505:duplicate key value violates unique constraint '
                        '"effect_enforcement_tenant_id_scope_id_action_key_effect_dig_key"',
 'native_consumed': 1,
 'native_approval_key_other_digest': '23505:duplicate key value violates unique constraint '
                                     '"effect_enforcement_tenant_id_approval_request_id_key"',
 'native_approval_consumed_after_probe': 1,
 'native_unique_constraints': ['effect_enforcement_tenant_id_approval_request_id_key UNIQUE (tenant_id, approval_request_id)',
                               'effect_enforcement_tenant_id_id_key UNIQUE (tenant_id, id)',
                               'effect_enforcement_tenant_id_scope_id_action_key_effect_dig_key UNIQUE (tenant_id, scope_id, action_key, '
                               'effect_digest)'],
 'cap': {'above': '42501:authority held',
         'above_consumed': 0,
         'above_fact': 'UNRESOLVED_CURRENCY',
         'exact': '42501:authority held',
         'exact_consumed': 0,
         'exact_fact': 'UNRESOLVED_CURRENCY',
         'over': '42501:authority held',
         'over_consumed': 0,
         'over_fact': 'UNRESOLVED_CURRENCY',
         'currency_mismatch': '42501:authority held',
         'currency_mismatch_consumed': 0,
         'currency_mismatch_fact': 'UNRESOLVED_CURRENCY'},
 'cap_free_zero': '42501:authority held',
 'policy_new_version_differs': True,
 'policy_prior_approval': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'policy_prior_approval_claims_new': '23514:review_policy_version_mismatch',
 'policy_prior_consumed': 0,
 'policy_commit_time': 'C1E02:enforcement_revalidation_failed:SETTINGS_CHANGED',
 'policy_commit_time_consumed': 0,
 'policy_current_approval_commits': {'state': 'PROPOSED',
                                     'effects': 1,
                                     'replayed': False,
                                     'amount': '100',
                                     'currency': 'XTS',
                                     'outcome': 'PERMITTED_WITH_APPROVAL',
                                     'mandatory': True,
                                     'approval_matches': True},
 'policy_v2_approval_after_v3': 'C1E01:enforcement_held:APPROVAL_INVALID',
 'policy_fresh_approval_commits': {'state': 'PROPOSED',
                                   'effects': 1,
                                   'replayed': False,
                                   'amount': '100',
                                   'currency': 'XTS',
                                   'outcome': 'PERMITTED_WITH_APPROVAL',
                                   'mandatory': True,
                                   'approval_matches': True},
 'policy_versions_distinct': 3,
 'below_threshold_rows': 0}),
    'profile': _eq({'acceptance': False,
 'lifted_holds': ['B-2 pol.capability CHECK', 'B-15 aud.evidence_receipt result CHECK'],
 'first_activation': {'compose': 'COMPATIBLE', 'state': 'ACTIVE', 'assignments': 2, 'superseded': False, 'replayed': False},
 'supersede': '55000:HELD: effect_basis_not_native',
 'supersede_retry': '55000:HELD: effect_basis_not_native',
 'plans_after': 'eb-l-1=ACTIVE,eb-l-2=PREVIEWED',
 'capability_pause': '55000:HELD: effect_basis_not_native',
 'capability_pause_retry': '55000:HELD: effect_basis_not_native',
 'assignment_state': 'ACTIVE'}),
    'census': _eq({'below_threshold_rows': 0, 'native_rows': 21, 'rows_not_from_native_writer': 0, 'rows_without_mandatory_approval': 0, 'fixture_effects': 0}),
    'written': _eq([]),
})


# C017 (057, slice S; MC04 B02 exit readback 2026-12-08 section 3.1, Drive doc 19K2OTmEPG9vFcQjQm1PlRxB5wOad0qdMW9KG_IId8QM; standing
# Decision ID C10-OWNER-STANDING-2026-12-08-70361b8e188f): receipt key site_writer_postgres, tests/b02-site-writer-postgres.mjs on 001-057.
# One private native writer api._create_native_site is the only body that inserts org.site or a SITE scope; CreateSite and
# ProvisionBusinessHierarchy both call it. Every section pinned exactly from the measured receipt; restore from tests/postgres.py.
register('site_writer_postgres', [], {
    'census': _eq({'org_site_writers': ['api._create_native_site'],
         'site_scope_writers': ['api._create_native_site'],
         'callers': ['api.create_site', 'api.provision_business_hierarchy'],
         'dynamic_sql_mentions': [],
         'helper': {'owner': 'c10_definer',
                    'definer': True,
                    'config': '{"search_path=pg_catalog, pg_temp"}',
                    'app_writer': False,
                    'app_reader': False,
                    'public': False},
         'create_site': {'owner': 'c10_definer',
                         'definer': True,
                         'config': '{"search_path=pg_catalog, pg_temp"}',
                         'app_writer': True,
                         'app_reader': False,
                         'public': False},
         'hierarchy': {'owner': 'c10_definer',
                       'definer': True,
                       'config': '{"search_path=pg_catalog, pg_temp"}',
                       'app_writer': True,
                       'app_reader': False,
                       'public': False},
         'table_privileges': None,
         'direct_helper_call': '42501:permission denied for function _create_native_site',
         'direct_site_insert': '42501:permission denied for schema org',
         'direct_scope_insert': '42501:permission denied for schema iam',
         'lock_order': {'helper': True, 'create_site': True, 'hierarchy': True}}),
    'direct': _eq({'created': {'replayed': False, 'pair': [{'scopes': 1, 'ok': True}]},
         'row': {'key': True,
                 'name': 'Synthetic Site',
                 'state': 'ACTIVE',
                 'version': '1',
                 'actor': True,
                 'decision_action': 'CreateSite',
                 'scope_id': True,
                 'business': True,
                 'open_ended': True,
                 'created_after_effective': True},
         'replay': {'replayed': True, 'same_site': True, 'same_scope': True},
         'changed_payload': '23505:idempotency_key_reused_with_different_payload',
         'other_actor': '23505:idempotency_key_reused_by_another_actor',
         'rows': {'sites': 1, 'scopes': 1},
         'nfc_name': True}),
    'composite': _eq({'created': {'replayed': False,
                     'businesses': 1,
                     'sites': 2,
                     'locations': 1,
                     'pairs': [{'scopes': 1, 'ok': True}, {'scopes': 1, 'ok': True}]},
         'site_rows': [{'key_ok': True, 'hash_ok': True, 'business': True, 'actor': True, 'decision_action': 'ProvisionBusinessHierarchy'},
                       {'key_ok': True, 'hash_ok': True, 'business': True, 'actor': True, 'decision_action': 'ProvisionBusinessHierarchy'}],
         'manifest': {'digest_ok': True, 'sites_match': True, 'scopes_match': True},
         'replay': {'replayed': True, 'same_receipt': True, 'same_sites': True},
         'rows_after_replay': 2}),
    'collision': _eq({'create_after_hierarchy': '23505:duplicate key value violates unique constraint "site_tenant_id_site_code_key"',
         'hierarchy_after_create': '23505:hierarchy_site_code_already_used',
         'concurrent': ['23505', 'OK'],
         'concurrent_rows': 1,
         'concurrent_pairs': [{'scopes': 1, 'ok': True}],
         'receipts_for_failed': 0}),
    'negatives': _eq({'other_tenant_business': '23503:site_business_not_active_in_tenant',
 'no_grant': '42501:authority held',
 'stale_effective': '23514:effective_time_not_live',
 'future_effective': '23514:effective_time_not_live',
 'paused_business': '23503:site_business_not_active_in_tenant',
 'archived_business': '23503:site_business_not_active_in_tenant',
 'unknown_business': '23503:site_business_not_active_in_tenant',
 'hierarchy_stale': '23514:effective_time_not_live',
 'hierarchy_no_grant': '42501:authority held',
 'other_tenant_scope': '42501:authority held',
 'unknown_scope': '42501:authority held',
 'scope_not_root': '42501:authority held',
 'hierarchy_other_tenant_scope': '42501:authority held',
 'hierarchy_unknown_scope': '42501:authority held',
 'hierarchy_scope_not_root': '42501:authority held',
 'null_business': '23503:site_business_not_active_in_tenant',
 'null_name': '23502:null value in column "name" of relation "site" violates not-null constraint',
 'null_kind': '23502:null value in column "site_kind" of relation "site" violates not-null constraint',
 'null_code': '23502:null value in column "site_code" of relation "site" violates not-null constraint',
 'null_key': '23502:null value in column "idempotency_key" of relation "site" violates not-null constraint',
 'written': 0}),
    'interval': _eq({'bounded': {'site_scope_ends_with_business': True, 'bounded': True}, 'after': 0}),
    'helper': _eq({'positive': {'refusal': 'OK', 'written': 1},
 'missing_context': {'refusal': '23514:site_writer_context_missing', 'written': 0},
 'not_nfc': {'refusal': '23514:site_name_not_normalized', 'written': 0},
 'forged_decision': {'refusal': '42501:site_writer_authority_not_current', 'written': 0},
 'other_tenant_decision': {'refusal': '42501:site_writer_authority_not_current', 'written': 0},
 'other_actor': {'refusal': '42501:site_writer_authority_not_current', 'written': 0},
 'other_action': {'refusal': '42501:site_writer_authority_not_current', 'written': 0},
 'refused_decision': {'refusal': '42501:site_writer_authority_not_current', 'written': 0},
 'stale_time': {'refusal': '23514:effective_time_not_live', 'written': 0},
 'other_tenant_business': {'refusal': '23503:site_business_not_active_in_tenant', 'written': 0},
 'decision_tenant_mismatch': {'refusal': '23503:site_business_not_active_in_tenant', 'written': 0},
 'earlier_transaction_decision': {'refusal': '42501:site_writer_authority_not_current', 'written': 0},
 'repeatable_read': {'refusal': 'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot '
                                'prove current authority',
                     'written': 0}}),
    'concurrency': _eq({'same_key': ['OK', 'REPLAYED'],
         'same_key_rows': 1,
         'archive_race': [True, True, True, True, True],
         'orphan_site_scopes': 0,
         'sites_without_scope': 0}),
    # hardening (MC04 readback coverage note): CreateSite replay racing CloseSite of the same site, both forced orders and five
    # concurrent rounds; the 057 per-site 5 s live recheck inside ProvisionBusinessHierarchy (non-native delay fixture, dropped)
    'replay_close': _eq({'close_first': {'close': 'CLOSED', 'replay_waited': True, 'replay_done_before_close_commit': False,
                                         'replay': {'replayed': True, 'same_site': True, 'same_scope': True},
                                         'after': {'sites': 1, 'scopes': 1, 'scope_ended': True, 'closes': 1}},
         'replay_first': {'replay': {'replayed': True, 'same_site': True, 'same_scope': True}, 'close_waited': True,
                          'close_done_before_replay_commit': False, 'close': 'CLOSED',
                          'after': {'sites': 1, 'scopes': 1, 'scope_ended': True, 'closes': 1}},
         'race': [True, True, True, True, True],
         'orphan_site_scopes': 0,
         'sites_without_scope': 0}),
    'hierarchy_recheck': _eq({'slow': {'barrier_reached': True, 'released_after_5s': True, 'refusal': '23514:effective_time_not_live', 'delta': {'business': 0, 'association': 0, 'locale': 0, 'site': 0, 'location': 0, 'scope': 0, 'occurrence': 0, 'audit': 0, 'hierarchy_receipt': 0, 'command_receipt': 0}, 'committed_for_key': 0, 'orphan_site_scopes': 0, 'sites_without_scope': 0}, 'reuse_failed_key': {'fresh_effective_from': True, 'replayed': False, 'sites': 2, 'locations': 1, 'pairs': [{'scopes': 1, 'ok': True}, {'scopes': 1, 'ok': True}], 'replay': {'replayed': True, 'same_receipt': True, 'same_sites': True}}, 'fast': {'barrier_reached': True, 'replayed': False, 'sites': 2, 'locations': 1, 'pairs': [{'scopes': 1, 'ok': True}, {'scopes': 1, 'ok': True}], 'manifest': {'digest_ok': True, 'sites_match': True, 'locations_match': True, 'first_site_locations': 1}, 'replay': {'replayed': True, 'same_receipt': True, 'same_digest': True, 'same_sites': True, 'same_locations': True}}, 'fixture_dropped': True}),
    'rollback': _eq({'hierarchy_fault_after_site': {'refusal': 'P0001:injected fault after site pair',
                                        'sites': 0,
                                        'scopes': 0,
                                        'businesses': 0,
                                        'receipts': 0,
                                        'audit_unchanged': True},
         'create_fault_on_scope': {'refusal': 'P0001:injected fault on the SITE scope', 'sites': 0},
         'after': 0,
         'sites_without_scope': 0}),
    'audit': _eq({'chain_A': {'ok': True, 'first_broken_seq': None}, 'hierarchy_one_per_receipt': 0, 'hierarchy_receipts': 3}),
    'replay_close_routed': _eq({'close_first': {'close': 'CLOSED', 'replay_waited': True, 'replay_done_before_close_commit': False, 'replay': {'replayed': True, 'same_site': True, 'same_scope': True, 'same_receipt': True, 'same_audit': True}, 'after': {'sites': 1, 'scopes': 1, 'original_scope': True, 'scope_ends_at_close': True, 'events': 1, 'closes': 1, 'close_receipts': 1, 'close_audit': 1, 'create_receipts': 1, 'current_state': 'CLOSED'}, 'delta': {'site': 0, 'scope': 0, 'lifecycle': 1, 'receipt': 1, 'occurrence': 1, 'audit': 1, 'support_revocation': 0}}, 'replay_first': {'replay': {'replayed': True, 'same_site': True, 'same_scope': True, 'same_receipt': True, 'same_audit': True}, 'close_waited': True, 'close_done_before_replay_commit': False, 'close': 'CLOSED', 'after': {'sites': 1, 'scopes': 1, 'original_scope': True, 'scope_ends_at_close': True, 'events': 1, 'closes': 1, 'close_receipts': 1, 'close_audit': 1, 'create_receipts': 1, 'current_state': 'CLOSED'}, 'delta': {'site': 0, 'scope': 0, 'lifecycle': 1, 'receipt': 1, 'occurrence': 1, 'audit': 1, 'support_revocation': 0}}, 'after_close': {'replay': {'replayed': True, 'same_site': True, 'same_scope': True, 'same_receipt': True, 'same_audit': True}, 'changed_payload': '23505:idempotency_key_reused_with_different_payload', 'close_again': '23514:site_state_does_not_allow_close', 'reopen': '23514:site_state_does_not_allow_resume', 'state': {'sites': 1, 'scopes': 1, 'original_scope': True, 'scope_ends_at_close': True, 'events': 1, 'closes': 1, 'close_receipts': 1, 'close_audit': 1, 'create_receipts': 1, 'current_state': 'CLOSED'}, 'delta': {'site': 0, 'scope': 0, 'lifecycle': 0, 'receipt': 0, 'occurrence': 0, 'audit': 0, 'support_revocation': 0}}, 'revoked_actor': {'before_revocation': {'replayed': True, 'same_site': True, 'same_scope': True, 'same_receipt': True, 'same_audit': True}, 'before_delta': {'site': 0, 'scope': 0, 'lifecycle': 0, 'receipt': 0, 'occurrence': 0, 'audit': 0, 'support_revocation': 0}, 'revoked': True, 'replay': '42501:authority held', 'delta': {'site': 0, 'scope': 0, 'lifecycle': 0, 'receipt': 0, 'occurrence': 0, 'audit': 0, 'support_revocation': 0}, 'restored': {'replayed': True, 'same_site': True, 'same_scope': True, 'same_receipt': True, 'same_audit': True}, 'restored_delta': {'site': 0, 'scope': 0, 'lifecycle': 0, 'receipt': 0, 'occurrence': 0, 'audit': 0, 'support_revocation': 0}, 'original_kept': 1}, 'orphan_site_scopes': 0, 'sites_without_scope': 0}),
    'restore': _eq({'restore_equal': True, 'writers': 'api._create_native_site', 'pairs_without_scope': 0}),
})

register('guards_postgres', [], {
    'roles': _eq({'api_definer_owned_pinned': 22,
 'app_table_privileges': 0,
 'app_writer_executable': 22,
 'custom_parameter_set': 0,
 'definer_internal': 'iam.device_replay_admissible(uuid,text,text,bigint,timestamp with time '
                     'zone),sas.resource_admission(text),sas.resource_admission(text,text,text,text,timestamp with time zone)',
 'definer_outside_api': 3,
 'definer_table_writes': 'iam.device_revision:INSERT,iam.enrolled_device:INSERT',
 'device_tables': 'iam.device_revision,iam.enrolled_device',
 'forced_rls': True,
 'functions': 22,
 'internal_app_or_public': 0,
 'public_execute': 0,
 'writer_calls_admission': '42501:permission denied for schema sas',
 'writer_reads_devices': '42501:permission denied for schema iam',
 'writer_reads_registry': '42501:permission denied for schema sas'}),
    'registry': _eq({'bad_class': '23514:new row for relation "action_work_class" violates check constraint "action_work_class_work_class_check"',
             'calls': {'apply_resource_policy': "'ConfigureResourcePolicy'",
                       'consent_platform_support': "'ConsentPlatformSupport'",
                       'enroll_device': "'EnrollDevice'",
                       'issue_platform_invoice': "'IssuePlatformInvoice'",
                       'platform_grant_support': "'GrantSupport'",
                       'platform_revoke_support': "'RevokeSupport'",
                       'platform_suspend_tenant': "'SuspendTenant'",
                       'provision_independent_tenant': "'ProvisionTenant'",
                       'publish_platform_plan': "'PublishPlatformPlan'",
                       'record_platform_settlement': "'RecordPlatformSettlement'",
                       'renew_platform_subscription': "'RenewPlatformSubscription'",
                       'request_resource_policy': "'ConfigureResourcePolicy'",
                       'resume_tenant': "'ResumeTenant'",
                       'review_platform_command': 'p_action',
                       'review_resource_policy': "'ConfigureResourcePolicy'",
                       'revoke_device': "'RevokeDevice'",
                       'set_resource_mode': "'SetResourceMode'",
                       'suspend_tenant': "'SuspendTenant'",
                       'transition_activation_lane': "'TransitionActivationLane'",
                       'transition_platform_subscription': "'TransitionPlatformSubscription'",
                       'withdraw_platform_support_consent': "'WithdrawPlatformSupportConsent'"},
             'delete': '23514:action_work_class identity is immutable',
             'every_writer_listed': True,
             'grantable': ['EnrollDevice:NONMONETARY:enroll_device:054:SUPPORTED:false', 'RevokeDevice:NONMONETARY:revoke_device:054:SUPPORTED:false'],
             'grantable_check': {'e': 'NONMONETARY', 'r': 'NONMONETARY'},
             'handlers_consistent': True,
             'missing_handlers': [],
             'rows': ['AdoptRequest:MANDATORY:_adopt_request:052',
                      'AssignRoleKey:MANDATORY:assign_role_key:051',
                      'CloseSite:MANDATORY:command_close_site:051',
                      'ConfigureLocation:MANDATORY:configure_location:050',
                      'ConfigureResourcePolicy:CONTROL:request_resource_policy+review_resource_policy+apply_resource_policy:054',
                      'ConsentPlatformSupport:MANDATORY:consent_platform_support:054',
                      'CreateSite:MANDATORY:command_create_site:051',
                      'DefineAttribute:MANDATORY:define_attribute:055',
                      'EnrollDevice:MANDATORY:enroll_device:054',
                      'GrantSupport:MANDATORY:platform_grant_support:054',
                      'IssuePlatformInvoice:MANDATORY:issue_platform_invoice:054',
                      'PauseSite:MANDATORY:command_pause_site:051',
                      'PreviewActivation:MANDATORY:preview_activation:053',
                      'ProvisionBusiness:MANDATORY:provision_business:050',
                      'ProvisionBusinessHierarchy:MANDATORY:provision_business_hierarchy:050',
                      'ProvisionLegalEntity:MANDATORY:provision_legal_entity:050',
                      'ProvisionTenant:MANDATORY:provision_independent_tenant+review_platform_command:054',
                      'PublishLocalePolicy:MANDATORY:publish_locale_policy:050',
                      'PublishPlatformPlan:MANDATORY:publish_platform_plan+review_platform_command:054',
                      'RecordPlatformSettlement:MANDATORY:record_platform_settlement:054',
                      'RegisterCapability:MANDATORY:register_capability:053',
                      'RegisterRoleKey:MANDATORY:register_role_key:051',
                      'RegisterRuleDefinition:MANDATORY:request_method_definition+register_method_definition:053',
                      'RenewPlatformSubscription:MANDATORY:renew_platform_subscription+review_platform_command:054',
                      'RequestAction:MANDATORY:request_action:052',
                      'ResolveEffectiveConfiguration:MANDATORY:resolve_effective_configuration:055',
                      'ResolveScope:MANDATORY:resolve_scope:051',
                      'ResumeSite:MANDATORY:command_resume_site:051',
                      'ResumeTenant:MANDATORY:resume_tenant:054',
                      'ReviewAction:MANDATORY:review_action:052',
                      'ReviewCapabilityRegistration:MANDATORY:review_capability_registration:053',
                      'RevokeDevice:CONTROL:revoke_device:054',
                      'RevokeSupport:CONTROL:platform_revoke_support:054',
                      'SetResourceMode:CONTROL:set_resource_mode:054',
                      'SuspendTenant:CONTROL:suspend_tenant+platform_suspend_tenant:054',
                      'SwitchContext:MANDATORY:switch_context:051',
                      'TransitionActivationLane:MANDATORY:transition_activation_lane+review_platform_command:054',
                      'TransitionBusinessLifecycle:MANDATORY:transition_business_lifecycle:050',
                      'TransitionPlatformSubscription:MANDATORY:transition_platform_subscription:054',
                      'TransitionRequest:MANDATORY:transition_request:052',
                      'WithdrawPlatformSupportConsent:CONTROL:withdraw_platform_support_consent:054'],
             'status_read_writes_nothing': True,
             'unregistered_admitting_writers': [],
             'update': '23514:action_work_class identity is immutable'}),
    'unarmed': _eq({'binding_fixture': '55000:HELD: platform resource records exist only under synthetic platform trust in an armed database (operational root trust '
                    'and provider measurement are held)',
 'control': 'ADMIT',
 'mandatory': 'ADMIT',
 'null_action': '55000:HELD: resource admission: this action has no registered work class',
 'unregistered': '55000:HELD: resource admission: this action has no registered work class'}),
    'admission': _eq({'binding': 'OK',
 'binding_stamped': {'clock': True, 'stamped': True},
 'binding_update': '23514:resource_project_binding identity is immutable',
 'bound_unavailable': '55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it',
 'critical': 'CRITICAL',
 'critical_mandatory': 'WARN',
 'critical_writer': {'outcome': 'OK', 'warning': 'WARNING:resource admission: PublishPlatformPlan proceeds under a resource warning'},
 'five_argument_reader': {'e': 'ADMIT', 'm': 'HELD', 'o': 'HELD'},
 'normal': 'NORMAL',
 'normal_mandatory': 'ADMIT',
 'receipt_unbound': 'UNAVAILABLE',
 'second_binding': '23505:duplicate key value violates unique constraint "resource_project_binding_isolation_marker_id_key"',
 'unavailable': 'UNAVAILABLE',
 'unavailable_control': 'ADMIT',
 'unavailable_mandatory': '55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it',
 'unbound_mandatory': 'ADMIT'}),
    'writers': _eq({'apply_resource_policy': {'authorized': '23514:review_request_unknown', 'unauthorized': '42501:authority held'},
 'consent_platform_support': {'authorized': '55000:HELD: resource admission: ConsentPlatformSupport is MANDATORY work and the resource mode of this '
                                            'deployment holds it',
                              'unauthorized': '42501:authority held'},
 'issue_platform_invoice': {'authorized': '55000:HELD: resource admission: IssuePlatformInvoice is MANDATORY work and the resource mode of this '
                                          'deployment holds it',
                            'unauthorized': '42501:platform_authority_not_current'},
 'no_review_recorded': 0,
 'nothing_written': 0,
 'platform_grant_support': {'authorized': '55000:HELD: resource admission: GrantSupport is MANDATORY work and the resource mode of this deployment '
                                          'holds it',
                            'unauthorized': '42501:authority held'},
 'platform_revoke_support': {'authorized': '23503:support_grant_not_in_tenant', 'unauthorized': '42501:authority held'},
 'platform_suspend_tenant': {'authorized': '23503:tenant_suspension_policy_not_in_force', 'unauthorized': '42501:platform_authority_not_current'},
 'provision_independent_tenant': {'authorized': '55000:HELD: resource admission: ProvisionTenant is MANDATORY work and the resource mode of this '
                                                'deployment holds it',
                                  'unauthorized': '42501:platform_authority_not_current'},
 'publish_platform_plan': {'authorized': '55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this '
                                         'deployment holds it',
                           'unauthorized': '42501:platform_authority_not_current'},
 'record_platform_settlement': {'authorized': '55000:HELD: resource admission: RecordPlatformSettlement is MANDATORY work and the resource mode of '
                                              'this deployment holds it',
                                'unauthorized': '42501:platform_authority_not_current'},
 'renew_platform_subscription': {'authorized': '55000:HELD: resource admission: RenewPlatformSubscription is MANDATORY work and the resource mode of '
                                               'this deployment holds it',
                                 'unauthorized': '42501:platform_authority_not_current'},
 'request_resource_policy': {'authorized': '23514:resource_policy_invalid', 'unauthorized': '42501:authority held'},
 'resume_tenant': {'authorized': '55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it',
                   'unauthorized': '42501:platform_authority_not_current'},
 'review_platform_command': {'authorized': '55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this '
                                           'deployment holds it',
                             'unauthorized': '42501:platform_authority_not_current'},
 'review_resource_policy': {'authorized': '23514:review_request_unknown', 'unauthorized': '42501:authority held'},
 'set_resource_mode': {'authorized': '23503:resource_budget_receipt_unknown', 'unauthorized': '42501:authority held'},
 'suspend_tenant': {'authorized': '23503:tenant_suspension_policy_not_in_force', 'unauthorized': '42501:authority held'},
 'transition_activation_lane': {'authorized': '55000:HELD: resource admission: TransitionActivationLane is MANDATORY work and the resource mode of '
                                              'this deployment holds it',
                                'unauthorized': '42501:platform_authority_not_current'},
 'transition_platform_subscription': {'authorized': '55000:HELD: resource admission: TransitionPlatformSubscription is MANDATORY work and the '
                                                    'resource mode of this deployment holds it',
                                      'unauthorized': '42501:authority held'},
 'withdraw_platform_support_consent': {'authorized': '23503:platform_support_consent_unknown', 'unauthorized': '42501:authority held'}}),
    'race': _eq({'apply_resource_policy': {'outcome': '23514:review_request_unknown', 'recommendation': 'UNAVAILABLE', 'waited': True},
 'consent_platform_support': {'outcome': '55000:HELD: resource admission: ConsentPlatformSupport is MANDATORY work and the resource mode of this '
                                         'deployment holds it',
                              'recommendation': 'UNAVAILABLE',
                              'waited': True},
 'issue_platform_invoice': {'outcome': '55000:HELD: resource admission: IssuePlatformInvoice is MANDATORY work and the resource mode of this '
                                       'deployment holds it',
                            'recommendation': 'UNAVAILABLE',
                            'waited': True},
 'platform_grant_support': {'outcome': '55000:HELD: resource admission: GrantSupport is MANDATORY work and the resource mode of this deployment '
                                       'holds it',
                            'recommendation': 'UNAVAILABLE',
                            'waited': True},
 'platform_revoke_support': {'outcome': '23503:support_grant_not_in_tenant', 'recommendation': 'UNAVAILABLE', 'waited': False},
 'platform_suspend_tenant': {'outcome': '23503:tenant_suspension_policy_not_in_force', 'recommendation': 'UNAVAILABLE', 'waited': False},
 'provision_independent_tenant': {'outcome': '55000:HELD: resource admission: ProvisionTenant is MANDATORY work and the resource mode of this '
                                             'deployment holds it',
                                  'recommendation': 'UNAVAILABLE',
                                  'waited': True},
 'publish_platform_plan': {'outcome': '55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this '
                                      'deployment holds it',
                           'recommendation': 'UNAVAILABLE',
                           'waited': True},
 'record_platform_settlement': {'outcome': '55000:HELD: resource admission: RecordPlatformSettlement is MANDATORY work and the resource mode of this '
                                           'deployment holds it',
                                'recommendation': 'UNAVAILABLE',
                                'waited': True},
 'renew_platform_subscription': {'outcome': '55000:HELD: resource admission: RenewPlatformSubscription is MANDATORY work and the resource mode of '
                                            'this deployment holds it',
                                 'recommendation': 'UNAVAILABLE',
                                 'waited': True},
 'request_resource_policy': {'outcome': '23514:resource_policy_invalid', 'recommendation': 'UNAVAILABLE', 'waited': True},
 'resume_tenant': {'outcome': '55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it',
                   'recommendation': 'UNAVAILABLE',
                   'waited': True},
 'review_platform_command': {'outcome': '55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this '
                                        'deployment holds it',
                             'recommendation': 'UNAVAILABLE',
                             'waited': True},
 'review_resource_policy': {'outcome': '23514:review_request_unknown', 'recommendation': 'UNAVAILABLE', 'waited': True},
 'set_resource_mode': {'outcome': '23503:resource_budget_receipt_unknown', 'recommendation': 'UNAVAILABLE', 'waited': False},
 'suspend_tenant': {'outcome': '23503:tenant_suspension_policy_not_in_force', 'recommendation': 'UNAVAILABLE', 'waited': False},
 'transition_activation_lane': {'outcome': '55000:HELD: resource admission: TransitionActivationLane is MANDATORY work and the resource mode of this '
                                           'deployment holds it',
                                'recommendation': 'UNAVAILABLE',
                                'waited': True},
 'transition_platform_subscription': {'outcome': '55000:HELD: resource admission: TransitionPlatformSubscription is MANDATORY work and the resource '
                                                 'mode of this deployment holds it',
                                      'recommendation': 'UNAVAILABLE',
                                      'waited': True},
 'withdraw_platform_support_consent': {'outcome': '23503:platform_support_consent_unknown', 'recommendation': 'UNAVAILABLE', 'waited': False}}),
    'h1': _eq({'enroll': '55000:HELD: provider-signed subject binding is not configured',
 'nothing_written': 0,
 'other_subject': '42501:subject is not verified in this transaction',
 'revalidate': '55000:HELD: provider-signed subject binding is not configured',
 'revoke': '55000:HELD: provider-signed subject binding is not configured',
 'unbound_enroll': '42501:subject is not verified in this transaction'}),
    'device': _eq({'audit_chain': {'length': 5, 'ok': True},
 'b03_replay_envelope': 0,
 'backdated': '23514:effective_time_not_live',
 'bad_device_key': '23514:device_request_invalid',
 'cross_tenant_fingerprint': '42501:device_not_current',
 'definer_cannot_retarget': '42501:permission denied for table enrolled_device',
 'delete_device': '23514:enrolled_device identity is immutable',
 'direct_device_insert': '55000:HELD: an enrolled device is produced and revoked only by api.enroll_device and api.revoke_device',
 'direct_revoke': '55000:HELD: an enrolled device is produced and revoked only by api.enroll_device and api.revoke_device',
 'duplicate_device_key': '23505:device_key_already_enrolled',
 'duplicate_fingerprint': '23505:device_fingerprint_already_enrolled',
 'empty_interval': '23514:device_request_invalid',
 'enroll': {'epoch': 0, 'replayed': False, 'seq': 1, 'state': 'ACTIVE'},
 'enroll_record': {'action_key': 'EnrollDevice',
                   'audit_action': 'EnrollDevice',
                   'contract_version': 'CR-B02-054/device/v1',
                   'device_version': 1,
                   'kind': 'ENROLL',
                   'queue_disposition': None,
                   'receipt_bound': True,
                   'receipt_state': 'RECORDED',
                   'remote_wipe': None,
                   'replay_epoch': 0,
                   'seq': 1,
                   'subject_table': 'iam.enrolled_device'},
 'enroll_row': {'member': True, 'own': True, 'revoked_at': None, 'root': True, 'state': 'ACTIVE', 'version': 1},
 'expired': {'predicate': False, 'revalidate': '42501:device_not_current'},
 'future_epoch': '23514:device_replay_epoch_unknown',
 'future_start': '23514:effective_time_not_live',
 'no_enroll_grant': '42501:authority held',
 'no_key': '23514:device_request_invalid',
 'no_offline_permission': {'grants_unchanged': True, 'member_still_denied': '42501:authority held'},
 'not_a_member': '42501:authority held',
 'nothing_written': 1,
 'online_refresh': {'epoch': 1, 'offline': 'NONE', 'refreshed': True},
 'original_receipt': {'replayed': True, 'same_audit': True, 'same_device': True, 'same_receipt': True},
 'other_principal': '42501:device_enrollment_principal_mismatch',
 'other_tenant_same_key': {'epoch': 0, 'replayed': False, 'seq': 1, 'state': 'ACTIVE'},
 'other_tenant_scope': '42501:authority held',
 'private_key_material': '23514:device_request_invalid',
 'receipts': ['EnrollDevice:RECORDED:4', 'RevokeDevice:RECORDED:1'],
 'recovery': {'epoch': 1, 'replayed': False, 'seq': 4, 'state': 'ACTIVE'},
 'reenroll_revoked_fingerprint': '23505:device_fingerprint_already_enrolled',
 'reenroll_revoked_key': '23505:device_key_already_enrolled',
 'replay_other_actor': '23505:idempotency_key_reused_by_another_actor',
 'replay_other_payload': '23505:idempotency_key_reused_with_different_payload',
 'replay_predicate': {'current_epoch': True, 'other_tenant': False, 'revoked_key': False, 'stale_epoch': False, 'wrong_fingerprint': False},
 'retarget': '55000:HELD: an enrolled device is produced and revoked only by api.enroll_device and api.revoke_device',
 'revalidate': {'epoch': 0, 'offline': 'NONE', 'receipt': True, 'refreshed': False},
 'revision_insert': '55000:HELD: a device revision is produced only by api.enroll_device and api.revoke_device',
 'revision_update': '23514:device_revision identity is immutable',
 'revisions': ['ENROLL:1:0', 'ENROLL:2:0', 'REVOKE:3:1', 'ENROLL:4:1'],
 'revoke': {'epoch': 1, 'queue': 'PRESERVED_FOR_REVIEW', 'remote_wipe': 'NOT_CLAIMED', 'replayed': False, 'state': 'REVOKED', 'subject': True},
 'revoke_again': '23514:device_already_revoked',
 'revoke_backdated': '23514:effective_time_not_live',
 'revoke_no_grant': '42501:authority held',
 'revoke_no_reason': '23514:device_revocation_reason_required',
 'revoke_other_tenant_actor': '23503:device_not_in_tenant',
 'revoke_replay': {'replayed': True, 'same_receipt': True},
 'revoke_unknown': '23503:device_not_in_tenant',
 'revoked_revalidate': '42501:device_not_current',
 'revoked_row': {'revoked': True, 'state': 'REVOKED', 'version': 2},
 'second_device': {'epoch': 0, 'replayed': False, 'seq': 2, 'state': 'ACTIVE'},
 'short_lived': {'epoch': 0, 'replayed': False, 'seq': 1, 'state': 'ACTIVE'},
 'unavailable': {'enroll': '55000:HELD: resource admission: EnrollDevice is MANDATORY work and the resource mode of this deployment holds it',
                 'enroll_unauthorized': '42501:authority held',
                 'revoke': {'epoch': 2, 'replayed': False, 'state': 'REVOKED'}},
 'unknown_device': '42501:device_not_current',
 'uppercase_fingerprint': '23514:device_request_invalid',
 'wrong_fingerprint': '42501:device_not_current',
 'wrong_principal': '42501:device_not_current',
 'wrong_tenant': '42501:device_not_current'}),
    'device_race': _eq({'enroll_admission': {'outcome': '55000:HELD: resource admission: EnrollDevice is MANDATORY work and the resource mode of this deployment holds it',
                      'recommendation': 'UNAVAILABLE',
                      'waited': True},
 'revoke_admission': {'outcome': '23503:device_not_in_tenant', 'recommendation': 'UNAVAILABLE', 'waited': False},
 'revoke_vs_revalidate': {'revalidation': '42501:device_not_current', 'revalidation_waited': True, 'revoke': 'REVOKED'},
 'same_key': {'outcomes': ['23505:device_key_already_enrolled', 'ACTIVE'], 'rows': 1}}),
    'held': _eq({'f5_lifecycle_basis': "CHECK ((basis = ANY (ARRAY['COMMERCIAL'::text, 'TENANT_ADMINISTRATOR'::text])))",
 'f5_owned_tenant_hold': True,
 'q1_tenant_admin_suspension_not_grantable': '23514:action_not_grantable: held',
 'q2_resume_review_independence_guard': True,
 'q3_set_resource_mode_has_no_review': 6})})



# B03 slices 058-064, the B03 exit suite and HW1 (065, E-2 family delta; pinned from the measured run at c4e6176) (MC04 combined ruling CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11 section 1; exit
# scoped proofs review round 1 M2): receipt key b03_slices_postgres of tests/postgres.py, fail-closed. Exact key set
# b03_<slice>_{postgres,not_run,cases} for the eight suites plus b03_exit_restore; every suite 'pass'; the case map of each suite pinned
# exactly from the measured run (case -> PASS / NOT_RUN: a dropped, unlisted, failed or downgraded case fails); the NOT_RUN cases are
# exactly the keys of b03_<slice>_not_run and each names a non-empty re-entry list; the b03_exit restore has the restricted_restore
# shape plus b03_row_counts (pinned table set, non-negative counts, receipts and occurrences present) and
# committed_receipts_slots_bindings_consumption '0/0/0/0', with 0 unvalidated foreign keys.
B03_SUITES = ('s1', 's1r', 's2', 's3a', 's3b', 's4', 's5', 'exit', 'hw1', 'hw2', 'hw3', 'hw4', 'hw5', 'hw6', 'tr001', 's4w', 'c21ne', 'c21ff', 'd37', 'c168', 'itemprofile')
B03_CASES = {"s1": {"S1-00": "PASS", "S1-01": "PASS", "S1-02": "PASS", "S1-03": "PASS", "S1-04": "PASS", "S1-05": "PASS", "S1-06": "PASS", "S1-07": "PASS", "S1-08": "PASS", "S1-09": "PASS", "S1-10": "PASS", "S1-11": "PASS", "S1-12": "PASS", "S1-13": "PASS", "S1-14": "PASS", "setup_mode": "PASS"}, "s1r": {"R-00": "PASS", "R-01": "PASS", "R-02": "PASS", "R-03": "PASS", "R-04": "PASS", "R-05": "PASS", "R-06": "PASS", "R-07": "PASS", "R-08": "PASS", "R-NOT-RUN": "NOT_RUN", "setup_mode": "PASS"}, "s2": {"P-01": "PASS", "P-02": "PASS", "P-03": "PASS", "P-04": "PASS", "P-05": "PASS", "P-06": "PASS", "P-07": "PASS", "P-08": "PASS", "P-09": "PASS", "P-10": "PASS", "P-11": "PASS", "P-12": "PASS"}, "s3a": {"U-01": "PASS", "U-02": "PASS", "U-03": "PASS", "U-04": "PASS", "U-05": "PASS", "U-06": "PASS", "U-07": "PASS", "U-08": "PASS"}, "s3b": {"I-01": "PASS", "I-02": "PASS", "I-03": "PASS", "I-04": "PASS", "I-05": "PASS", "I-06": "PASS", "I-07": "PASS", "I-08": "PASS", "I-09": "PASS", "I-10": "PASS", "I-11": "PASS", "I-12": "PASS", "I-13": "PASS", "I-14": "PASS", "I-15": "PASS"}, "s4": {"O-01": "PASS", "O-02": "PASS", "O-03": "PASS", "O-04": "PASS", "O-05": "PASS", "O-06": "PASS", "O-07": "PASS", "O-08": "PASS", "O-09": "PASS", "O-10": "PASS", "O-11": "PASS", "O-12": "PASS", "O-13": "PASS"}, "s5": {"O5-01": "PASS", "O5-02": "PASS", "O5-03": "PASS", "O5-04": "PASS", "O5-05": "PASS", "O5-06": "PASS", "O5-07": "PASS", "O5-08": "PASS", "O5-09": "PASS", "O5-10": "PASS", "O5-11": "PASS", "O5-12": "PASS", "O5-13": "PASS"}, "exit": {"X-01": "PASS", "X-01N": "NOT_RUN", "X-02": "PASS", "X-03": "PASS", "X-03N": "NOT_RUN", "X-04": "PASS", "X-05": "PASS"}, "hw1": {"HW1-00": "PASS", "HW1-01": "PASS", "HW1-02": "PASS", "HW1-03": "PASS", "HW1-03T": "PASS", "HW1-12": "PASS", "HW1-13": "PASS", "HW1-R00": "PASS", "HW1-R03": "PASS", "HW1-R04": "PASS", "HW1-R05": "PASS", "HW1-R06": "PASS", "HW1-R07": "PASS", "HW1-R07R": "PASS", "HW1-R08": "PASS", "HW1-R09": "PASS", "HW1-R10": "PASS", "HW1-R11": "PASS", "setup_mode": "PASS", "setup_route": "PASS"}, "hw2": {"HW2-01": "PASS", "HW2-02": "PASS", "HW2-03": "PASS", "HW2-04": "PASS", "HW2-05": "PASS", "HW2-06": "PASS", "HW2-07": "PASS", "setup_mode": "PASS"}, "hw3": {"HW3-01": "PASS", "HW3-02": "PASS", "HW3-03": "PASS", "HW3-04": "PASS", "HW3-05": "PASS", "HW3-R01": "PASS", "HW3-R02": "PASS", "HW3-R03": "PASS", "HW3-R04": "PASS", "HW3-R05": "PASS", "setup_mode": "PASS", "setup_route": "PASS"}, "hw4": {"HW4-01": "PASS", "HW4-02": "PASS", "HW4-03": "PASS", "HW4-04": "PASS", "HW4-00": "PASS", "setup_mode": "PASS", "setup_route": "PASS", "HW4-05": "PASS", "tr02_definition": "PASS", "HW4-06": "PASS", "HW4-07": "PASS"}, "hw5": {"HW5-01": "PASS", "setup_mode": "PASS", "setup_route": "PASS", "setup_sources": "PASS", "HW5-02": "PASS", "HW5-03": "PASS", "HW5-04": "PASS", "HW5-05": "PASS", "HW5-06": "PASS", "HW5-07": "PASS"}, "hw6": {"HW6-00": "PASS", "setup_mode": "PASS", "setup_route": "PASS", "setup_definition": "PASS", "HW6-01": "PASS", "HW6-02": "PASS", "HW6-03": "PASS", "HW6-04": "PASS", "HW6-05": "PASS", "HW6-06": "PASS"}}
# TR-001 pins the actual outcomes, including the scoped policy dependency.
B03_CASES['tr001'] = {
  "MC04-TR001-01": "PASS",
  "MC04-TR001-02": "PASS",
  "MC04-TR001-02-legacy": "PASS",
  "MC04-TR001-03": "PASS",
  "MC04-TR001-03-inheritance": "PASS",
  "MC04-TR001-04": "PASS",
  "MC04-TR001-04-parent": "PASS",
  "MC04-TR001-04-positive": "NOT_RUN",
  "MC04-TR001-05": "PASS",
  "MC04-TR001-05-absent": "PASS",
  "MC04-TR001-05-copy": "PASS",
  "MC04-TR001-06": "PASS",
  "setup_definition": "PASS",
  "setup_mode": "PASS",
  "setup_route": "PASS"
}
# MC06-INTAKE-0013-20261215 (migration 104, B03-S4-R1; SA-025): the S4 online wait replay suite. C/81 and C/83 calls observed blocked on
# the actual key / form locks are permitted while authority holds (-ALLOWED) and refused 42501 with no receipt replayed and no committed
# row delta once membership, grant (DENY), scope or single membership lapses at a cutoff (-REFUSED), at the tenant root and at an ENTITY leaf.
B03_CASES['s4w'] = {
  "S4W-DENY-ALLOWED": "PASS",
  "S4W-DENY-REFUSED": "PASS",
  "S4W-ENTITY-DENY-ALLOWED": "PASS",
  "S4W-ENTITY-DENY-REFUSED": "PASS",
  "S4W-ENTITY-MEMBERSHIP-ALLOWED": "PASS",
  "S4W-ENTITY-MEMBERSHIP-REFUSED": "PASS",
  "S4W-ENTITY-OVERLAP-ALLOWED": "PASS",
  "S4W-ENTITY-OVERLAP-REFUSED": "PASS",
  "S4W-ENTITY-SCOPE-ALLOWED": "PASS",
  "S4W-ENTITY-SCOPE-REFUSED": "PASS",
  "S4W-MEMBERSHIP-ALLOWED": "PASS",
  "S4W-MEMBERSHIP-REFUSED": "PASS",
  "S4W-OVERLAP-ALLOWED": "PASS",
  "S4W-OVERLAP-REFUSED": "PASS",
  "S4W-SCOPE-ALLOWED": "PASS",
  "S4W-SCOPE-REFUSED": "PASS"
}
# Control CORE10_Q_BATON_CONTROL_3 C3-08 (builder PR #97 folded in; migrations 105 RD-082 opening pair and 106 StageOpening r1): the C21
# no-effect suite (c21ne: content fingerprint, the StageOpening / ApproveOpening call sites, the mapping matrix, precision) and the C21
# acceptance suite (c21ff: C/301 OPENING_IMPORT, C/299 opening pair, StageOpening r1, C22 and the other pairs still held; FF-07..FF-18 the
# r1 acceptance extension, FF-19 / FF-20 the H-5.5 mapping cases, FF-21 / FF-22 the review round: concurrency and replay authority). NE-06-decision runs since Q6 is decided (106 ops.opening_cell_fact).
B03_CASES['c21ne'] = {
  "C21-NE-01": "PASS",
  "C21-NE-02": "PASS",
  "C21-NE-03": "PASS",
  "C21-NE-04": "PASS",
  "C21-NE-05": "PASS",
  "C21-NE-06": "PASS",
  "C21-NE-06-decision": "PASS",
  "C21-NE-07": "NOT_RUN"
}
B03_CASES['c21ff'] = {
  "C21-FF-01": "PASS",
  "C21-FF-02": "PASS",
  "C21-FF-03": "PASS",
  "C21-FF-04": "PASS",
  "C21-FF-05": "PASS",
  "C21-FF-06": "PASS",
  "C21-FF-07": "PASS",
  "C21-FF-08": "PASS",
  "C21-FF-09": "PASS",
  "C21-FF-10": "PASS",
  "C21-FF-11": "PASS",
  "C21-FF-12": "PASS",
  "C21-FF-13": "PASS",
  "C21-FF-14": "PASS",
  "C21-FF-15": "PASS",
  "C21-FF-16": "PASS",
  "C21-FF-17": "PASS",
  "C21-FF-18": "PASS",
  "C21-FF-19": "PASS",
  "C21-FF-20": "PASS",
  "C21-FF-21": "PASS",
  "C21-FF-22": "PASS",
  "setup_mode": "PASS"
}
# H-17 B02 / B03 catch-up Q-D-063-D37 (MC04 final 3 Q-D, D37 ACCEPT-MODIFIED; migration 111, card #115): authority before the sensitive-value
# hold (D37-01), no supersession of a committed capture by the publish grace (D37-02), ENUM allowed_values (D37-03), the duplicate lookup index
# (D37-04).
B03_CASES['d37'] = {
  "D37-01": "PASS",
  "D37-02": "PASS",
  "D37-03": "PASS",
  "D37-04": "PASS"
}
# H-17 B02 / B03 catch-up Q-D-060-C168 (MC04 final 3 Q-D, C/168 ACCEPT-MODIFIED; migration 112, card #117; control ruling K-130): structure and
# registry (C-01), unarmed (C-02), the adopted native review (C-03), refusals (C-04), negatives (C-05), the standard HELD -> SUPPORTED path (C-06).
B03_CASES['c168'] = {
  "C-01": "PASS",
  "C-02": "PASS",
  "C-03": "PASS",
  "C-04": "PASS",
  "C-05": "PASS",
  "C-06": "PASS"
}
# Center K-133 (Owner approval E-125, 2026-12-22; migration 115, K-3 slice B03-K133-ITEM-PROFILE; C-311 SetBusinessItemProfile, K-1 on hold at birth):
# the hold refusal (IP-15a) and the K-130 promotion path (IP-15b), one item stock here and equipment there (IP-02), the resolver never defaults
# (IP-03), the compatibility matrix (IP-04), class change on hold (IP-05), revision in force (IP-06), idempotency (IP-07), tenant isolation (IP-08),
# authorization incl. the sibling business (IP-09), no direct write (IP-10), effective_from (IP-11), units (IP-13), suspension (IP-14), marker (IP-16).
B03_CASES['itemprofile'] = {
  "IP-02": "PASS",
  "IP-03": "PASS",
  "IP-04": "PASS",
  "IP-05": "PASS",
  "IP-06": "PASS",
  "IP-07": "PASS",
  "IP-08": "PASS",
  "IP-09": "PASS",
  "IP-10": "PASS",
  "IP-11": "PASS",
  "IP-13": "PASS",
  "IP-14": "PASS",
  "IP-15a": "PASS",
  "IP-15b": "PASS",
  "IP-16": "PASS"
}
B03_ROW_COUNT_TABLES = ["mdm.party", "mdm.party_role", "mdm.party_contact", "mdm.item", "mdm.item_variant", "mdm.unit", "mdm.conversion", "mdm.barcode_alias", "mdm.attribute_version", "mdm.identity_crosswalk", "mdm.opening_batch", "ops.occurrence", "ops.command_receipt", "ops.dedup_case", "ops.paper_form_version", "ops.offline_envelope", "ops.offline_dependency", "rpt.source_snapshot", "rpt.projection_cursor"]


def _b03_slices(entry, gate):
    if not isinstance(entry, dict):
        raise ValueError(gate + ': section must be an object')
    expected = {'b03_%s_%s' % (k, part) for k in B03_SUITES for part in ('postgres', 'not_run', 'cases')} | {'b03_exit_restore'}
    if set(entry) != expected:
        raise ValueError(f'{gate}: key set differs; missing {sorted(expected - set(entry))} unexpected {sorted(set(entry) - expected)}')
    for k in B03_SUITES:
        if entry['b03_%s_postgres' % k] != PASS:
            raise ValueError(f'{gate}.b03_{k}_postgres is not pass: {entry["b03_%s_postgres" % k]!r}')
        cases, not_run = entry['b03_%s_cases' % k], entry['b03_%s_not_run' % k]
        if not isinstance(cases, dict) or any(v not in ('PASS', 'NOT_RUN') for v in cases.values()):
            raise ValueError(f'{gate}.b03_{k}_cases: every case must be PASS or NOT_RUN, got {cases!r}')
        if cases != B03_CASES[k]:
            raise ValueError(f'{gate}.b03_{k}_cases differs from the pinned case map: {sorted(set(cases.items()) ^ set(B03_CASES[k].items()))}')
        if not isinstance(not_run, dict) or set(not_run) != {c for c, v in cases.items() if v == 'NOT_RUN'}:
            raise ValueError(f'{gate}.b03_{k}_not_run must list exactly the NOT_RUN cases, got {sorted(not_run) if isinstance(not_run, dict) else not_run!r}')
        for c, r in not_run.items():
            if not (isinstance(r, list) and r and all(isinstance(x, str) and x.strip() for x in r)):
                raise ValueError(f'{gate}.b03_{k}_not_run.{c}: a NOT_RUN case needs a non-empty re-entry list')
    rs = entry['b03_exit_restore']
    extra = {'b03_row_counts', 'committed_receipts_slots_bindings_consumption'}
    if not isinstance(rs, dict) or not extra <= set(rs):
        raise ValueError(gate + '.b03_exit_restore: b03_row_counts and committed_receipts_slots_bindings_consumption required')
    _restricted_restore({k: v for k, v in rs.items() if k not in extra}, gate + '.b03_exit_restore')
    if rs['committed_receipts_slots_bindings_consumption'] != '0/0/0/0':
        raise ValueError(f'{gate}.b03_exit_restore: committed receipts / slots / bindings / consumption must be 0/0/0/0, got {rs["committed_receipts_slots_bindings_consumption"]!r}')
    counts = rs['b03_row_counts']
    if not isinstance(counts, dict) or list(counts) != list(B03_ROW_COUNT_TABLES) or \
            any(not isinstance(v, int) or isinstance(v, bool) or v < 0 for v in counts.values()):
        raise ValueError(f'{gate}.b03_exit_restore.b03_row_counts: pinned table set with non-negative integer counts required, got {counts!r}')
    if counts['ops.command_receipt'] < 1 or counts['ops.occurrence'] < 1:
        raise ValueError(gate + '.b03_exit_restore: the restored database must hold receipts and occurrences')


SPEC['b03_slices_postgres'] = {'pass': [], 'other': {}, 'whole': _b03_slices}


# B04 slices (Q06 of CORE10_LEAD_INTEGRATION_PLAN_2026-12-12; reviewed FIN lane delivery, canonical numbers 084/086/087 with the Lead K-3 union
# 085): receipt key b04_slices_postgres of tests/postgres.py, fail-closed, the same contract as b03_slices_postgres. Exact key set
# b04_<slice>_{postgres,not_run,cases} for the integrated B04 suites; every suite 'pass'; the case map of each suite pinned exactly from the
# measured run (a dropped, unlisted, failed or downgraded case fails); the NOT_RUN cases are exactly the keys of b04_<slice>_not_run and each
# names a non-empty re-entry list. A slice's suite and its case map are added in the change that adds its migration. Q07: S4-S12 (088-096),
# S1 adds MC04-CL-R03 and MC04-CL-R03-expiry (097/099 entity-scope authority and expiry), S11 adds the D33 cases (098) and FIN-M1B-TRE-01
# (100); every earlier case keeps its value.
B04_SUITES = tuple('s%d' % n for n in range(1, 13)) + ('s7md', 'ej', 'es', 'ec', 'ep', 'eo', 'em', 'er', 'ar', 'eh', 'vm', 'ef', 'eq', 'eg', 'ed', 'pim', 'pip', 'psp', 'pmc', 'pbc', 'pcs', 'pcp', 'pcc', 'ei', 'ek', 'ew', 'en', 'op', 'el', 'pex', 'poa', 'pdr', 'peb', 'ld', 'sw', 'pop', 'tnl', 'pcl', 'pea', 'pbr', 'pcd', 'an', 'ac', 'bc', 'cp', 'tf', 'cd', 'pra', 'rd', 'un', 'cr', 'psc', 'prp', 'sr', 'cn', 'cb')   # G-FIN-02 (103, B04-S7-MD1): the S7 successor suite, after S12; E1 (113, card #169, B04-E1-JOURNAL): the journal engine integrity suite; E2 (116, card #170, B04-E2-STOCK): the stock engine integrity suite; E1 follow-up (117, card #344, B04-E1-COMMIT-CHECK): the journal balance check at COMMIT as the definer; E2 second revision (118, K-147, K-143, B04-E2-R2): cost scope, request digest, review findings of #407; E3 (119, card #171, B04-E3-OPENING): C-22 ApproveOpening r1, the opening stock posting; K-143 (b) (122 provisional): EM, the journal row policy; E8 (123 provisional, card #176): ER, C-210 ReverseStockMovement r1; K-149 (1) (124 provisional): AR, account roles (C-312); K-158: a money action without an approval setting is decided by one independent reviewer; a setting wins as soon as it is adopted; K-159 (1), K-160: the stock valuation method through its native route; K-156: an approval request for money keeps the document that was asked; AuthorizePurchase C-024: one approved purchase order with its lines; RecordReceiptEvidence C-025: goods received against an order, stock and journal in one transaction; goods bought at the market without an order: the order and its receipt in one transaction, always with a second person, the slip and its total, one slip one purchase, and every refusal by name; the private plan of a supplier's bill: the wire contract and the match to order and receipts, quantities, units and prices, every refusal by name, nothing written; the private posting writer of a supplier's bill: the match, its lines, one journal and one payable, a bill that does not agree stored HELD, replay and concurrency; the private engine of a bank payment to a supplier: bills paid in full or in part, an advance, a corrected allocation, each rule held by the storage too; C-026 MatchSupplierInvoice and C-313 ResolveInvoiceMatch: a supplier's bill matched to its order and receipts and posted, a held bill resolved by another person, every refusal by name, replay and concurrency; C-314 RegisterBankAccount, C-261 RecordManualBankTender and C-202 AllocateOpenItem: a bank account by a second person, a bank payment of bills with its advice and approval, an advance used for a later bill, every refusal by name, replay and concurrency; the private cash shift engine: open, close, hold and release of a drawer, a handover, the posting of a counted difference, each rule held by the storage too; the private writer of a cash payment to a supplier out of a drawer: another approver, the drawer's money, the bills and the advance, each rule held by the storage too; C-201 ManageCashShift and C-052 RecordCashHandover with the count sheet, and the CASH_ON_HAND account role: authority at the site, the approved difference, every refusal by name, replay and concurrency; E5 (159, card #173): goods used and goods thrown away; E6 (160, card #174): a count and its difference; K-177 (1) (163): the first step of every paper is mandatory work; the default approval route for two changes without an amount, and a refusal without a reason (K-165, K-164 (8)); K-162 (1): the options of a business, one store and one command; lots, expiry dates and first expiry first out (E7, card #175, B04-E7-LOTS-FEFO); C-318 RecordOperatingExpense: a shop's running cost from a drawer, a bank account, owed, or paid by the owner, with its voucher and a second person, every refusal by name, replay and concurrency; C-261 on account to a named shop, its use by C-202, and who may approve a payment: neither who entered the bill nor who registered the bank's document; C-201: the difference of an opening count is posted after another person approved it, and a site is not closed while a drawer there is running; ReverseOperatingExpense: a wrongly recorded running cost of a shop taken back whole by a linked opposite, with a second person, every refusal by name, replay and concurrency; C-319 the expiry date of a lot corrected; waste and count of an item set aside (K-171); C-320 a purchase slip that made no purchase is withdrawn with a reason (K-172 (2)); four options of a business (a second person for a new bank account, two limits of a cash difference, expenses of a paused shop): each default is what the commands did before, each change is seen by a command that waited; the three designed tenant links of N-195: another tenant conversion or journal line, or one that does not exist, is refused by the key itself, and each key has a leading index; a shop closes only when no drawer runs and every cash difference there is posted; the wrong expense of a closed shop is taken back through the right at its legal entity; a running cost on the wrong expense account goes to the right one by one journal, for every source, with a second person; no money moves; taken back only from its first account; a closed shop through the right at its legal entity; an expense a bank account paid is taken back whole with the bank's own document of the return, one document for one return, with a second person; what a drawer of a closed shop paid comes back into a running drawer of another working shop of the same business and cash account; the receipt names both shops; the name of an account in three languages beside its code (K-189 (5)); a vote counts only while the person who gave it may still approve (K-185 (8)); nothing leaves the stock with a date before a settled count (K-183 (9)); a chart of accounts handed in as a paper, reviewed, registered and published (K-189 (2)); goods from one place of a business to another, a partial receipt and what did not arrive (W-03); a supplier's delivery that a settled count already saw, and goods dated before a count (K-194 (5)(6), K-204); what a payment paid of a supplier's bill is taken off that bill again and becomes the supplier's advance; no money moves, always a second person, whole and once; the first recipe of a workspace that never adopted an approval setting (K-209 (3)); a workspace makes its own units: a code once whatever the capitals, one of six kinds, its decimals; append-only (K-201); goods that were made before a settled count and written down after it, and a delivery that is taken back after one (K-204 (6)(7)); a supplier's bills are paid in cash out of a cashier's drawer, with a voucher of its own and always a second person; the cashier whose drawer paid approves neither the payment nor the later use of what was left over; a whole payment to a supplier is taken back by linked opposites, once and only when all of it is a free advance: because the money came back (into the same bank account on the bank's document, or into a running drawer of the shop) or because it was written wrong; always with a second person, and the right payment keeps its moment and its reference; C-205 (268, K-220, B04-ENG-SUPPLIER-RETURN): goods go back to a supplier with another person's approval, before and after the bill; C-298 (269, K-221, B04-ENG-SUPPLIER-CREDIT): a supplier's credit note for goods that went back takes the bill down, and what is more is owed by the supplier; ReverseSupplierCreditNote (270, K-223, B04-ENG-SUPPLIER-CREDIT-BACK): a supplier's credit note that was written wrong is taken back whole, and its number and its paper are free for the note that takes its place
B04_CASES = {"s1": {"F-01": "PASS", "F-02": "PASS", "F-03": "PASS", "F-04": "PASS", "F-05": "PASS", "F-06": "PASS", "F-07": "PASS", "F-08": "PASS", "F-09": "NOT_RUN", "F-10": "PASS", "F-11": "PASS", "F-12": "PASS", "F-13": "PASS", "F-14": "PASS", "MC04-CL-R03": "PASS", "MC04-CL-R03-expiry": "PASS"}, "s2": {"P-01": "PASS", "P-02": "PASS", "P-03": "PASS", "P-04": "PASS", "P-05": "PASS", "P-06": "NOT_RUN"}, "s3": {"O-01": "PASS", "O-02": "PASS", "O-03": "PASS", "O-04": "PASS", "O-05": "PASS", "O-06": "NOT_RUN"}, "s4": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s5": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s6": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s7": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s8": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s9": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s10": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s11": {"FIN-M1B-TRE-01": "PASS", "MC04-D33-01": "PASS", "MC04-D33-02": "PASS", "MC04-D33-03": "PASS", "MC04-D33-04": "PASS", "MC04-D33-05": "PASS", "T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN", "W-01": "PASS", "W-02": "PASS", "W-03": "PASS", "W-04": "PASS", "W-05": "PASS", "W-06": "PASS", "W-07": "PASS", "W-08": "PASS", "W-09": "PASS", "W-10": "PASS", "W-11": "PASS", "W-12": "PASS", "W-13": "PASS", "W-14": "PASS", "W-15": "PASS"}, "s12": {"T-01": "PASS", "T-02": "PASS", "T-03": "PASS", "T-04": "PASS", "T-05": "PASS", "T-06": "NOT_RUN"}, "s7md": {"MC04-FIN02-R01": "PASS", "MC04-S7MD-01": "PASS", "MC04-S7MD-02": "PASS", "MC04-S7MD-03": "PASS", "MC04-S7MD-04": "PASS", "MC04-S7MD-05": "PASS"}, "ej": {"EJ-01": "PASS", "EJ-02": "PASS", "EJ-03": "PASS", "EJ-04": "PASS", "EJ-05": "PASS", "EJ-06": "PASS", "EJ-07": "PASS", "EJ-08": "PASS", "EJ-09": "PASS", "EJ-10": "PASS", "EJ-11": "PASS", "EJ-12": "PASS", "EJ-13": "NOT_RUN"}, "es": {"ES-01": "PASS", "ES-02": "PASS", "ES-03": "PASS", "ES-04": "PASS", "ES-05": "PASS", "ES-06": "PASS", "ES-07": "PASS", "ES-08": "PASS", "ES-09": "PASS", "ES-10": "PASS", "ES-11": "PASS", "ES-12": "PASS", "ES-13": "PASS", "ES-14": "PASS", "ES-15": "PASS", "ES-16": "NOT_RUN"}, "ec": {"EC-01": "PASS", "EC-02": "PASS", "EC-03": "PASS", "EC-04": "PASS", "EC-05": "PASS", "EC-06": "PASS", "EC-07": "PASS", "EC-08": "PASS", "EC-09": "PASS"}, "ep": {"EP-01": "PASS", "EP-02": "PASS", "EP-03": "PASS", "EP-04": "PASS", "EP-05": "PASS", "EP-06": "PASS", "EP-07": "PASS", "EP-08": "PASS", "EP-09": "PASS", "EP-10": "PASS", "EP-11": "PASS", "EP-12": "PASS", "EP-13": "PASS", "EP-14": "PASS", "EP-15": "PASS"}, "eo": {"EO-01": "PASS", "EO-02": "PASS", "EO-03": "PASS", "EO-04": "PASS", "EO-05": "PASS", "EO-06": "PASS", "EO-07": "PASS", "EO-08": "PASS", "EO-09": "PASS", "EO-10": "PASS", "EO-11": "PASS", "EO-12": "PASS", "EO-13": "PASS", "EO-14": "PASS", "EO-15": "PASS", "EO-16": "NOT_RUN"}, "em": {"EM-01": "PASS", "EM-02": "PASS", "EM-03": "PASS", "EM-04": "PASS"}, "er": {"ER-01": "PASS", "ER-02": "PASS", "ER-03": "PASS", "ER-04": "PASS", "ER-05": "PASS", "ER-06": "PASS", "ER-07": "PASS", "ER-08": "PASS", "ER-09": "PASS", "ER-10": "PASS", "ER-11": "PASS", "ER-12": "PASS", "ER-13": "NOT_RUN", "ER-14": "PASS"}, "ar": {"AR-01": "PASS", "AR-02": "PASS", "AR-03": "PASS", "AR-04": "PASS", "AR-05": "PASS", "AR-06": "PASS", "AR-07": "PASS", "AR-08": "PASS", "AR-09": "PASS", "AR-10": "PASS", "AR-11": "PASS", "AR-12": "PASS", "AR-13": "PASS"}, "eh": {"EH-01": "PASS", "EH-02": "PASS", "EH-03": "PASS", "EH-04": "PASS", "EH-05": "PASS", "EH-06": "PASS", "EH-07": "PASS", "EH-08": "PASS", "EH-09": "PASS", "EH-10": "PASS", "EH-11": "PASS", "EH-12": "NOT_RUN"}, "vm": {"VM-01": "PASS", "VM-02": "PASS", "VM-03": "PASS", "VM-04": "PASS", "VM-05": "PASS", "VM-06": "PASS", "VM-07": "PASS", "VM-08": "PASS", "VM-09": "PASS", "VM-10": "NOT_RUN", "VM-11": "PASS"}, "ef": {"EF-01": "PASS", "EF-02": "PASS", "EF-03": "PASS", "EF-04": "PASS", "EF-05": "PASS", "EF-06": "PASS", "EF-07": "PASS", "EF-08": "PASS", "EF-09": "PASS", "EF-10": "NOT_RUN"}, "eq": {"EQ-01": "PASS", "EQ-02": "PASS", "EQ-03": "PASS", "EQ-04": "PASS", "EQ-05": "PASS", "EQ-06": "PASS", "EQ-07": "PASS", "EQ-08": "PASS", "EQ-09": "PASS", "EQ-10": "PASS", "EQ-11": "PASS", "EQ-12": "PASS", "EQ-13": "PASS", "EQ-14": "NOT_RUN"}, "eg": {"EG-01": "PASS", "EG-02": "PASS", "EG-03": "PASS", "EG-04": "PASS", "EG-05": "PASS", "EG-06": "PASS", "EG-07": "PASS", "EG-08": "PASS", "EG-09": "PASS", "EG-10": "PASS", "EG-11": "PASS", "EG-12": "PASS", "EG-13": "PASS", "EG-14": "PASS", "EG-15": "PASS", "EG-16": "PASS", "EG-17": "NOT_RUN"}, "ed": {"ED-01": "PASS", "ED-02": "PASS", "ED-03": "PASS", "ED-04": "PASS", "ED-05": "PASS", "ED-06": "PASS", "ED-07": "PASS", "ED-08": "PASS", "ED-09": "PASS", "ED-10": "PASS", "ED-11": "PASS", "ED-12": "PASS", "ED-13": "PASS", "ED-14": "NOT_RUN", "ED-15": "PASS"}, "pim": {"PIM-01": "PASS", "PIM-02": "PASS", "PIM-03": "PASS", "PIM-04": "PASS", "PIM-05": "PASS", "PIM-06": "PASS", "PIM-07": "PASS", "PIM-07b": "PASS", "PIM-07c": "PASS", "PIM-08": "PASS", "PIM-09": "PASS", "PIM-10": "PASS", "PIM-11": "PASS", "PIM-12": "PASS", "PIM-13": "PASS", "PIM-14": "PASS", "PIM-15": "NOT_RUN"}, "pip": {"PIP-01": "PASS", "PIP-02": "PASS", "PIP-03": "PASS", "PIP-04": "PASS", "PIP-05": "PASS", "PIP-06": "PASS", "PIP-07": "PASS", "PIP-07b": "PASS", "PIP-07c": "PASS", "PIP-08": "PASS", "PIP-09": "PASS", "PIP-10": "PASS", "PIP-11": "PASS", "PIP-11b": "PASS", "PIP-12": "PASS", "PIP-13": "PASS", "PIP-14": "PASS", "PIP-15": "PASS", "PIP-16": "PASS", "PIP-17": "NOT_RUN"}, "psp": {"PSP-01": "PASS", "PSP-02": "PASS", "PSP-03": "PASS", "PSP-03b": "PASS", "PSP-04": "PASS", "PSP-04b": "PASS", "PSP-05": "PASS", "PSP-05b": "PASS", "PSP-06": "PASS", "PSP-06b": "PASS", "PSP-07": "PASS", "PSP-07b": "PASS", "PSP-08": "PASS", "PSP-08b": "PASS", "PSP-09": "NOT_RUN", "PSP-10": "PASS", "PSP-11": "PASS", "PSP-12": "PASS"}, "pmc": {"PMC-01": "PASS", "PMC-02": "PASS", "PMC-03": "PASS", "PMC-04": "PASS", "PMC-05": "PASS", "PMC-06": "PASS", "PMC-07": "PASS", "PMC-08": "PASS", "PMC-09": "PASS", "PMC-10": "PASS", "PMC-11": "PASS", "PMC-12": "PASS", "PMC-13": "PASS", "PMC-14": "PASS", "PMC-15": "NOT_RUN", "PMC-16": "PASS", "PMC-17": "PASS"}, "pbc": {"PBC-01": "PASS", "PBC-02": "PASS", "PBC-03": "PASS", "PBC-04": "PASS", "PBC-05": "PASS", "PBC-06": "PASS", "PBC-07": "PASS", "PBC-08": "PASS", "PBC-09": "PASS", "PBC-10": "PASS", "PBC-11": "PASS", "PBC-12": "PASS", "PBC-13": "PASS", "PBC-14": "PASS", "PBC-15": "PASS", "PBC-16": "PASS", "PBC-17": "NOT_RUN"}, "pcs": {"PCS-01": "PASS", "PCS-02": "PASS", "PCS-03": "PASS", "PCS-04": "PASS", "PCS-05": "PASS", "PCS-06": "PASS", "PCS-07": "PASS", "PCS-08": "PASS", "PCS-09": "PASS", "PCS-10": "PASS", "PCS-11": "PASS", "PCS-12": "PASS", "PCS-13": "PASS", "PCS-14": "PASS", "PCS-15": "NOT_RUN"}, "pcp": {"PCP-01": "PASS", "PCP-02": "PASS", "PCP-03": "PASS", "PCP-04": "PASS", "PCP-05": "PASS", "PCP-06": "PASS", "PCP-07": "PASS", "PCP-08": "PASS", "PCP-09": "PASS", "PCP-10": "PASS", "PCP-11": "PASS", "PCP-12": "PASS", "PCP-13": "NOT_RUN"}, "pcc": {"PCC-01": "PASS", "PCC-02": "PASS", "PCC-03": "PASS", "PCC-04": "PASS", "PCC-05": "PASS", "PCC-06": "PASS", "PCC-07": "PASS", "PCC-08": "PASS", "PCC-09": "PASS", "PCC-10": "PASS", "PCC-11": "PASS", "PCC-12": "PASS", "PCC-13": "PASS", "PCC-14": "NOT_RUN", "PCC-15": "PASS"}, "ei": {"EI-01": "PASS", "EI-02": "PASS", "EI-03": "PASS", "EI-04": "PASS", "EI-05": "PASS", "EI-06": "PASS", "EI-07": "PASS", "EI-08": "PASS", "EI-09": "PASS", "EI-10": "PASS", "EI-11": "PASS", "EI-12": "PASS", "EI-13": "PASS", "EI-14": "PASS", "EI-15": "PASS", "EI-16": "PASS", "EI-17": "PASS", "EI-18": "NOT_RUN"}, "ek": {"EK-01": "PASS", "EK-02": "PASS", "EK-03": "PASS", "EK-04": "PASS", "EK-05": "PASS", "EK-06": "PASS", "EK-07": "PASS", "EK-08": "PASS", "EK-09": "PASS", "EK-10": "PASS", "EK-11": "PASS", "EK-12": "PASS", "EK-13": "PASS", "EK-14": "PASS", "EK-15": "NOT_RUN"}, "ew": {"EW-01": "PASS", "EW-02": "PASS", "EW-03": "PASS", "EW-04": "PASS", "EW-05": "PASS"}, "en": {"EN-01": "PASS", "EN-02": "PASS", "EN-03": "PASS", "EN-04": "PASS", "EN-05": "PASS", "EN-06": "PASS", "EN-07": "PASS", "EN-08": "PASS", "EN-09": "PASS"}, "op": {"OP-01": "PASS", "OP-02": "PASS", "OP-03": "PASS", "OP-04": "PASS", "OP-05": "PASS", "OP-06": "PASS", "OP-07": "PASS", "OP-08": "PASS", "OP-09": "PASS", "OP-10": "PASS", "OP-11": "PASS", "OP-12": "PASS"}, "el": {"EL-01": "PASS", "EL-02": "PASS", "EL-03": "PASS", "EL-04": "PASS", "EL-05": "PASS", "EL-06": "PASS", "EL-07": "PASS", "EL-08": "PASS", "EL-09": "PASS", "EL-10": "PASS", "EL-11": "PASS", "EL-12": "PASS", "EL-13": "PASS", "EL-14": "PASS", "EL-15": "PASS", "EL-16": "PASS", "EL-17": "PASS", "EL-18": "NOT_RUN"}, "pex": {"PEX-01": "PASS", "PEX-02": "PASS", "PEX-03": "PASS", "PEX-04": "PASS", "PEX-05": "PASS", "PEX-06": "PASS", "PEX-07": "PASS", "PEX-08": "PASS", "PEX-09": "PASS", "PEX-10": "PASS", "PEX-11": "PASS", "PEX-12": "PASS", "PEX-13": "PASS", "PEX-14": "PASS", "PEX-15": "PASS", "PEX-16": "PASS", "PEX-17": "NOT_RUN"}, "poa": {"POA-01": "PASS", "POA-02": "PASS", "POA-03": "PASS", "POA-04": "PASS", "POA-05": "PASS", "POA-06": "PASS", "POA-07": "PASS", "POA-08": "PASS", "POA-09": "PASS", "POA-10": "PASS", "POA-11": "PASS", "POA-12": "NOT_RUN"}, "pdr": {"PDR-01": "PASS", "PDR-02": "PASS", "PDR-03": "PASS", "PDR-04": "PASS", "PDR-05": "PASS", "PDR-06": "PASS", "PDR-07": "PASS", "PDR-08": "PASS", "PDR-09": "PASS", "PDR-10": "PASS", "PDR-11": "PASS", "PDR-12": "NOT_RUN"}, "peb": {"PEB-01": "PASS", "PEB-02": "PASS", "PEB-03": "PASS", "PEB-04": "PASS", "PEB-05": "PASS", "PEB-06": "PASS", "PEB-07": "PASS", "PEB-08": "PASS", "PEB-09": "PASS", "PEB-10": "PASS", "PEB-11": "PASS", "PEB-12": "PASS", "PEB-13": "PASS", "PEB-14": "PASS", "PEB-15": "NOT_RUN"}, "ld": {"LD-01": "PASS", "LD-02": "PASS", "LD-03": "PASS", "LD-04": "PASS", "LD-05": "PASS", "LD-06": "PASS", "LD-07": "PASS", "LD-08": "PASS", "LD-09": "PASS", "LD-10": "PASS", "LD-11": "PASS", "LD-12": "PASS", "LD-13": "NOT_RUN", "LD-14": "PASS"}, "sw": {"SW-01": "PASS", "SW-02": "PASS", "SW-03": "PASS", "SW-04": "PASS", "SW-05": "PASS", "SW-06": "PASS", "SW-07": "PASS", "SW-08": "PASS", "SW-09": "PASS", "SW-10": "NOT_RUN"}, "pop": {"POP-01": "PASS", "POP-02": "PASS", "POP-03": "PASS", "POP-04": "PASS", "POP-05": "PASS", "POP-06": "PASS", "POP-07": "PASS", "POP-08": "PASS", "POP-09": "PASS", "POP-10": "NOT_RUN"}, "tnl": {"TNL-01": "PASS", "TNL-02": "PASS"}, "pcl": {"PCL-01": "PASS", "PCL-02": "PASS", "PCL-03": "PASS", "PCL-04": "PASS", "PCL-05": "PASS", "PCL-06": "PASS", "PCL-07": "PASS", "PCL-08": "PASS", "PCL-09": "PASS", "PCL-10": "PASS", "PCL-11": "PASS", "PCL-12": "NOT_RUN"}, "pea": {"PEA-01": "PASS", "PEA-02": "PASS", "PEA-03": "PASS", "PEA-04": "PASS", "PEA-05": "PASS", "PEA-06": "PASS", "PEA-07": "PASS", "PEA-08": "PASS", "PEA-09": "PASS", "PEA-10": "PASS", "PEA-11": "PASS", "PEA-12": "PASS", "PEA-13": "PASS", "PEA-14": "NOT_RUN"}, "pbr": {"PBR-01": "PASS", "PBR-02": "PASS", "PBR-03": "PASS", "PBR-04": "PASS", "PBR-05": "PASS", "PBR-06": "PASS", "PBR-07": "PASS", "PBR-08": "PASS", "PBR-09": "PASS", "PBR-10": "PASS", "PBR-11": "NOT_RUN"}, "pcd": {"PCD-01": "PASS", "PCD-02": "PASS", "PCD-03": "PASS", "PCD-04": "PASS", "PCD-05": "PASS", "PCD-06": "PASS", "PCD-07": "PASS", "PCD-08": "PASS", "PCD-09": "PASS", "PCD-10": "PASS", "PCD-11": "NOT_RUN"}, "an": {"AN-01": "PASS", "AN-02": "PASS", "AN-03": "PASS", "AN-04": "PASS", "AN-05": "PASS", "AN-06": "PASS", "AN-07": "PASS", "AN-08": "PASS", "AN-09": "NOT_RUN"}, "ac": {"AC-01": "PASS", "AC-02": "PASS", "AC-03": "PASS", "AC-04": "PASS", "AC-05": "PASS", "AC-06": "PASS", "AC-07": "PASS"}, "bc": {"BC-01": "PASS", "BC-02": "PASS", "BC-03": "PASS", "BC-04": "PASS", "BC-05": "PASS", "BC-06": "PASS", "BC-07": "PASS", "BC-08": "PASS", "BC-09": "PASS", "BC-10": "NOT_RUN"}, "cp": {"CP-01": "PASS", "CP-02": "PASS", "CP-03": "PASS", "CP-04": "PASS", "CP-05": "PASS", "CP-06": "PASS", "CP-07": "PASS", "CP-08": "PASS", "CP-09": "NOT_RUN", "CP-10": "PASS", "CP-11": "PASS"}, "tf": {"TF-01": "PASS", "TF-02": "PASS", "TF-03": "PASS", "TF-04": "PASS", "TF-05": "PASS", "TF-06": "PASS", "TF-07": "PASS", "TF-08": "PASS", "TF-09": "PASS", "TF-10": "PASS", "TF-11": "PASS", "TF-12": "PASS", "TF-13": "PASS", "TF-14": "PASS", "TF-15": "NOT_RUN"}, "cd": {"CD-01": "PASS", "CD-02": "PASS", "CD-03": "PASS", "CD-04": "PASS", "CD-05": "PASS", "CD-06": "PASS", "CD-07": "PASS", "CD-08": "PASS", "CD-09": "PASS", "CD-10": "PASS", "CD-11": "PASS", "CD-12": "PASS", "CD-13": "NOT_RUN"}, "pra": {"PRA-01": "PASS", "PRA-02": "PASS", "PRA-03": "PASS", "PRA-04": "PASS", "PRA-05": "PASS", "PRA-06": "PASS", "PRA-07": "PASS", "PRA-08": "PASS", "PRA-09": "PASS", "PRA-10": "PASS", "PRA-11": "PASS", "PRA-12": "NOT_RUN"}, "rd": {"RD-01": "PASS", "RD-02": "PASS", "RD-03": "PASS", "RD-04": "PASS", "RD-05": "PASS", "RD-06": "PASS"}, "un": {"UN-01": "PASS", "UN-02": "PASS", "UN-03": "PASS", "UN-04": "PASS", "UN-05": "PASS", "UN-06": "PASS", "UN-07": "PASS", "UN-08": "PASS", "UN-09": "NOT_RUN"}, "cr": {"CR-01": "PASS", "CR-02": "PASS", "CR-03": "PASS", "CR-04": "PASS", "CR-05": "PASS", "CR-06": "PASS", "CR-07": "PASS", "CR-08": "PASS", "CR-09": "PASS", "CR-10": "PASS", "CR-11": "PASS", "CR-12": "PASS", "CR-13": "PASS", "CR-14": "NOT_RUN"}, "psc": {"PSC-01": "PASS", "PSC-02": "PASS", "PSC-03": "PASS", "PSC-04": "PASS", "PSC-05": "PASS", "PSC-06": "PASS", "PSC-07": "PASS", "PSC-08": "PASS", "PSC-09": "PASS", "PSC-10": "PASS", "PSC-11": "PASS", "PSC-12": "PASS", "PSC-13": "PASS", "PSC-14": "NOT_RUN"}, "prp": {"PRP-01": "PASS", "PRP-02": "PASS", "PRP-03": "PASS", "PRP-04": "PASS", "PRP-05": "PASS", "PRP-06": "PASS", "PRP-07": "PASS", "PRP-08": "PASS", "PRP-09": "PASS", "PRP-10": "PASS", "PRP-11": "PASS", "PRP-12": "PASS", "PRP-13": "PASS", "PRP-14": "PASS", "PRP-15": "NOT_RUN"}, "sr": {"SR-01": "PASS", "SR-02": "PASS", "SR-03": "PASS", "SR-04": "PASS", "SR-05": "PASS", "SR-06": "PASS", "SR-07": "PASS", "SR-08": "PASS", "SR-09": "PASS", "SR-10": "PASS", "SR-11": "PASS", "SR-12": "PASS", "SR-13": "NOT_RUN"}, "cn": {"CN-01": "PASS", "CN-02": "PASS", "CN-03": "PASS", "CN-04": "PASS", "CN-05": "PASS", "CN-06": "PASS", "CN-07": "PASS", "CN-08": "PASS", "CN-09": "PASS", "CN-10": "PASS", "CN-11": "PASS", "CN-12": "PASS", "CN-13": "NOT_RUN"}, "cb": {"CB-01": "PASS", "CB-02": "PASS", "CB-03": "PASS", "CB-04": "PASS", "CB-05": "PASS", "CB-06": "PASS", "CB-07": "PASS", "CB-08": "PASS", "CB-09": "PASS", "CB-10": "NOT_RUN"}}


def _b04_slices(entry, gate):
    if not isinstance(entry, dict):
        raise ValueError(gate + ': section must be an object')
    expected = {'b04_%s_%s' % (k, part) for k in B04_SUITES for part in ('postgres', 'not_run', 'cases')}
    if set(entry) != expected:
        raise ValueError(f'{gate}: key set differs; missing {sorted(expected - set(entry))} unexpected {sorted(set(entry) - expected)}')
    for k in B04_SUITES:
        if entry['b04_%s_postgres' % k] != PASS:
            raise ValueError(f'{gate}.b04_{k}_postgres is not pass: {entry["b04_%s_postgres" % k]!r}')
        cases, not_run = entry['b04_%s_cases' % k], entry['b04_%s_not_run' % k]
        if not isinstance(cases, dict) or any(v not in ('PASS', 'NOT_RUN') for v in cases.values()):
            raise ValueError(f'{gate}.b04_{k}_cases: every case must be PASS or NOT_RUN, got {cases!r}')
        if cases != B04_CASES[k]:
            raise ValueError(f'{gate}.b04_{k}_cases differs from the pinned case map: {sorted(set(cases.items()) ^ set(B04_CASES[k].items()))}')
        if not isinstance(not_run, dict) or set(not_run) != {c for c, v in cases.items() if v == 'NOT_RUN'}:
            raise ValueError(f'{gate}.b04_{k}_not_run must list exactly the NOT_RUN cases, got {sorted(not_run) if isinstance(not_run, dict) else not_run!r}')
        for c, r in not_run.items():
            if not (isinstance(r, list) and r and all(isinstance(x, str) and x.strip() for x in r)):
                raise ValueError(f'{gate}.b04_{k}_not_run.{c}: a NOT_RUN case needs a non-empty re-entry list')


SPEC['b04_slices_postgres'] = {'pass': [], 'other': {}, 'whole': _b04_slices}


# B05 cards (lane L2-sale, K-163): receipt key b05_slices_postgres of tests/postgres.py, fail-closed. Exact key set b05_<suite>_{postgres,cases};
# every suite 'pass', the case map of each suite pinned exactly from the measured run, and no case may be NOT_RUN: a B05 card that is BUILT
# (b05/design/contracts.json) proves every item of H-21.5 it owes. A suite is added in the change that adds its migration.
B05_CASES = {"sales_settings": {"SS-01": "PASS", "SS-02": "PASS", "SS-03": "PASS", "SS-04": "PASS", "SS-05": "PASS", "SS-06": "PASS", "SS-07": "PASS", "SS-08": "PASS", "SS-09": "PASS", "SS-10": "PASS", "SS-11": "PASS", "SS-12": "PASS"},
             "price_list": {"B5-5-INT-02": "PASS", "B5-5-INT-03": "PASS", "B5-5-INT-10": "PASS", "B5-5-INT-11": "PASS", "B5-5-INT-12": "PASS", "B5-5-INT-13": "PASS", "B5-5-INT-15": "PASS", "B5-5-INT-16": "PASS", "B5-5-INT-17": "PASS", "PL-01": "PASS", "PL-02": "PASS", "PL-03": "PASS", "PL-04": "PASS", "PL-05": "PASS", "PL-06": "PASS", "PL-07": "PASS", "PL-08": "PASS", "PL-09": "PASS", "PL-10": "PASS", "PL-11": "PASS", "PL-12": "PASS", "PL-13": "PASS", "PL-14": "PASS", "PL-15": "PASS"},
             "counter_sale": {"B5-3-INT-01": "PASS", "B5-3-INT-02": "PASS", "B5-3-INT-03": "PASS", "B5-3-INT-04": "PASS", "B5-3-INT-05": "PASS", "B5-3-INT-06": "PASS", "B5-3-INT-07": "PASS", "B5-3-INT-08": "PASS", "B5-3-INT-09": "PASS", "B5-3-INT-10": "PASS", "B5-3-INT-11": "PASS", "B5-3-INT-12": "PASS", "B5-3-INT-13": "PASS", "B5-3-INT-14": "PASS", "B5-3-INT-15": "PASS", "B5-3-INT-16": "PASS", "B5-3-INT-17": "PASS", "B5-3-INT-18": "PASS", "CS-01": "PASS", "CS-02": "PASS", "CS-03": "PASS", "CS-04": "PASS", "CS-05": "PASS", "CS-06": "PASS", "CS-07": "PASS", "CS-08": "PASS", "CS-09": "PASS", "CS-10": "PASS", "CS-11": "PASS", "CS-12": "PASS", "CS-13": "PASS", "CS-14": "PASS", "CS-15": "PASS", "CS-16": "PASS", "CS-17": "PASS", "CS-18": "PASS", "CS-19": "PASS", "CS-20": "PASS"},
             "cash_tender": {"CT-01": "PASS", "CT-02": "PASS", "CT-03": "PASS", "CT-04": "PASS", "CT-05": "PASS", "CT-06": "PASS", "CT-07": "PASS", "CT-08": "PASS", "CT-09": "PASS", "CT-10": "PASS", "CT-11": "PASS", "CT-12": "PASS", "CT-13": "PASS"},
             "sales_reads": {"SR-01": "PASS", "SR-02": "PASS", "SR-03": "PASS", "SR-04": "PASS", "SR-05": "PASS", "SR-06": "PASS", "SR-07": "PASS", "SR-08": "PASS", "SR-09": "PASS", "SR-10": "PASS", "SR-11": "PASS", "SR-12": "PASS", "SR-13": "PASS"},
             "sale_return": {"B5-7-INT-01": "PASS", "B5-7-INT-02": "PASS", "B5-7-INT-03": "PASS", "B5-7-INT-04": "PASS", "B5-7-INT-05": "PASS", "B5-7-INT-06": "PASS", "B5-7-INT-10": "PASS", "B5-7-INT-11": "PASS", "B5-7-INT-12": "PASS", "B5-7-INT-13": "PASS", "B5-7-INT-14": "PASS", "B5-7-INT-15": "PASS", "B5-7-INT-16": "PASS", "B5-7-INT-17": "PASS", "B5-7-INT-18": "PASS", "SR-01": "PASS", "SR-02": "PASS", "SR-03": "PASS", "SR-04": "PASS", "SR-05": "PASS", "SR-06": "PASS", "SR-07": "PASS", "SR-08": "PASS", "SR-09": "PASS", "SR-10": "PASS", "SR-11": "PASS", "SR-12": "PASS", "SR-13": "PASS", "SR-14": "PASS", "SR-15": "PASS"},
             "cash_refund": {"CR-01": "PASS", "CR-02": "PASS", "CR-03": "PASS", "CR-04": "PASS", "CR-05": "PASS", "CR-06": "PASS", "CR-07": "PASS", "CR-08": "PASS", "CR-09": "PASS", "CR-10": "PASS", "CR-11": "PASS", "CR-12": "PASS", "CR-13": "PASS"},
             "return_reads": {"RR-01": "PASS", "RR-02": "PASS", "RR-03": "PASS", "RR-04": "PASS", "RR-05": "PASS", "RR-06": "PASS", "RR-07": "PASS", "RR-08": "PASS", "RR-09": "PASS"},
             "below_cost": {"BC-01": "PASS", "BC-02": "PASS", "BC-03": "PASS", "BC-04": "PASS", "BC-05": "PASS", "BC-06": "PASS", "BC-07": "PASS", "BC-08": "PASS", "BC-09": "PASS", "BC-10": "PASS", "BC-11": "PASS"},
             "part_return": {"B5-8-INT-01": "PASS", "B5-8-INT-02": "PASS", "B5-8-INT-03": "PASS", "B5-8-INT-04": "PASS", "B5-8-INT-05": "PASS", "B5-8-INT-06": "PASS", "B5-8-INT-07": "PASS", "B5-8-INT-10": "PASS", "B5-8-INT-11": "PASS", "B5-8-INT-12": "PASS", "B5-8-INT-13": "PASS", "B5-8-INT-14": "PASS", "B5-8-INT-15": "PASS", "B5-8-INT-16": "PASS", "B5-8-INT-17": "PASS", "B5-8-INT-18": "PASS", "PB-01": "PASS", "PB-02": "PASS", "PB-03": "PASS", "PB-04": "PASS", "PB-05": "PASS", "PB-06": "PASS", "PB-07": "PASS", "PB-08": "PASS", "PB-09": "PASS", "PB-10": "PASS", "PB-11": "PASS", "PB-12": "PASS", "PB-13": "PASS", "PB-14": "PASS", "PB-15": "PASS", "PB-16": "PASS", "PB-17": "PASS", "PB-18": "PASS"},
             "part_return_reads": {"PR-01": "PASS", "PR-02": "PASS", "PR-03": "PASS", "PR-04": "PASS", "PR-05": "PASS", "PR-06": "PASS", "PR-07": "PASS", "PR-08": "PASS", "PR-09": "PASS"},
             "return_choices": {"RC-01": "PASS", "RC-02": "PASS", "RC-03": "PASS", "RC-04": "PASS", "RC-05": "PASS", "RC-06": "PASS", "RC-07": "PASS", "RC-08": "PASS", "RC-09": "PASS", "RC-10": "PASS", "RC-11": "PASS", "RC-12": "PASS", "RC-13": "PASS", "RC-14": "PASS", "RC-15": "PASS"},
             "customer_advance": {"CA-01": "PASS", "CA-02": "PASS", "CA-03": "PASS", "CA-04": "PASS", "CA-05": "PASS", "CA-06": "PASS", "CA-07": "PASS", "CA-08": "PASS", "CA-09": "PASS", "CA-10": "PASS", "CA-11": "PASS", "CA-12": "PASS", "CA-13": "PASS"},
             "customer_advance_reads": {"CR-01": "PASS", "CR-02": "PASS", "CR-03": "PASS", "CR-04": "PASS", "CR-05": "PASS", "CR-06": "PASS", "CR-07": "PASS", "CR-08": "PASS", "CR-09": "PASS", "CR-10": "PASS"},
             "recipe": {"B5-1-INT-02": "PASS", "B5-1-INT-03": "PASS", "B5-1-INT-07": "PASS", "B5-1-INT-10": "PASS", "B5-1-INT-11": "PASS", "B5-1-INT-12": "PASS", "B5-1-INT-13": "PASS", "B5-1-INT-15": "PASS", "B5-1-INT-16": "PASS", "B5-1-INT-17": "PASS", "B5-1-RB-01": "PASS", "B5-1-RB-02": "PASS", "B5-1-RB-03": "PASS", "B5-1-RB-04": "PASS", "B5-1-RB-05": "PASS", "B5-1-RB-06": "PASS", "B5-1-RB-07": "PASS", "B5-1-RB-08": "PASS", "B5-1-RB-09": "PASS", "B5-1-RB-10": "PASS", "B5-1-RB-10b": "PASS", "B5-1-RB-11": "PASS", "B5-1-RB-12": "PASS", "B5-1-RB-13": "PASS"},
             "transform": {"B5-2-INT-01": "PASS", "B5-2-INT-02": "PASS", "B5-2-INT-03": "PASS", "B5-2-INT-04": "PASS", "B5-2-INT-05": "PASS", "B5-2-INT-06": "PASS", "B5-2-INT-07": "PASS", "B5-2-INT-08": "PASS", "B5-2-INT-09": "PASS", "B5-2-INT-10": "PASS", "B5-2-INT-11": "PASS", "B5-2-INT-12": "PASS", "B5-2-INT-13": "PASS", "B5-2-INT-14": "PASS", "B5-2-INT-15": "PASS", "B5-2-INT-16": "PASS", "B5-2-INT-17": "PASS", "B5-2-INT-18": "PASS", "B5-2-TL-01": "PASS", "B5-2-TL-02": "PASS", "B5-2-TL-03": "PASS", "B5-2-TL-04": "PASS", "B5-2-TL-05": "PASS", "B5-2-TL-06": "PASS", "B5-2-TL-07": "PASS", "B5-2-TR-01": "PASS", "B5-2-TR-01b": "PASS", "B5-2-TR-02": "PASS", "B5-2-TR-03": "PASS", "B5-2-TR-04": "PASS", "B5-2-TR-05": "PASS", "B5-2-TR-06": "PASS", "B5-2-TR-07": "PASS", "B5-2-TR-08": "PASS", "B5-2-TR-09": "PASS", "B5-2-TR-10": "PASS", "B5-2-TR-11": "PASS", "B5-2-TR-12": "PASS", "B5-2-TR-13": "PASS", "B5-2-TR-14": "PASS", "B5-2-TR-15": "PASS"},
             "undo": {"B5-2-UD-01": "PASS", "B5-2-UD-02": "PASS", "B5-2-UD-03": "PASS", "B5-2-UD-04": "PASS", "B5-2-UD-05": "PASS", "B5-2-UD-06": "PASS", "B5-2-UD-07": "PASS", "B5-2-UD-08": "PASS", "B5-2-UD-09": "PASS", "B5-2-UD-10": "PASS", "B5-2-UD-11": "PASS", "B5-2-UD-12": "PASS", "B5-2-UD-13": "PASS"},
             "shop_day": {"SD-01": "PASS", "SD-02": "PASS", "SD-03": "PASS", "SD-04": "PASS", "SD-05": "PASS", "SD-06": "PASS", "SD-07": "PASS", "SD-08": "PASS", "SD-09": "PASS", "SD-10": "PASS", "SD-13": "PASS", "SD-11": "PASS", "SD-12": "PASS"}}


def _b05_slices(entry, gate):
    if not isinstance(entry, dict):
        raise ValueError(gate + ': section must be an object')
    expected = {'b05_%s_%s' % (k, part) for k in B05_CASES for part in ('postgres', 'cases')}
    if set(entry) != expected:
        raise ValueError(f'{gate}: key set differs; missing {sorted(expected - set(entry))} unexpected {sorted(set(entry) - expected)}')
    for k, pinned in B05_CASES.items():
        if entry[f'b05_{k}_postgres'] != PASS:
            raise ValueError(f'{gate}.b05_{k}_postgres is not pass: {entry[f"b05_{k}_postgres"]!r}')
        if entry[f'b05_{k}_cases'] != pinned or set(pinned.values()) != {'PASS'}:
            raise ValueError(f'{gate}.b05_{k}_cases differs from the pinned case map')


SPEC['b05_slices_postgres'] = {'pass': [], 'other': {}, 'whole': _b05_slices}


# H-2.1 hosted demo marker (migration 107; CORE10 control H-13.1..H-13.3 as cut by the Owner's H-13.5 (2026-12-18 19:22); design
# docs/H-2.1_DEMO_MARKER_DESIGN.md section 6): receipt key h21_demo_marker_postgres of tests/postgres.py, fail-closed. Exactly the keys
# h21_demo_marker_postgres ('pass'), h21_demo_marker_cases and h21_demo_marker_not_run; the case map is pinned exactly from the measured run
# (a dropped, unlisted, failed or downgraded case fails). Review cases on PR #105: T09b (L-1, identity readable by the owner only), T09c
# (round 2 S1, readable by c10_definer only), T24 (round 2 S2 / round 3 S2, call budget per evaluation on the armed hosted and the CI 039
# shapes, and the composed reference as the owner and as c10_definer), T25 (round 2 N1, binding_digest recomputed), T07b (round 2 N4 / N6,
# marker stamped by another provisioning role) and T26 (round 3 M1, temp-schema shadowing of the catalogs never fakes a live marker).
# T08 (revocation) and T18 (operational seal) are NOT_RUN because H-13.5 keeps
# those parts out of 107, and the NOT_RUN cases are exactly the keys of h21_demo_marker_not_run, each with a non-empty re-entry list. The
# design's T16, T17 and T21-T23 are release-check / renderer / tooling drills of their own units and are not part of this suite.
H21_CASES = {"H21-T01": "PASS", "H21-T02": "PASS", "H21-T03": "PASS", "H21-T04": "PASS", "H21-T05": "PASS", "H21-T06": "PASS", "H21-T07": "PASS", "H21-T07b": "PASS", "H21-T08": "NOT_RUN", "H21-T09": "PASS", "H21-T09b": "PASS", "H21-T09c": "PASS", "H21-T10": "PASS", "H21-T11": "PASS", "H21-T12": "PASS", "H21-T13": "PASS", "H21-T14": "PASS", "H21-T15": "PASS", "H21-T18": "NOT_RUN", "H21-T19": "PASS", "H21-T20": "PASS", "H21-T24": "PASS", "H21-T25": "PASS", "H21-T26": "PASS"}


def _h21_demo_marker(entry, gate):
    keys = {'h21_demo_marker_postgres', 'h21_demo_marker_cases', 'h21_demo_marker_not_run'}
    if not isinstance(entry, dict) or set(entry) != keys:
        raise ValueError(f'{gate}: expected exactly {sorted(keys)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
    if entry['h21_demo_marker_postgres'] != PASS:
        raise ValueError(f'{gate}.h21_demo_marker_postgres is not pass: {entry["h21_demo_marker_postgres"]!r}')
    cases, not_run = entry['h21_demo_marker_cases'], entry['h21_demo_marker_not_run']
    if cases != H21_CASES:
        diff = sorted(k for k in set(cases) | set(H21_CASES) if cases.get(k) != H21_CASES.get(k)) if isinstance(cases, dict) else cases
        raise ValueError(f'{gate}.h21_demo_marker_cases differs from the pinned case map: {diff!r}')
    if not isinstance(not_run, dict) or set(not_run) != {c for c, v in H21_CASES.items() if v == 'NOT_RUN'}:
        raise ValueError(f'{gate}.h21_demo_marker_not_run must list exactly the NOT_RUN cases, got {sorted(not_run) if isinstance(not_run, dict) else not_run!r}')
    for c, r in not_run.items():
        if not (isinstance(r, list) and r and all(isinstance(x, str) and x.strip() for x in r)):
            raise ValueError(f'{gate}.h21_demo_marker_not_run.{c}: a NOT_RUN case needs a non-empty re-entry list')


SPEC['h21_demo_marker_postgres'] = {'pass': [], 'other': {}, 'whole': _h21_demo_marker}


# H-13.5 preview setup actions (migration 108, issue #104; K-3 slice B04-H135-SETUP-ACTIONS): receipt key h135_setup_actions_postgres of
# tests/postgres.py, fail-closed. Exactly the keys h135_setup_actions_postgres ('pass') and h135_setup_actions_cases; the case map is pinned
# exactly from the measured run (a dropped, unlisted, failed or downgraded case fails). SA-01 proves the defect on 001..107 (no vacuous
# pass); SA-02..SA-06 prove 108 on the populated database (four registry rows and nothing else, the owner's facts allowed, a member
# without a grant not allowed, GrantAuthority grants all four, no automatic grant); SA-07 refuses a grantor without GrantAuthority and one
# holding only a delegated GrantAuthority; SA-08 records the disclosed delegation limit (DELEGATED_ALLOW_FACT on screen, the 050 command refused).
H135_CASES = {"SA-01": "PASS", "SA-02": "PASS", "SA-03": "PASS", "SA-04": "PASS", "SA-05": "PASS", "SA-06": "PASS", "SA-07": "PASS", "SA-08": "PASS"}


def _h135_setup_actions(entry, gate):
    keys = {'h135_setup_actions_postgres', 'h135_setup_actions_cases'}
    if not isinstance(entry, dict) or set(entry) != keys:
        raise ValueError(f'{gate}: expected exactly {sorted(keys)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
    if entry['h135_setup_actions_postgres'] != PASS:
        raise ValueError(f'{gate}.h135_setup_actions_postgres is not pass: {entry["h135_setup_actions_postgres"]!r}')
    cases = entry['h135_setup_actions_cases']
    if cases != H135_CASES:
        diff = sorted(k for k in set(cases) | set(H135_CASES) if cases.get(k) != H135_CASES.get(k)) if isinstance(cases, dict) else cases
        raise ValueError(f'{gate}.h135_setup_actions_cases differs from the pinned case map: {diff!r}')


SPEC['h135_setup_actions_postgres'] = {'pass': [], 'other': {}, 'whole': _h135_setup_actions}


# H-13.5 preview Owner bootstrap (CORE10 control H-13.5 as cut by the Owner 2026-12-18 19:22; Lead decisions G-15.1): receipt key
# preview_bootstrap_postgres of tests/postgres.py, fail-closed. Exactly the keys preview_bootstrap_postgres ('pass'), preview_bootstrap_cases
# and preview_bootstrap_not_run; the case map is pinned exactly from the measured run (a dropped, unlisted, failed or downgraded case fails).
# The suite's unstatused records (setup, arming) are not cases. Control H-16.1/H-16.3: no units and no c10_definer grant (P4b gone), the
# sole eligible sign-in (P0, P2/P2b, P3*), the Q9 refusals (Q1..Q6); control H-16.2: A2b refuses arming without a system identifier and A5 refuses a
# second arm while an epoch is unexpired. Case group A (coordinator part B: the arming unit arm-demo.sql, the
# batch 105-108 and the bootstrap on the armed database, on a hosted-shape throwaway cluster): every A case PASS (107 and 108 are in this
# tree; review MUST 1), so preview_bootstrap_not_run must be empty and a run that skips any of them fails.
PREVIEW_BOOTSTRAP_CASES = {"E0_without_key_pin_writers_held": "PASS", "E1_owner_signed_in_sees_workspace": "PASS", "E2_catalog_and_reads": "PASS",
                           "E3_setup_commands": "PASS", "E4_parties_items_units": "PASS", "E5_settings": "PASS", "E6_people_and_access": "PASS",
                           "E7_excluded_actions_stay_refused": "PASS", "P0_bootstrap_takes_no_input": "PASS", "P1_unarmed_refused": "PASS",
                           "P2_second_eligible_sign_in_refused": "PASS", "P2b_ban_ended_sign_in_counts_as_eligible": "PASS",
                           "P3_anonymous_sign_in_refused": "PASS", "P3b_reserved_domain_refused": "PASS", "P3c_deleted_sign_in_refused": "PASS",
                           "P3d_banned_sign_in_refused": "PASS", "P3e_no_email_sign_in_refused": "PASS",
                           "P3f_provider_column_missing_banned_until": "PASS", "P3f_provider_column_missing_deleted_at": "PASS",
                           "P3f_provider_column_missing_email": "PASS", "P3f_provider_column_missing_is_anonymous": "PASS",
                           "P3g_email_without_at_refused": "PASS", "P3h_reserved_domain_trailing_dot_refused": "PASS",
                           "P3i_reserved_domain_trailing_dots_refused": "PASS", "P4_owner_principal_not_active_refused": "PASS",
                           "P5_sole_eligible_bootstrap_as_hosted_shaped_owner": "PASS", "P6_second_run_writes_nothing": "PASS",
                           "P7_new_principal_path_and_drift": "PASS", "Q1_first_run_owner_holds_other_membership_refused": "PASS",
                           "Q2_first_run_owner_holds_any_grant_refused": "PASS", "Q2b_first_run_owner_holds_platform_grant_refused": "PASS",
                           "Q3_second_run_other_membership_refused": "PASS", "Q4_second_run_grant_outside_refused": "PASS",
                           "Q5_second_run_approval_grant_in_demo_refused": "PASS", "Q6_second_run_ended_membership_elsewhere_not_counted": "PASS",
                           "R1_readback_before_read_only": "PASS", "R2_readback_after": "PASS", "A0_arm_refused_without_107": "PASS", "A1_unrendered_arm_template_refused": "PASS",
                           "A2_batch_105_108_as_hosted_owner": "PASS", "A2b_arm_refused_without_system_identifier": "PASS", "A3_arm_as_hosted_owner": "PASS",
                           "A4_bootstrap_on_the_armed_database": "PASS", "A5_second_arm_refused_while_unexpired": "PASS"}


def _preview_bootstrap(entry, gate):
    keys = {'preview_bootstrap_postgres', 'preview_bootstrap_cases', 'preview_bootstrap_not_run'}
    if not isinstance(entry, dict) or set(entry) != keys:
        raise ValueError(f'{gate}: expected exactly {sorted(keys)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
    if entry['preview_bootstrap_postgres'] != PASS:
        raise ValueError(f'{gate}.preview_bootstrap_postgres is not pass: {entry["preview_bootstrap_postgres"]!r}')
    cases, not_run, pinned = entry['preview_bootstrap_cases'], entry['preview_bootstrap_not_run'], PREVIEW_BOOTSTRAP_CASES
    if cases != pinned:
        diff = sorted(k for k in set(cases) | set(pinned) if cases.get(k) != pinned.get(k)) if isinstance(cases, dict) else cases
        raise ValueError(f'{gate}.preview_bootstrap_cases differs from the pinned case map: {diff!r}')
    if not isinstance(not_run, dict) or set(not_run) != {c for c, v in pinned.items() if v == 'NOT_RUN'}:
        raise ValueError(f'{gate}.preview_bootstrap_not_run must list exactly the NOT_RUN cases, got {sorted(not_run) if isinstance(not_run, dict) else not_run!r}')
    for c, r in not_run.items():
        if not (isinstance(r, list) and r and all(isinstance(x, str) and x.strip() for x in r)):
            raise ValueError(f'{gate}.preview_bootstrap_not_run.{c}: a NOT_RUN case needs a non-empty re-entry list')


SPEC['preview_bootstrap_postgres'] = {'pass': [], 'other': {}, 'whole': _preview_bootstrap}


# C045 hard floor of independent review (issue #119; governance/B03.json predecessor_bridge C045, catch-up part "B02 hard floor"): receipt
# key c045_review_floor_census_postgres of tests/postgres.py, fail-closed. Exactly the keys c045_review_floor_census_postgres ('pass') and
# c045_review_floor_census_cases; the case map is pinned exactly from the measured run (a dropped, unlisted, failed or downgraded case
# fails). CF-01..CF-07 census the live catalog of the whole migration chain (review surface, writers and effect tables, floor roles, trigger
# floor, grants and views, dynamic SQL, scan integrity); CB-01..CB-07 prove the floor on synthetic data (self-review refused on the typed,
# monetary and trigger paths, database-derived quorum, adoption only after full approval, R-10 observer independence, DefineFiscalPeriod).
C045_CASES = {"CF-01": "PASS", "CF-02": "PASS", "CF-03": "PASS", "CF-04": "PASS", "CF-05": "PASS", "CF-06": "PASS", "CF-07": "PASS",
              "CB-01": "PASS", "CB-02": "PASS", "CB-03": "PASS", "CB-04": "PASS", "CB-05": "PASS", "CB-06": "PASS", "CB-07": "PASS"}

def _c045_review_floor_census(entry, gate):
    keys = {'c045_review_floor_census_postgres', 'c045_review_floor_census_cases'}
    if not isinstance(entry, dict) or set(entry) != keys:
        raise ValueError(f'{gate}: expected exactly {sorted(keys)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
    if entry['c045_review_floor_census_postgres'] != PASS:
        raise ValueError(f'{gate}.c045_review_floor_census_postgres is not pass: {entry["c045_review_floor_census_postgres"]!r}')
    cases = entry['c045_review_floor_census_cases']
    if cases != C045_CASES:
        diff = sorted(k for k in set(cases) | set(C045_CASES) if cases.get(k) != C045_CASES.get(k)) if isinstance(cases, dict) else cases
        raise ValueError(f'{gate}.c045_review_floor_census_cases differs from the pinned case map: {diff!r}')


SPEC['c045_review_floor_census_postgres'] = {'pass': [], 'other': {}, 'whole': _c045_review_floor_census}


# Card #111 temp-schema shadowing (migration 110; K-3 slice SEC-SEARCHPATH-PGTEMP): receipt key h111_search_path_postgres of tests/postgres.py,
# fail-closed. Exactly the keys h111_search_path_postgres ('pass') and h111_search_path_cases; the case map is pinned exactly (a dropped,
# unlisted, failed or downgraded case fails). H111-T01 proves the defect on 001..109 (no vacuous pass: a TEMP-only LOGIN role's temp views
# named pg_proc / pg_attribute are read by iam.grantable_action_check and aud.check_evidence_subject_kind); T02 applies 110 as
# tools/migrate.py does (exactly the seven functions change, pinned search_path=pg_catalog, pg_temp, bodies equal up to pg_catalog.); T03
# the attacker holds TEMP only; T04 / T05 the same shadows are ignored after 110; T06 no catalog relation unqualified in the seven bodies.
H111_CASES = {"H111-T01": "PASS", "H111-T02": "PASS", "H111-T03": "PASS", "H111-T04": "PASS", "H111-T05": "PASS", "H111-T06": "PASS"}


def _h111_search_path(entry, gate):
    keys = {'h111_search_path_postgres', 'h111_search_path_cases'}
    if not isinstance(entry, dict) or set(entry) != keys:
        raise ValueError(f'{gate}: expected exactly {sorted(keys)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
    if entry['h111_search_path_postgres'] != PASS:
        raise ValueError(f'{gate}.h111_search_path_postgres is not pass: {entry["h111_search_path_postgres"]!r}')
    cases = entry['h111_search_path_cases']
    if cases != H111_CASES:
        diff = sorted(k for k in set(cases) | set(H111_CASES) if cases.get(k) != H111_CASES.get(k)) if isinstance(cases, dict) else cases
        raise ValueError(f'{gate}.h111_search_path_cases differs from the pinned case map: {diff!r}')


SPEC['h111_search_path_postgres'] = {'pass': [], 'other': {}, 'whole': _h111_search_path}


# Center H-21.12 (Owner E-123; migration 114; K-3 slice H2112-OWNER-READS): receipt key h2112_owner_reads_postgres of tests/postgres.py,
# fail-closed. Exactly the keys h2112_owner_reads_postgres ('pass') and h2112_owner_reads_cases; the case map is pinned exactly (a dropped,
# unlisted, failed or downgraded case fails). T01 proves the refusal before 114 (the tenant's Owner without grants is refused by the 14
# reads); T02 applies 114 as tools/migrate.py does (exactly the 14 reads change and the helper is created, owners and ACLs kept, helper not
# executable by c10_app_writer); T03 the Owner reads all 14 at the root and staff and authority at a SITE and a BUSINESS; T04 staff stay on
# their own grants; T05 another tenant gets nothing; T06 reading never gives writing; T07 an ended Owner membership is not admitted; T08 the
# member-gated reads, ui_b04_effect_basis and ui_require_demo_environment are unchanged; T09 a SUSPENDED Owner membership and a bootstrap
# principal that is not ACTIVE are not admitted.
H2112_CASES = {f"H2112-T0{i}": "PASS" for i in range(1, 10)}


def _h2112_owner_reads(entry, gate):
    keys = {'h2112_owner_reads_postgres', 'h2112_owner_reads_cases'}
    if not isinstance(entry, dict) or set(entry) != keys:
        raise ValueError(f'{gate}: expected exactly {sorted(keys)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
    if entry['h2112_owner_reads_postgres'] != PASS:
        raise ValueError(f'{gate}.h2112_owner_reads_postgres is not pass: {entry["h2112_owner_reads_postgres"]!r}')
    cases = entry['h2112_owner_reads_cases']
    if cases != H2112_CASES:
        diff = sorted(k for k in set(cases) | set(H2112_CASES) if cases.get(k) != H2112_CASES.get(k)) if isinstance(cases, dict) else cases
        raise ValueError(f'{gate}.h2112_owner_reads_cases differs from the pinned case map: {diff!r}')


SPEC['h2112_owner_reads_postgres'] = {'pass': [], 'other': {}, 'whole': _h2112_owner_reads}


# Downstream admission preconditions (Owner instruction 2026-12-07; Lane C record C10-LC-MC04-CORRECTION-ADOPTION-20261207-01).
# Record and check only: governance/B02.json must keep every Lane C correction row and FE link in its package group, and the
# stored register snapshot must equal the pinned digest of the Lane C register as read from Drive. Empty list, lost ID or a
# group that no longer matches the register fails.
DAP_SOURCE_ROWS_SHA256 = 'a94ea39747532cdd9acf1118b370724bd3221750dfde92912551bb86989a463f'
DAP_SNAPSHOT_SHA256 = 'b0a1e3790543c26c224de7a0c40da75a8b95e07811bdb669cd3756189d24cb3e'
DAP_C_IDS = ['C%03d' % i for i in range(1, 50)]
DAP_FE_IDS = ['FE-%03d' % i for i in range(1, 146)]
DAP_C_GATES = {'A': 22, 'B': 9, 'C': 9, 'D': 9}
DAP_FE_GATES = {'A': 13, 'B': 89, 'C': 31, 'D': 12}
DAP_FE_DISPOSITIONS = {'CLOSED_OPTIONAL_LINK': 100, 'PULL_FORWARD': 20, 'REROUTE': 15, 'HELD': 10}
DAP_B04_PARTS = ['C003', 'C005', 'C027', 'C029', 'C035', 'C036', 'C045']
DAP_AP_B03 = ['AP-04', 'AP-05', 'AP-06', 'AP-07']
DAP_GROUP_GATE = {'before_b02_exit': ('A', 'B02 exit'), 'before_b03_admission': ('B', 'B03 admission'),
                  'before_b04_admission': ('C', 'B04 admission'), 'later': ('D', None)}
DAP_RULES = ['DAP-R1', 'DAP-R2']
DAP_RULES_SHA256 = 'c2fbf67c3819896d9d410bc24806e5e3842419e8edce4467bc9fa66a0740b2cc'
DAP_RECORD = 'C10-LC-MC04-CORRECTION-ADOPTION-20261207-01'
# 'later' rows: the package each is needed before, read from the register re-entry text (Owner instruction 2026-12-07)
DAP_LATER_BEFORE = {'C010': 'B11', 'C013': 'B11', 'C015': 'B12', 'C030': 'B09+B12', 'C040': 'B05', 'C041': 'B05',
                    'C042': 'B05', 'C047': 'B07+B08', 'C048': 'B07'}
DAP_LATER_PARTS = {'C049': ('print part', 'each owning package print (B05/B06/B07)')}


def _dap_fail(msg):
    raise ValueError('downstream_admission_preconditions: ' + msg)


def _dap_items(items, where):
    if not isinstance(items, list) or not items:
        _dap_fail(where + ' is empty')
    ids = [i.get('id') if isinstance(i, dict) else None for i in items]
    if len(set(ids)) != len(ids) or None in ids:
        _dap_fail(where + ' has a missing or duplicate id')
    for i in items:
        if not isinstance(i.get('needed_before'), str) or not i['needed_before'].strip():
            _dap_fail(where + ' ' + str(i.get('id')) + ' has no needed_before')
    return ids


def check_downstream_preconditions(gov):
    import hashlib, re
    d = gov.get('downstream_admission_preconditions') if isinstance(gov, dict) else None
    if not isinstance(d, dict) or not d:
        _dap_fail('section missing or empty')
    if d.get('record') != DAP_RECORD:
        _dap_fail('record must be ' + DAP_RECORD)
    if not isinstance(d.get('source'), dict):
        _dap_fail('source missing')
    snap = d.get('register_snapshot')
    if not isinstance(snap, dict):
        _dap_fail('register_snapshot missing')
    digest = hashlib.sha256(json.dumps(snap, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()).hexdigest()
    if digest != DAP_SNAPSHOT_SHA256 or d.get('source', {}).get('snapshot_sha256') != DAP_SNAPSHOT_SHA256:
        _dap_fail('register_snapshot does not match the pinned Lane C register digest')
    if d['source'].get('normalized_rows_sha256') != DAP_SOURCE_ROWS_SHA256:
        _dap_fail('source digest differs from the pinned Lane C register rows')
    C, F = snap.get('C', {}), snap.get('FE', {})
    if sorted(C) != DAP_C_IDS or sorted(F) != DAP_FE_IDS:
        _dap_fail('register snapshot lost or gained an ID')
    def count(rows, key):
        values = [r[key].split()[0] for r in rows.values()]
        return {k: values.count(k) for k in set(values)}
    if count(C, 'gate') != DAP_C_GATES or count(F, 'gate') != DAP_FE_GATES or count(F, 'disposition') != DAP_FE_DISPOSITIONS:
        _dap_fail('register gate or disposition counts differ')
    rules = d.get('rules')
    if not isinstance(rules, list) or [r.get('id') if isinstance(r, dict) else None for r in rules] != DAP_RULES:
        _dap_fail('rules DAP-R1/DAP-R2 missing')
    if hashlib.sha256(json.dumps(rules, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()).hexdigest() != DAP_RULES_SHA256:
        _dap_fail('rules DAP-R1/DAP-R2 text differs from the recorded Owner rule')
    held = []
    for group, (gate, before) in DAP_GROUP_GATE.items():
        g = d.get(group)
        if not isinstance(g, dict):
            _dap_fail(group + ' missing')
        ids = _dap_items(g.get('records'), group + '.records')
        if sorted(ids) != sorted(c for c in C if C[c]['gate'] == gate):
            _dap_fail(group + ' records differ from the Lane C register gate ' + gate)
        for i in g['records']:
            want = before or DAP_LATER_BEFORE.get(i['id'])
            if i['needed_before'] != want or i.get('register_re_entry') != C[i['id']]['re_entry']:
                _dap_fail(group + ' ' + i['id'] + ' does not match the register')
        held += ids
    if sorted(held) != DAP_C_IDS:
        _dap_fail('a register record is not held in exactly one group')
    b03 = d['before_b03_admission']
    aps = b03.get('approved_proposals')
    if _dap_items(aps, 'before_b03_admission.approved_proposals') != DAP_AP_B03 \
            or any(a.get('decision') != 'C10-DEC-0015' or a['needed_before'] != 'B03 admission' for a in aps):
        _dap_fail('before_b03_admission must carry AP-04..AP-07 (C10-DEC-0015), needed before B03 admission')
    parts = d['before_b04_admission'].get('b04_parts')
    if _dap_items(parts, 'before_b04_admission.b04_parts') != DAP_B04_PARTS:
        _dap_fail('before_b04_admission.b04_parts differ')
    for i in parts:
        if i.get('part') != 'B04 part' or i['needed_before'] != 'B04 admission' or i.get('register_re_entry') != C[i['id']]['re_entry']:
            _dap_fail('b04 part ' + i['id'] + ' does not match the register')
        pk = C[i['id']]['pkg']
        span = re.match(r'B(\d\d)–B(\d\d)$', pk)
        if 'B04' not in pk.split('/') and not (span and int(span.group(1)) <= 4 <= int(span.group(2))):
            _dap_fail('b04 part ' + i['id'] + ' has no B04 package in the register')
    lp = d['later'].get('parts')
    if _dap_items(lp, 'later.parts') != sorted(DAP_LATER_PARTS):
        _dap_fail('later.parts must hold the C049 print part')
    for i in lp:
        if (i.get('part'), i['needed_before']) != DAP_LATER_PARTS[i['id']] or i.get('register_re_entry') != C[i['id']]['re_entry']:
            _dap_fail('later part ' + i['id'] + ' does not match the register')
    fe = d.get('fe_links')
    if not isinstance(fe, dict) or sorted(fe) != DAP_FE_IDS:
        _dap_fail('fe_links lost, gained or emptied an FE ID')
    for f, v in fe.items():
        m = re.match(r'[A-D] before (B\d\d) (?:exit|admission)', F[f]['gate_text'])
        if not isinstance(v, dict) or not m or v.get('disposition_before_migration_of') != m.group(1) or v.get('register_gate') != F[f]['gate_text']:
            _dap_fail(f + ' package differs from the Lane C register')
    return True


def _dap_self_test(gov):
    """The check must refuse an empty list, a lost ID and a register mismatch; run on copies so the real file is untouched."""
    import copy
    def refused(mutate):
        g = copy.deepcopy(gov)
        mutate(g['downstream_admission_preconditions'])
        try:
            check_downstream_preconditions(g)
        except ValueError:
            return True
        return False
    cases = {
        'empty_b03': lambda d: d['before_b03_admission'].__setitem__('records', []),
        'empty_fe': lambda d: d.__setitem__('fe_links', {}),
        'lost_c': lambda d: d['before_b04_admission']['records'].pop(),
        'lost_fe': lambda d: d['fe_links'].pop('FE-145'),
        'lost_ap': lambda d: d['before_b03_admission']['approved_proposals'].pop(),
        'moved_group': lambda d: d['later']['records'].append(d['before_b03_admission']['records'].pop()),
        'wrong_fe_package': lambda d: d['fe_links']['FE-001'].__setitem__('disposition_before_migration_of', 'B03'),
        'snapshot_edit': lambda d: d['register_snapshot']['C']['C001'].__setitem__('gate', 'D'),
        'section_missing': lambda d: d.clear(),
        'record_changed': lambda d: d.__setitem__('record', 'C10-LC-OTHER'),
        'rule_text': lambda d: d['rules'][0].__setitem__('text_en', 'Admission may be requested at any time.'),
        'rule_lost': lambda d: d['rules'].pop(),
        'needed_before_b03': lambda d: d['before_b03_admission']['records'][0].__setitem__('needed_before', 'B12'),
        'needed_before_later': lambda d: d['later']['records'][0].__setitem__('needed_before', 'B12'),
        'later_part_before': lambda d: d['later']['parts'][0].__setitem__('needed_before', 'whenever'),
        're_entry_edit': lambda d: d['before_b04_admission']['records'][0].__setitem__('register_re_entry', 'x'),
        'ap_before': lambda d: d['before_b03_admission']['approved_proposals'][0].__setitem__('needed_before', 'B12'),
        'ap_decision': lambda d: d['before_b03_admission']['approved_proposals'][0].__setitem__('decision', 'C10-DEC-0014'),
        'duplicate_id': lambda d: d['before_b02_exit']['records'].append(dict(d['before_b02_exit']['records'][0])),
        'extra_fe': lambda d: d['fe_links'].__setitem__('FE-146', dict(d['fe_links']['FE-001'])),
        'b04_part_lost': lambda d: d['before_b04_admission']['b04_parts'].pop(),
    }
    bad = [k for k, m in cases.items() if not refused(m)]
    if bad:
        raise ValueError('downstream_admission_preconditions self-test: check accepted ' + ', '.join(bad))
    return True


# ------------------------------------------------------------------ support tables (Owner instruction 2026-12-07, ক)
# Every CREATE TABLE in migrations/ is either a Master table (01_TABLE_DESIGN_CANDIDATE.json, read through the pinned extract of
# tools/package_gate.py) or listed in governance/storage-sources.json "support_tables"; a listed table must exist in migrations/.
# Owner's words (sha256 caf4854c...): "migrations-এর প্রতিটা CREATE TABLE হয় মাস্টারের টেবিল হবে, নয়তো support_tables-এ থাকবে; নইলে
# check ব্যর্থ হবে; support_tables-এ এমন কোনো টেবিল থাকলে যা migrations-এ নেই, তাতেও check ব্যর্থ হবে।"
SUPPORT_FIELDS = ('migration', 'line', 'purpose', 'master_basis', 'package', 'writers', 'sole_writer', 'synthetic_or_test_only', 'tests')


def _support_fail(msg):
    raise ValueError('support_tables: ' + msg)


def migration_tables(texts):
    """{schema.table: (file, line)} for the tables the migrations leave created, read by tools/package_gate.py sql_tables (the one SQL
    reader of both gates): comments, strings and function bodies create nothing; DROP TABLE, ALTER TABLE .. RENAME TO / SET SCHEMA and
    DROP SCHEMA remove tables. Anything it cannot read exactly (a quoted or unqualified CREATE TABLE, FOREIGN/TEMP, SELECT .. INTO,
    a CREATE TABLE inside a body, a file name the migration chain refuses, an unterminated quote) fails the check (second review)."""
    import sys
    from pathlib import Path
    tools = str(Path(__file__).resolve().parent)
    if tools not in sys.path:
        sys.path.insert(0, tools)
    import package_gate
    try:
        created, problems = package_gate.sql_tables(texts)
    except package_gate.GateError as e:
        _support_fail('migrations cannot be read: %s' % e)
    if problems:
        _support_fail('migrations the check cannot read exactly: ' + '; '.join(problems))
    return created


def check_support_tables(storage, texts, master_tables, exists):
    import re
    created = migration_tables(texts)
    sec = storage.get('support_tables') if isinstance(storage, dict) else None
    if not isinstance(sec, dict) or not isinstance(sec.get('tables'), dict):
        _support_fail('governance/storage-sources.json has no support_tables.tables object')
    tables = sec['tables']
    unlisted = sorted(n for n in created if n not in master_tables and n not in tables)
    if unlisted:
        _support_fail('%d table(s) created by migrations are neither Master tables nor listed: %s' % (len(unlisted), ', '.join(unlisted)))
    absent = sorted(n for n in tables if n not in created)
    if absent:
        _support_fail('listed but not created by any migration: ' + ', '.join(absent))
    master = sorted(n for n in tables if n in master_tables)
    if master:
        _support_fail('listed tables that are Master tables: ' + ', '.join(master))
    if sec.get('count') != len(tables):
        _support_fail('count %r differs from the %d listed tables' % (sec.get('count'), len(tables)))
    marked = sum(1 for e in tables.values() if isinstance(e, dict) and 'mc04_review' in e)
    if sec.get('mc04_review_count') != marked:
        _support_fail('mc04_review_count %r differs from the %d entries marked for MC04 review' % (sec.get('mc04_review_count'), marked))
    import package_gate
    real = package_gate.is_real_text
    for n, e in sorted(tables.items()):
        if not isinstance(e, dict) or any(k not in e for k in SUPPORT_FIELDS):
            _support_fail(n + ' lacks one of ' + ', '.join(SUPPORT_FIELDS))
        if (e['migration'], e['line']) != created[n]:
            _support_fail('%s is created at %s:%s, not %s:%s' % (n, created[n][0], created[n][1], e['migration'], e['line']))
        if not real(e['purpose']) or not (isinstance(e['master_basis'], list) and e['master_basis'] and all(real(x) for x in e['master_basis'])):
            _support_fail(n + ' has no purpose or no Master basis')
        if not (isinstance(e['package'], str) and re.fullmatch(r'B(0\d|1[0-2])', e['package'])) or not isinstance(e['synthetic_or_test_only'], bool):
            _support_fail(n + ' has no package or no synthetic/test flag')
        if not (isinstance(e['writers'], list) and e['writers'] and all(real(w) for w in e['writers'])) or (e['sole_writer'] is not None and e['sole_writer'] not in e['writers']):
            _support_fail(n + ' writers are missing, or its sole writer is not among them')
        if e['sole_writer'] is not None and len(e['writers']) != 1:
            _support_fail('%s names a sole writer but lists %d writers' % (n, len(e['writers'])))
        if e['sole_writer'] is None and not real(e.get('writer_note')):
            _support_fail(n + ' has no sole writer and no writer_note saying why')
        if not (isinstance(e['tests'], list) and e['tests']) or any(not (isinstance(t, str) and re.fullmatch(r'tests/(?:[A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*', t)
                                                                         and '..' not in t.split('/') and exists(t)) for t in e['tests']):
            _support_fail(n + ' has no covering test, or names a test that is not an existing file under tests/')
        if 'mc04_review' in e and not real(e['mc04_review']):
            _support_fail(n + ' has an empty mc04_review mark')
    return True


def _repo_support_inputs():
    import sys
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root / 'tools'))
    import package_gate
    master = set()
    for p in package_gate.load_master()['packages'].values():
        master |= set(p['tables'])
    # third review: read the current commit (git HEAD) like the package gate, never the working tree
    repo = package_gate.Repo(root)
    storage = json.loads(repo.read('governance/storage-sources.json') or 'null')
    return storage, package_gate.migration_texts(repo), master, (lambda t: t in repo.files)


def _support_self_test(storage, texts, master, exists):
    """The check must refuse an unlisted table, a listed table no migration creates, a wrong line and a missing test; on copies."""
    import copy
    some = sorted(storage['support_tables']['tables'])[0]
    def refused(mutate_storage=None, mutate_texts=None):
        st, tx = copy.deepcopy(storage), dict(texts)
        if mutate_storage: mutate_storage(st['support_tables'])
        if mutate_texts: mutate_texts(tx)
        try:
            check_support_tables(st, tx, master, exists)
        except ValueError:
            return True
        return False
    cases = {
        'unlisted_table': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'CREATE TABLE zz.unlisted (id int);')),
        'listed_not_created': refused(lambda s: (s['tables'].__setitem__('zz.ghost', dict(s['tables'][some])), s.__setitem__('count', s['count'] + 1))),
        'dropped_still_listed': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'DROP TABLE %s;' % some)),
        'commented_create': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', '-- CREATE TABLE zz.c (id int);')) is False,
        'wrong_line': refused(lambda s: s['tables'][some].__setitem__('line', s['tables'][some]['line'] + 1)),
        'missing_test': refused(lambda s: s['tables'][some].__setitem__('tests', ['tests/no_such_test.mjs'])),
        'no_writer': refused(lambda s: s['tables'][some].__setitem__('writers', [])),
        'section_missing': refused(lambda s: s.clear()),
        'count_wrong': refused(lambda s: s.__setitem__('count', 0)),
        # second review of 843ce45 (failing first): CREATE TABLE forms the check must not miss, and record rules
        'quoted_identifier': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'CREATE TABLE "zz"."x" (id int);')),
        'half_quoted': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'CREATE TABLE zz."x" (id int);')),
        'unqualified_under_search_path': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'SET search_path=zz;\nCREATE TABLE x (id int);')),
        'comment_trick': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', '-- note /* x\nCREATE TABLE zz.y (id int);\n-- */')),
        'foreign_table': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'CREATE FOREIGN TABLE zz.f (id int) SERVER s;')),
        'select_into': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'SELECT 1 AS id INTO zz.s;')),
        'dynamic_create': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', "DO $d$ BEGIN EXECUTE format('CREATE TABLE zz.%I (id int)', 'd'); END $d$;")),
        'rename_listed': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'ALTER TABLE %s RENAME TO renamed;' % some)),
        'set_schema_listed': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'ALTER TABLE %s SET SCHEMA other;' % some)),
        'drop_in_a_string_is_not_a_drop': not refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', "COMMENT ON TABLE %s IS 'DROP TABLE %s';" % (some, some))),
        'sole_writer_with_two_writers': refused(lambda s: s['tables'][some].update(writers=['a.one', 'a.two'], sole_writer='a.one')),
        'test_outside_tests': refused(lambda s: s['tables'][some].__setitem__('tests', ['README.md'])),
        # third review of d0c6968 (failing first): record fields that said nothing were accepted
        'empty_writer_names': refused(lambda s: s['tables'][some].update(writers=[''], sole_writer='')),
        'bogus_package': refused(lambda s: s['tables'][some].__setitem__('package', 'Bogus')),
        'placeholder_purpose': refused(lambda s: s['tables'][some].__setitem__('purpose', 'TBD')),
        'empty_master_basis': refused(lambda s: s['tables'][some].__setitem__('master_basis', [''])),
        'test_path_traversal': refused(lambda s: s['tables'][some].__setitem__('tests', ['tests/../README.md'])),
        'mc04_review_count_wrong': refused(lambda s: s.__setitem__('mc04_review_count', 999)),
        # fourth review of 23f2fdb (failing first)
        'placeholder_mc04_review': refused(lambda s: [e.__setitem__('mc04_review', 'TBD') for n, e in s['tables'].items() if 'mc04_review' in e][:1]),
        'placeholder_writer_note': refused(lambda s: [e.__setitem__('writer_note', 'TBD') for n, e in s['tables'].items() if e['sole_writer'] is None][:1]),
        'one_letter_purpose': refused(lambda s: s['tables'][some].__setitem__('purpose', 'x')),
        'quoted_schema_rename': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'ALTER SCHEMA "%s" RENAME TO zz_old;' % some.split('.')[0])),
        'unqualified_drop_of_a_listed_table': refused(mutate_texts=lambda t: t.__setitem__('migrations/999_x.sql', 'SET search_path = %s; DROP TABLE %s;' % tuple(some.split('.')))),
    }
    bad = [k for k, ok in cases.items() if not ok]
    if bad:
        raise ValueError('support_tables self-test: check accepted ' + ', '.join(bad))
    return True


def _governance():
    from pathlib import Path
    return json.loads((Path(__file__).resolve().parents[1] / 'governance' / 'B02.json').read_text(encoding='utf-8'))


# K-3 thread contract (Owner decision C10-DEC-0016, 2026-12-07): a migration from 049 on may change a function created in an earlier
# migration only when that function is listed for its own slice; every function has at most one owner slice. Two layers: this static
# check (a comment-aware SQL lexer; every name of a list; DO blocks and EXECUTE bodies may name only own functions) and the runtime
# backstop of tests/postgres.py (function_ownership: pg_proc snapshot before and after each migration from 049 on), gated below.
K3_FIRST = 49  # the check governs migrations 049 and later (C10-DEC-0016 allocation 049-055)
_K3_KINDS = {'function', 'procedure', 'routine', 'aggregate'}
_K3_KINDS_ALL = {'functions', 'procedures', 'routines'}
_K3_VERBS = {'create', 'alter', 'drop', 'comment', 'grant', 'revoke', 'security', 'reassign'}
_K3_IDENT_START = re.compile(r'[A-Za-z_\u0080-￿]')
_K3_IDENT = re.compile(r'[A-Za-z0-9_$\u0080-￿]*')
_K3_DOLLAR = re.compile(r'\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$')
_K3_OPCHARS = set('+-*/<>=~!@#%^&|`?')
_K3_PASSED = set()


def _k3_fail(msg):
    raise ValueError('thread_contracts K-3 (function owner): ' + msg)


def _k3_norm(raw):
    parts = [p.strip() for p in re.split(r'\s*\.\s*(?=(?:"|[A-Za-z_]))', raw.strip(), maxsplit=1)]
    parts = [p[1:-1] if p.startswith('"') else p.lower() for p in parts]
    return '.'.join(parts if len(parts) == 2 else ['public'] + parts)


def _k3_lex(text):
    """SQL / PL/pgSQL tokens with every comment removed: ('id', lower-cased word), ('qid', quoted identifier), ('str', string content of a
    '...', E'...' or $tag$...$tag$ literal), ('op', operator or punctuation), ('num', number). Comment markers inside literals and quoted
    identifiers are data, never comments; a dollar-quoted string ends only at its own tag. U& literals and identifiers are refused."""
    out, i, n, escape_at = [], 0, len(text), -1
    while i < n:
        c = text[i]
        if c.isspace():
            i += 1
        elif text.startswith('--', i):
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
        elif text.startswith('/*', i):
            depth, i = 1, i + 2
            while i < n and depth:
                if text.startswith('/*', i):
                    depth, i = depth + 1, i + 2
                elif text.startswith('*/', i):
                    depth, i = depth - 1, i + 2
                else:
                    i += 1
        elif c == "'":
            escape = escape_at == i
            buf, i = [], i + 1
            while i < n:
                if escape and text[i] == '\\' and i + 1 < n:
                    buf.append(text[i + 1]); i += 2
                elif text[i] == "'":
                    if text.startswith("''", i):
                        buf.append("'"); i += 2
                    else:
                        i += 1
                        break
                else:
                    buf.append(text[i]); i += 1
            out.append(('str', ''.join(buf)))
        elif c == '"':
            buf, i = [], i + 1
            while i < n:
                if text.startswith('""', i):
                    buf.append('"'); i += 2
                elif text[i] == '"':
                    i += 1
                    break
                else:
                    buf.append(text[i]); i += 1
            out.append(('qid', ''.join(buf)))
        elif c == '$' and _K3_DOLLAR.match(text, i):
            tag = _K3_DOLLAR.match(text, i).group(0)
            j = text.find(tag, i + len(tag))
            end = n if j < 0 else j
            out.append(('str', text[i + len(tag):end]))
            i = n if j < 0 else j + len(tag)
        elif _K3_IDENT_START.match(c):
            m = _K3_IDENT.match(text, i + 1)
            word = text[i:m.end()].lower()
            if word == 'u' and text.startswith('&', m.end()):
                _k3_fail('a Unicode-escape (U&) literal or identifier is not allowed in a governed migration')
            i = m.end()
            if word in ('e', 'b', 'x', 'n') and i < n and text[i] == "'":
                escape_at = i if word == 'e' else -1
            else:
                out.append(('id', word))
        elif c.isdigit():
            m = re.compile(r'[0-9][0-9._]*(?:[eE][+-]?[0-9]+)?').match(text, i)
            out.append(('num', m.group(0)))
            i = m.end()
        elif c in _K3_OPCHARS:
            j = i
            while j < n and text[j] in _K3_OPCHARS and not text.startswith('--', j) and not text.startswith('/*', j):
                j += 1
            out.append(('op', text[i:max(j, i + 1)]))
            i = max(j, i + 1)
        else:
            out.append(('op', c))
            i += 1
    return out


def _k3_word(toks, j):
    return toks[j][1] if 0 <= j < len(toks) and toks[j][0] == 'id' else None


def _k3_name(toks, j):
    """A possibly qualified name at toks[j]: ((schema or None, name), next index), or (None, j) when no complete name is there
    (a placeholder such as %s, or a name cut by concatenation)."""
    if j >= len(toks) or toks[j][0] not in ('id', 'qid'):
        return None, j
    parts = [toks[j][1]]
    j += 1
    while j + 1 < len(toks) and toks[j] == ('op', '.') and toks[j + 1][0] in ('id', 'qid'):
        parts.append(toks[j + 1][1])
        j += 2
    if j < len(toks) and toks[j] == ('op', '.'):
        return None, j
    return ((parts[-2] if len(parts) > 1 else None), parts[-1]), j


def _k3_skip_args(toks, j):
    if j < len(toks) and toks[j] == ('op', '('):
        depth = 0
        while j < len(toks):
            if toks[j] == ('op', '('):
                depth += 1
            elif toks[j] == ('op', ')'):
                depth -= 1
                if depth == 0:
                    return j + 1
            j += 1
    return j


def _k3_statements(toks):
    stmt = []
    for t in toks:
        if t == ('op', ';'):
            if stmt:
                yield stmt
            stmt = []
        else:
            stmt.append(t)
    if stmt:
        yield stmt


def _k3_literals(content):
    """Every string literal nested in a piece of code (a DO or function body), at any depth."""
    for t in _k3_lex(content):
        if t[0] == 'str':
            yield t[1]
            yield from _k3_literals(t[1])


def _k3_scan(text, found, depth=0):
    """Collect into found: creates / touches / renamed-to names (schema or None, name), refusals, and, for each top-level statement
    that runs function DDL dynamically, a unit {'literals': [...], 'problems': [...]}. String literals are scanned as SQL too
    (PL/pgSQL bodies, EXECUTE strings), except the text of COMMENT ... IS / SECURITY LABEL ... IS, which is data."""
    for st in _k3_statements(_k3_lex(text)):
        w = lambda j: _k3_word(st, j)
        head = w(0)
        for j in range(len(st)):
            word = w(j)
            if word in ('create', 'alter', 'drop') and w(j + 1) == 'event' and w(j + 2) == 'trigger':
                found['refusals'].append('%s EVENT TRIGGER: an event trigger changes functions that other migrations create' % word.upper())
                continue
            if word == 'create':
                k = j + 1
                if w(k) == 'or' and w(k + 1) == 'replace':
                    k += 2
                if w(k) in _K3_KINDS:
                    name, _ = _k3_name(st, k + 1)
                    if name:
                        found['creates'].append(name)
            elif word == 'alter' and w(j + 1) in _K3_KINDS:
                name, k = _k3_name(st, j + 2)
                if name:
                    found['touches'].append(name)
                    k = _k3_skip_args(st, k)
                    for m in range(k, len(st)):
                        if w(m) == 'rename' and w(m + 1) == 'to' and m + 2 < len(st) and st[m + 2][0] in ('id', 'qid'):
                            found['renamed_to'].append((name[0], st[m + 2][1]))
                        if w(m) == 'set' and w(m + 1) == 'schema' and m + 2 < len(st) and st[m + 2][0] in ('id', 'qid'):
                            found['renamed_to'].append((st[m + 2][1], name[1]))
            elif word == 'drop' and w(j + 1) in _K3_KINDS:
                k = j + 2
                if w(k) == 'if' and w(k + 1) == 'exists':
                    k += 2
                k = _k3_list(st, k, found)
            elif word == 'on' and w(j + 1) in _K3_KINDS:
                _k3_list(st, j + 2, found)
            elif word == 'on' and w(j + 1) == 'all' and w(j + 2) in _K3_KINDS_ALL:
                found['refusals'].append('acts on ALL %s IN SCHEMA' % w(j + 2).upper())
            elif word in ('drop', 'reassign') and w(j + 1) == 'owned':
                found['refusals'].append('uses %s OWNED' % word.upper())
            elif word == 'cascade' and head in ('drop', 'alter') and w(j - 1) not in ('delete', 'update'):
                found['refusals'].append('uses %s ... CASCADE, which can drop functions of other slices' % head.upper())
            elif word == 'alter' and w(j + 1) == 'extension' and any(w(m) in ('add', 'drop') and w(m + 1) in _K3_KINDS for m in range(j, len(st))):
                found['refusals'].append('moves a function into or out of an extension (ALTER EXTENSION ... ADD/DROP FUNCTION)')
            elif word == 'alter' and w(j + 1) == 'schema' and 'rename' in [w(m) for m in range(j, len(st))]:
                found['refusals'].append('renames a schema, which renames every function in it')
            elif word == 'alter' and w(j + 1) == 'default' and w(j + 2) == 'privileges' and any(w(m) in _K3_KINDS_ALL for m in range(j, len(st))):
                found['refusals'].append('uses ALTER DEFAULT PRIVILEGES on functions')
            elif word == 'update' or (word in ('into', 'from') and w(j - 1) in ('insert', 'delete', 'merge')):
                name, _ = _k3_name(st, j + 1)
                if name and (name[0] == 'pg_catalog' or name[1].startswith('pg_')):
                    found['refusals'].append('writes the system catalog %s directly' % '.'.join(x for x in name if x))
        is_text = head == 'comment' or (head == 'security' and w(1) == 'label')
        for k, t in enumerate(st):
            if t[0] == 'str' and not (is_text and w(k - 1) == 'is'):
                _k3_scan(t[1], found, depth + 1)
        if depth == 0:
            unit = _k3_dynamic_unit(st, head, is_text)
            if unit:
                found['units'].append(unit)


def _k3_list(st, k, found):
    """name [(args)] {, name [(args)]}: every name of the list is touched."""
    while True:
        name, k = _k3_name(st, k)
        if not name:
            return k
        found['touches'].append(name)
        k = _k3_skip_args(st, k)
        if k < len(st) and st[k] == ('op', ','):
            k += 1
            continue
        return k


def _k3_has_ddl(toks):
    """Function DDL in a token list: a DDL verb followed, in the same statement, by FUNCTION / PROCEDURE / ROUTINE / AGGREGATE (or
    their plural), except a trigger's EXECUTE FUNCTION."""
    for st in _k3_statements(toks):
        verb = False
        for j in range(len(st)):
            word = _k3_word(st, j)
            if word in _K3_VERBS:
                verb = True
            elif verb and word in (_K3_KINDS | _K3_KINDS_ALL) and _k3_word(st, j - 1) != 'execute':
                return True
    return False


def _k3_dynamic_unit(st, head, is_text):
    """A top-level statement that can run function DDL built at run time: a DO block or a function body whose code or literals hold
    function DDL, or any other statement whose string literal does. Returns its literals and its pg_proc selection problems, or None."""
    strs = [t[1] for k, t in enumerate(st) if t[0] == 'str' and not (is_text and _k3_word(st, k - 1) == 'is')]
    if not strs:
        return None
    if head == 'do' or (head == 'create' and any(_k3_word(st, k) in ('function', 'procedure') for k in range(1, 4))):
        code = [t for s in strs for t in _k3_lex(s)]
        literals = [x for s in strs for x in _k3_literals(s)]
        if not (_k3_has_ddl(code) or any(_k3_has_ddl(_k3_lex(x)) for x in literals)):
            return None
    else:
        code = list(st)
        literals = [x for s in strs for x in [s] + list(_k3_literals(s))]
        if not any(_k3_has_ddl(_k3_lex(x)) for x in literals):
            return None
    return {'literals': literals, 'problems': _k3_catalog_selection(code)}


def _k3_catalog_selection(code):
    """Function DDL driven by a pg_proc query must select by an exact name list: every proname is compared with = 'name' or
    IN ('name', ...); LIKE, ILIKE, SIMILAR, regular expressions, NOT, <> and a missing name list are refused."""
    problems = []
    w = lambda j: _k3_word(code, j)
    for j in range(len(code)):
        if w(j) in ('pg_proc', 'pg_get_functiondef') or (w(j) == 'information_schema'):
            start = max((k for k in range(j) if w(k) == 'select'), default=0)
            end = next((k for k in range(j, len(code)) if w(k) in ('loop',) or code[k] == ('op', ';')), len(code))
            seg = code[start:end]
            sw = lambda k: _k3_word(seg, k)
            if w(j) == 'information_schema':
                problems.append('selects functions from information_schema')
                continue
            where = next((k for k in range(len(seg)) if sw(k) == 'where'), len(seg))
            names = [k for k in range(where, len(seg)) if sw(k) == 'proname']
            if not names:
                problems.append('selects functions from pg_proc without a proname list')
            for k in names:
                if seg[k + 1:k + 2] == [('op', '=')] and k + 2 < len(seg) and seg[k + 2][0] == 'str' and \
                        (k + 3 >= len(seg) or seg[k + 3][0] != 'op' or seg[k + 3][1] in (')', ',')):
                    continue
                if sw(k + 1) == 'in' and seg[k + 2:k + 3] == [('op', '(')]:
                    m = k + 3
                    while m + 1 < len(seg) and seg[m][0] == 'str' and seg[m + 1] in (('op', ','), ('op', ')')):
                        if seg[m + 1] == ('op', ')'):
                            break
                        m += 2
                    if m + 1 < len(seg) and seg[m][0] == 'str' and seg[m + 1] == ('op', ')'):
                        continue
                problems.append('selects functions from pg_proc by a pattern or an open condition (proname must be = or IN a list of literals)')
            for k in range(len(seg)):
                if sw(k) in ('like', 'ilike', 'similar', 'not') or (seg[k][0] == 'op' and ('~' in seg[k][1] or seg[k][1] in ('<>', '!='))):
                    problems.append('selects functions from pg_proc with %s' % seg[k][1].upper())
            if sum(1 for k in range(len(seg)) if sw(k) == 'select') > 1:
                problems.append('selects functions from pg_proc through a subquery')
    return problems


def _k3_full(name):
    return '.'.join((name[0] or 'public', name[1]))


def check_function_ownership(gov, migrations):
    """migrations: {number: sql text}. Every migration from 049 on belongs to one slice (thread_contracts.K-3.migrations); it may
    CREATE OR REPLACE, ALTER (incl. RENAME / SET SCHEMA: old and new name), DROP, COMMENT ON, SECURITY LABEL ON, GRANT or REVOKE on a
    function first created in an EARLIER migration only when that function is listed for its slice in K-3.may_replace; every name of a
    list counts. A DO block, a function body with EXECUTE, or any statement whose literal holds function DDL may name (in its literals)
    only functions created in the same migration or owned by its slice, and selects from pg_proc only by an exact name list. A bare
    name counts for every function of that name in any schema. Each listed function has exactly one owner slice and must exist earlier."""
    tc = gov.get('thread_contracts') if isinstance(gov, dict) else None
    k3 = tc.get('K-3') if isinstance(tc, dict) else None
    if not isinstance(k3, dict):
        _k3_fail('section missing')
    import hashlib
    key = hashlib.sha256(json.dumps([k3, sorted(migrations.items())], sort_keys=True, default=str).encode()).hexdigest()
    if key in _K3_PASSED:  # the same contracts and texts already passed in this process (validate runs once per receipt)
        return True
    slices, owners = k3.get('migrations'), k3.get('may_replace')
    if not isinstance(slices, dict) or not isinstance(owners, dict) or not slices:
        _k3_fail('migrations and may_replace must be objects')
    if any(not (isinstance(v, list) and all(isinstance(x, str) for x in v)) for v in owners.values()):
        _k3_fail('may_replace values must be lists of schema.function names')
    if set(owners) - set(slices.values()):
        _k3_fail('may_replace names a slice that has no migration: ' + ', '.join(sorted(set(owners) - set(slices.values()))))
    owner_of = _k3_owner_sets(k3)
    scans, first = {}, {}
    for num in sorted(migrations):
        found = {'creates': [], 'touches': [], 'renamed_to': [], 'refusals': [], 'units': []}
        try:
            _k3_scan(migrations[num], found)
        except ValueError as e:
            if num >= K3_FIRST:
                raise ValueError(str(e) + ' (migration %03d)' % num)
        scans[num] = found
        for name in found['creates'] + found['renamed_to']:
            first.setdefault(_k3_full(name), num)
    by_bare = {}
    for full in first:
        by_bare.setdefault(full.split('.', 1)[1], set()).add(full)
    slice_num = {}
    for k, s in slices.items():
        if not (isinstance(k, str) and re.fullmatch(r'[0-9]{3}', k) and int(k) >= K3_FIRST and isinstance(s, str) and s):
            _k3_fail('migration key %r must be a three-digit number from 049 with a slice letter' % (k,))
        if s in slice_num:
            _k3_fail('slice %s has two migrations' % s)
        slice_num[s] = int(k)
    for n, ss in owner_of.items():
        for s in sorted(ss):
            if s in slice_num and not (n in first and first[n] < slice_num[s]):
                _k3_fail('%s is listed for slice %s but no earlier migration creates it' % (n, s))
    for n, h in (k3.get('handover') or {}).items():
        for frm, to in _k3_handover_steps(n, h):
            if not (frm in slice_num and to in slice_num and slice_num[frm] < slice_num[to]):
                _k3_fail('handover of %s must go from an earlier slice to a later one (%s -> %s)' % (n, frm, to))

    def resolve(name):
        """Every known function a name can mean: a bare name means public.name and that name in every schema."""
        full = _k3_full(name)
        return {full} | (by_bare.get(name[1], set()) if name[0] is None else set())

    for num in sorted(migrations):
        if num < K3_FIRST:
            continue
        s = slices.get('%03d' % num)
        if not s:
            _k3_fail('migration %03d has no slice in K-3.migrations' % num)
        found = scans[num]
        if found['refusals']:
            _k3_fail('migration %03d (slice %s) %s' % (num, s, found['refusals'][0]))
        ok = lambda n: first.get(n) == num or s in owner_of.get(n, ())
        touched = {(n, 'touch') for name in found['creates'] + found['touches'] for n in resolve(name)}
        touched |= {(n, 'rename') for name in found['renamed_to'] for n in resolve(name)}
        for n, how in sorted(touched):
            if how == 'rename' and n not in first:
                continue
            if not ok(n):
                _k3_fail('migration %03d (slice %s) changes %s, %s' % (num, s, n,
                         'created in migration %03d and not listed for %s' % (first[n], s) if n in first else 'which no migration creates'))
        for unit in found['units']:
            if unit['problems']:
                _k3_fail('migration %03d (slice %s) runs function DDL dynamically and %s' % (num, s, unit['problems'][0]))
            for lit in unit['literals']:
                toks, j = _k3_lex(lit), 0
                while j < len(toks):
                    name, k = _k3_name(toks, j)
                    j = max(k, j + 1)
                    for n in sorted(resolve(name) & set(first)) if name else ():
                        if not ok(n):
                            _k3_fail('migration %03d (slice %s) runs function DDL dynamically and names %s (created in migration %03d, '
                                     'not listed for %s)' % (num, s, n, first[n], s))
    _K3_PASSED.add(key)
    return True


def _k3_handover_steps(n, h):
    """The steps of one K-3.handover entry: a {from, to, reason} object (two owners), or a list of at least two such objects that form one
    chain, each step starting where the previous ended (B03 held work HW1, MC04 Q1/Q2 2026-12-11: E -> F -> HW1). Returns [(from, to)]."""
    one = lambda x: isinstance(x, dict) and set(x) == {'from', 'to', 'reason'} and all(isinstance(x[y], str) and x[y].strip() for y in x)
    if one(h):
        return [(h['from'], h['to'])]
    if not (isinstance(h, list) and len(h) >= 2 and all(one(x) for x in h)):
        _k3_fail('handover of %s must name from, to and a reason, nothing else (or a chain of at least two such steps)' % n)
    steps = [(x['from'], x['to']) for x in h]
    if any(a[1] != b[0] for a, b in zip(steps, steps[1:])):
        _k3_fail('handover chain of %s must start each step where the previous one ended' % n)
    return steps


def _k3_owner_sets(k3):
    """{function: set of slices}. A function has one owner slice; it may have more only through an explicit K-3.handover entry: either
    {function: {from, to, reason}} naming exactly those two slices (Lead amendment 2026-12-08: the earlier slice merged first, the later
    one continues the same function in number order; slice F FND-B02-20), or {function: [step, step, ...]}, a chain whose slices are
    exactly the slices that list it, each slice once (B03 held work HW1)."""
    owners, hand = k3.get('may_replace'), k3.get('handover', {})
    if not isinstance(hand, dict):
        _k3_fail('handover must be an object')
    owner_of = {}
    for s, names in owners.items():
        for n in names:
            if n != _k3_norm(n):
                _k3_fail('%s lists %r: write it as schema.function in lower case' % (s, n))
            owner_of.setdefault(n, set()).add(s)
    for n, h in hand.items():
        steps = _k3_handover_steps(n, h)
        chain = [steps[0][0]] + [t for _, t in steps]
        if owner_of.get(n) != set(chain) or len(set(chain)) != len(chain):
            _k3_fail('handover of %s must name exactly the slices that list it, each once (%s)' % (n, ', '.join(sorted(owner_of.get(n, ())))))
    for n, ss in owner_of.items():
        if len(ss) > 1 and n not in hand:
            _k3_fail('%s is listed for two slices (%s); a function has one owner' % (n, ', '.join(sorted(ss))))
    return owner_of


def _k3_owners(gov):
    k3 = gov['thread_contracts']['K-3']
    return k3['migrations'], _k3_owner_sets(k3)


EVENT_TRIGGER_KEY = '#event_triggers'  # pseudo key of the runtime snapshot: every event trigger; any change from 049 on is a violation


def function_ownership_changes(gov, migration, before, after):
    """K-3 runtime backstop. before/after: {schema.name(identity args): [attributes]} snapshots of every non-system function around one
    migration from 049 on (tests/postgres.py function_ownership). Every function present before that changed (body, binary, owner, ACL,
    config, security, volatility, comment, OID, ...), was dropped or was renamed must be listed for that migration's slice. Returns
    (sorted changed keys, sorted violation strings)."""
    slices, owner_of = _k3_owners(gov)
    s = slices.get(migration[:3])
    changed = sorted(k for k in before if k != EVENT_TRIGGER_KEY and after.get(k) != before[k])
    violations = ['%s (slice %s) changed %s%s' % (migration, s or '-', k, ', owned by ' + '/'.join(sorted(owner_of[k.split('(', 1)[0]]))
                  if k.split('(', 1)[0] in owner_of else ', listed for no slice') for k in changed if not s or s not in owner_of.get(k.split('(', 1)[0], ())]
    if before.get(EVENT_TRIGGER_KEY) != after.get(EVENT_TRIGGER_KEY):
        violations.append('%s (slice %s) created, changed or dropped an event trigger (round-2 review M1)' % (migration, s or '-'))
    return changed, violations


def check_function_ownership_receipt(entry, gov, migration_names):
    """Receipt section function_ownership (tests/postgres.py): checked_migrations is exactly the migrations present from 049 on,
    violations is empty, and every function a migration changed is listed for its slice. Nothing run-generated is pinned."""
    def fail(msg):
        raise ValueError('function_ownership (K-3 runtime backstop): ' + msg)
    expected = sorted(n for n in migration_names if int(n[:3]) >= K3_FIRST)
    if not isinstance(entry, dict) or set(entry) != {'checked_migrations', 'violations', 'changed'}:
        fail('section missing or its keys differ from checked_migrations, violations, changed')
    if entry['checked_migrations'] != expected:
        fail('checked %r, expected the migrations from 049 on %r' % (entry['checked_migrations'], expected))
    if entry['violations'] != []:
        fail('violations reported: %r' % (entry['violations'],))
    changed = entry['changed']
    if not isinstance(changed, dict) or set(changed) - set(expected) or any(not isinstance(v, list) for v in changed.values()):
        fail('changed must map checked migrations to lists of functions')
    slices, owner_of = _k3_owners(gov)
    for m, keys in changed.items():
        for k in keys:
            if not isinstance(k, str) or slices.get(m[:3]) not in owner_of.get(k.split('(', 1)[0], ()):
                fail('%s changed %r, which is not listed for its slice' % (m, k))
    return True


def _function_ownership_self_test(gov, migration_names):
    import copy
    names = sorted(n for n in migration_names if int(n[:3]) >= K3_FIRST)
    if not names:
        return True
    valid = {'checked_migrations': names, 'violations': [], 'changed': {names[0]: []}}
    check_function_ownership_receipt(valid, gov, migration_names)
    slices, owner_of = _k3_owners(gov)
    other = next((n for n, s in sorted(owner_of.items()) if slices.get(names[0][:3]) not in s), None)
    cases = {
        'missing': lambda e: e.clear(),
        'violation': lambda e: e['violations'].append(names[0] + ' (slice -) changed api.x(), listed for no slice'),
        'migration_unchecked': lambda e: e['checked_migrations'].pop(),
        'extra_migration': lambda e: e['checked_migrations'].append('999_x.sql'),
        'extra_key': lambda e: e.__setitem__('note', 'x'),
        'other_slice_change': lambda e: e['changed'][names[0]].append((other or 'api.x') + '()'),
        'unlisted_change': lambda e: e['changed'][names[0]].append('api.nowhere()'),
    }
    for k, mutate in cases.items():
        e = copy.deepcopy(valid)
        mutate(e)
        try:
            check_function_ownership_receipt(e, gov, migration_names)
        except ValueError:
            continue
        raise ValueError('function_ownership self-test: gate accepted ' + k)
    before = {'api.x()': [1, 'a'], 'api.y(int)': [2, 'b']}
    if function_ownership_changes(gov, names[0], before, {'api.x()': [1, 'a'], 'api.y(int)': [2, 'b'], 'api.z()': [3, 'c']}) != ([], []):
        raise ValueError('function_ownership self-test: an unchanged snapshot reported a change')
    for after in ({'api.x()': [1, 'a']}, {'api.x()': [1, 'a'], 'api.y(int)': [2, 'B']}, {'api.x()': [1, 'a'], 'api.y(int)': [9, 'b']}):
        if not function_ownership_changes(gov, names[0], before, after)[1]:
            raise ValueError('function_ownership self-test: a drop or change of an unlisted function was not a violation')
    return True


def _k3_self_test():
    """The check must refuse each way of changing another slice's function; run on synthetic texts only (the review attacks of
    2026-12-07 included: comma lists, DO/EXECUTE loops, comments between tokens, renames, CASCADE, catalog writes)."""
    import copy
    base_gov = {'thread_contracts': {'K-3': {'migrations': {'049': 'D', '050': 'B', '052': 'E'},
                                             'may_replace': {'D': ['api.old_a'], 'B': [], 'E': ['api.b_new', 'api.e_fn']}}}}
    base = {48: 'CREATE OR REPLACE FUNCTION api.old_a() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\n'
                'CREATE FUNCTION api.old_b() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\nCREATE FUNCTION public.legacy() RETURNS int AS $$ SELECT 1 $$;\n'
                'CREATE FUNCTION api.e_fn(p text, q uuid) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\n'
                'CREATE FUNCTION "api"."Weird.Name"() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;',
            49: 'CREATE OR REPLACE FUNCTION api.old_a() RETURNS int LANGUAGE sql AS $$ SELECT 2 $$;\nCREATE FUNCTION aud.d_new() RETURNS int AS $$ SELECT 1 $$;',
            50: '-- slice B: we never ALTER FUNCTION api.e_fn(text,uuid) here; /* nor DROP FUNCTION api.old_b() */\n'
                "CREATE FUNCTION api.b_new() RETURNS int AS $$ SELECT 1 $$;\nCREATE FUNCTION org.b_two(int) RETURNS int AS $$ SELECT api.e_fn('--', null) $$;\n"
                'GRANT EXECUTE ON FUNCTION api.b_new(), org.b_two(int) TO c10_app;\n'
                "DO $$ DECLARE r record; f text; BEGIN\n  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace\n"
                "           WHERE n.nspname='api' AND p.proname IN ('b_new') LOOP\n    EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);\n  END LOOP;\n"
                "  FOREACH f IN ARRAY ARRAY['org.b_two(int)'] LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); END LOOP;\nEND $$;",
            52: 'CREATE OR REPLACE FUNCTION api.b_new() RETURNS int AS $$ SELECT 2 $$;\nALTER FUNCTION api.e_fn(text, uuid) SECURITY DEFINER;'}

    def run(mig_edit=None, gov_edit=None):
        g, m = copy.deepcopy(base_gov), dict(base)
        if gov_edit:
            gov_edit(g['thread_contracts']['K-3'])
        if mig_edit:
            mig_edit(m)
        try:
            return check_function_ownership(g, m)
        except ValueError:
            return False
    wrong = [] if run() is True else ['the valid layout']
    add = lambda n, t: (lambda m: m.__setitem__(n, m[n] + '\n' + t))
    do = lambda body: add(50, 'DO $do$ DECLARE r record; f text; BEGIN ' + body + ' END $do$;')
    refused = {
        'replace_unlisted': add(50, 'CREATE OR REPLACE FUNCTION api.old_b() RETURNS int AS $$ SELECT 3 $$;'),
        'replace_other_slice_listed': add(50, 'CREATE OR REPLACE FUNCTION api.old_a() RETURNS int AS $$ SELECT 3 $$;'),
        'alter': add(50, 'ALTER FUNCTION api.old_b() SECURITY DEFINER;'),
        'alter_procedure': add(50, 'ALTER ROUTINE api.old_b() OWNER TO x;'),
        'drop': add(50, 'DROP FUNCTION IF EXISTS api.old_b();'),
        'comment': add(50, "COMMENT ON FUNCTION api.old_b() IS 'x';"),
        'grant': add(50, 'GRANT EXECUTE ON FUNCTION api.old_b() TO c10_app;'),
        'revoke_multiline': add(50, 'REVOKE ALL\n  ON FUNCTION\n  api.old_b() FROM PUBLIC;'),
        'quoted_mixed_case': add(50, 'CREATE OR REPLACE FUNCTION "api" . "old_b"() RETURNS int AS $$ SELECT 3 $$;'),
        'upper_case': add(50, 'create or replace function API.OLD_B() returns int as $$ select 3 $$;'),
        'schema_less': add(50, 'CREATE OR REPLACE FUNCTION legacy() RETURNS int AS $$ SELECT 3 $$;'),
        'all_in_schema': add(50, 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA api FROM PUBLIC;'),
        'later_slice_unlisted': add(52, 'CREATE OR REPLACE FUNCTION aud.d_new() RETURNS int AS $$ SELECT 3 $$;'),
        'touch_unknown': add(50, 'ALTER FUNCTION api.nowhere() OWNER TO x;'),
        'unmapped_migration': lambda m: m.__setitem__(51, 'SELECT 1;'),
        # review 2026-12-07 must-fix 1: every name of a comma list
        'revoke_list_second': add(50, 'REVOKE ALL ON FUNCTION api.b_new(), api.e_fn(text,uuid) FROM PUBLIC;'),
        'grant_list_second': add(50, 'GRANT EXECUTE ON FUNCTION org.b_two(int), api.e_fn(text, uuid) TO PUBLIC;'),
        'grant_list_third_procedure': add(50, 'GRANT EXECUTE ON PROCEDURE api.b_new(), org.b_two(numeric(10,2)), api.old_b() TO x;'),
        'drop_list_second_bare': add(50, 'DROP FUNCTION api.b_new(), api.old_a;'),
        'drop_list_if_exists': add(50, 'DROP FUNCTION IF EXISTS api.b_new(), api.e_fn(text,uuid) RESTRICT;'),
        # must-fix 2(a): dynamic SQL in DO blocks and function bodies
        'do_alter_owner_loop': do("FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
                                  "WHERE n.nspname='api' AND p.proname IN ('b_new','e_fn') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', r.sig); END LOOP;"),
        'do_foreach_array': do("FOREACH f IN ARRAY ARRAY['api.e_fn(text,uuid)'] LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM c10_definer', f); END LOOP;"),
        'do_pattern_like': do("FOR r IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE proname LIKE 'e%' LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO x', r.sig); END LOOP;"),
        'do_pattern_regex': do("FOR r IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE proname ~ '^e_' LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO x', r.sig); END LOOP;"),
        'do_pattern_similar': do("FOR r IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE proname SIMILAR TO 'e%' LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO x', r.sig); END LOOP;"),
        'do_no_name_list': do("FOR r IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE pronamespace='api'::regnamespace LOOP "
                              "EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig); END LOOP;"),
        'do_name_concatenated': do("EXECUTE 'GRANT EXECUTE ON FUNCTION ' || (SELECT min(p.oid::regprocedure::text) FROM pg_proc p WHERE p.proname = 'e' || '_fn') || ' TO PUBLIC';"),
        'do_not_in': do("FOR r IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE proname NOT IN ('b_new') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO x', r.sig); END LOOP;"),
        'do_format_ident': do("EXECUTE format('CREATE OR REPLACE FUNCTION %I.%I(int) RETURNS int LANGUAGE sql AS ''SELECT 2''', 'api', 'old_b');"),
        'do_concat': do("EXECUTE 'CREATE OR REPLACE FUNCTION api.' || 'old_b() RETURNS int LANGUAGE sql AS ''SELECT 2''';"),
        'do_static_plpgsql_ddl': do('ALTER FUNCTION api.e_fn(text,uuid) SECURITY DEFINER;'),
        'do_single_quoted_body': add(50, "DO 'BEGIN EXECUTE ''ALTER FUNCTION api.e_fn(text,uuid) OWNER TO x''; END';"),
        'function_body_execute': add(50, "CREATE FUNCTION org.b_exec() RETURNS void LANGUAGE plpgsql AS $f$ BEGIN "
                                         "EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC', 'api.e_fn(text,uuid)'); END $f$;\nSELECT org.b_exec();"),
        'helper_called_with_ddl': add(50, "SELECT foundation.run('ALTER FUNCTION api.old_b() OWNER TO x');"),
        # the shape of a real slice-B 050 touching an E-owned function, once through a list and once through a DO loop
        'repo_style_050_list': add(50, 'REVOKE ALL ON FUNCTION org.b_two(int), api.e_fn(text,uuid) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION org.b_two(int) TO c10_definer;'),
        'repo_style_050_do': do("FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'\n"
                                "  AND p.proname IN ('b_new','e_fn') LOOP\n EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);\n"
                                "  IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;\n END LOOP;"),
        # should-fix: comments cannot hide a change, and literals cannot fake a comment
        'block_comment_between_tokens': add(50, 'CREATE OR REPLACE /* x */ FUNCTION api.old_b() RETURNS int AS $$ SELECT 2 $$;'),
        'line_comment_between_tokens': add(50, 'CREATE OR REPLACE --x\n FUNCTION api.old_b() RETURNS int AS $$ SELECT 2 $$;'),
        'comment_between_schema_dot': add(50, 'CREATE OR REPLACE FUNCTION api/**/.old_b() RETURNS int AS $$ SELECT 2 $$;'),
        'nested_block_comment': add(50, 'ALTER /* a /* b */ c */ FUNCTION api.old_b() OWNER TO x;'),
        'dash_in_literal_then_change': add(50, "SELECT '--';\nALTER FUNCTION api.e_fn(text,uuid) OWNER TO x;"),
        'block_comment_in_dollar_string': add(50, 'SELECT $x$ /* $x$;\nALTER FUNCTION api.e_fn(text,uuid) OWNER TO x;\nSELECT $x$ */ $x$;'),
        'escape_string_quote': add(50, "SELECT E'\\' --';\nALTER FUNCTION api.e_fn(text,uuid) OWNER TO x;"),
        'quoted_dot_ident': add(50, 'ALTER FUNCTION "api"."Weird.Name"() OWNER TO x;'),
        'unicode_escape_ident': add(50, 'CREATE OR REPLACE FUNCTION api.U&"old\\005f_b"() RETURNS int AS $$ SELECT 2 $$;'),
        'security_label': add(50, "SECURITY LABEL ON FUNCTION api.old_b() IS 'x';"),
        'rename_away': add(50, 'ALTER FUNCTION api.old_b() RENAME TO old_b_gone;'),
        'rename_own_into_other': add(50, 'ALTER FUNCTION api.b_new() RENAME TO e_fn;'),
        'set_schema_away': add(50, 'ALTER FUNCTION api.old_b() SET SCHEMA org;'),
        'alter_extension_add': add(50, 'ALTER EXTENSION pgcrypto ADD FUNCTION api.b_new();'),
        'drop_schema_cascade': add(50, 'DROP SCHEMA org CASCADE;'),
        'drop_type_cascade': add(50, 'DROP TYPE org.kind CASCADE;'),
        'drop_owned': add(50, 'DROP OWNED BY c10_definer;'),
        'reassign_owned': add(50, 'REASSIGN OWNED BY c10_definer TO postgres;'),
        'alter_default_privileges': add(50, 'ALTER DEFAULT PRIVILEGES IN SCHEMA api GRANT EXECUTE ON FUNCTIONS TO c10_app;'),
        'update_pg_proc': add(50, "UPDATE pg_catalog.pg_proc SET prosrc='SELECT 2' WHERE proname='old_b';"),
        'rename_schema': add(50, 'ALTER SCHEMA api RENAME TO api_old;'),
        # round-2 review M1 (2026-12-08): an event trigger in one slice changes functions that later migrations create
        'event_trigger': add(50, 'CREATE EVENT TRIGGER harden ON ddl_command_end EXECUTE FUNCTION api.b_new();'),
        'event_trigger_alter': add(50, 'ALTER EVENT TRIGGER harden ENABLE ALWAYS;'),
        'event_trigger_dynamic': add(50, "DO $$ BEGIN EXECUTE 'CREATE EVENT TRIGGER harden ON ddl_command_end EXECUTE FUNCTION api.b_new()'; END $$;"),
    }
    accepted = {
        'own_list': add(50, 'REVOKE ALL ON FUNCTION api.b_new(), org.b_two(int) FROM PUBLIC;'),
        'rename_own_to_fresh': add(50, 'ALTER FUNCTION org.b_two(int) RENAME TO b_three;'),
        'call_other_slice_function': add(50, 'SELECT api.e_fn(null, null);\nCREATE TRIGGER t BEFORE INSERT ON org.x FOR EACH ROW EXECUTE FUNCTION api.e_fn();'),
        'fk_on_delete_cascade': add(50, 'ALTER TABLE org.x ADD CONSTRAINT x_fk FOREIGN KEY (a) REFERENCES org.y(a) ON DELETE CASCADE;'),
        'comment_text_names_other': add(50, "COMMENT ON FUNCTION api.b_new() IS 'unlike ALTER FUNCTION api.old_b this one is pure';"),
    }
    gov_refused = {
        'two_owners': lambda k: k['may_replace']['B'].append('api.old_a'),
        'listed_missing': lambda k: k['may_replace']['B'].append('api.nowhere'),
        'listed_not_earlier': lambda k: k['may_replace']['D'].append('aud.d_new'),
        'not_normalized': lambda k: k['may_replace']['B'].append('API.Old_B'),
        'unknown_slice': lambda k: k['may_replace'].__setitem__('Z', []),
        'bad_key': lambda k: k['migrations'].__setitem__('48', 'A'),
        'slice_twice': lambda k: k['migrations'].__setitem__('055', 'B'),
        'section_missing': lambda k: k.clear(),
        'not_a_list': lambda k: k['may_replace'].__setitem__('B', 'api.old_b'),
    }
    # Lead amendment 2026-12-08 (slice F, FND-B02-20): a function may pass from an earlier slice to a later one only through an explicit
    # handover entry, after the earlier slice merged; without the entry, two owners stay refused.
    def handover(frm, to, name='api.old_a', reason='E merged first; F needs it for FND-B02-20'):
        def edit(k):
            if name not in k['may_replace'][to]:
                k['may_replace'][to].append(name)
            k['handover'] = {name: {'from': frm, 'to': to, 'reason': reason}}
        return edit
    replace_old_a_in_050 = add(50, 'CREATE OR REPLACE FUNCTION api.old_a() RETURNS int AS $$ SELECT 3 $$;')
    # B03 held work HW1: a chain D -> B -> E, each step after the previous slice; every slice on it lists the function, each once
    def chain(*steps, name='api.old_a', listed=None):
        def edit(k):
            for s in (listed if listed is not None else [t for _, t in steps]):
                if name not in k['may_replace'][s]:
                    k['may_replace'][s].append(name)
            k['handover'] = {name: [{'from': f, 'to': t, 'reason': 'HW1 chain step %s -> %s' % (f, t)} for f, t in steps]}
        return edit
    replace_old_a_in_050_052 = lambda m: (replace_old_a_in_050(m), add(52, 'CREATE OR REPLACE FUNCTION api.old_a() RETURNS int AS $$ SELECT 4 $$;')(m))
    handover_accepted = {'handover_d_to_b': (replace_old_a_in_050, handover('D', 'B')),
                         'handover_chain_d_b_e': (replace_old_a_in_050_052, chain(('D', 'B'), ('B', 'E')))}
    handover_refused = {
        # both B and D list the function, so only the slice order refuses a later-to-earlier entry (review F round 1, M1)
        'handover_backward': (replace_old_a_in_050, lambda k: (k['may_replace']['B'].append('api.old_a'), handover('B', 'D')(k))),
        # three slices list the function and the entry names two of them: still refused (a handover has exactly two owners)
        'handover_three_owners': (replace_old_a_in_050, lambda k: (handover('D', 'B')(k), k['may_replace']['E'].append('api.old_a'))),
        'handover_unlisted_from': (replace_old_a_in_050, handover('E', 'B')),
        'handover_no_reason': (replace_old_a_in_050, handover('D', 'B', reason='')),
        'handover_unknown_slice': (replace_old_a_in_050, lambda k: (handover('D', 'B')(k), k['handover']['api.old_a'].__setitem__('to', 'Z'))),
        'handover_not_listed_to': (replace_old_a_in_050, lambda k: k.__setitem__('handover', {'api.old_a': {'from': 'D', 'to': 'B', 'reason': 'x'}})),
        'handover_extra_key': (replace_old_a_in_050, lambda k: (handover('D', 'B')(k), k['handover']['api.old_a'].__setitem__('also', 'E'))),
        'handover_third_slice_touch': (add(52, 'CREATE OR REPLACE FUNCTION api.old_a() RETURNS int AS $$ SELECT 4 $$;'), handover('D', 'B')),
        # chains (HW1): broken, backward, a slice of the chain not listing it, a slice twice, a one-step list, a step without a reason
        'handover_chain_broken': (replace_old_a_in_050_052, chain(('D', 'B'), ('D', 'E'))),
        'handover_chain_backward': (replace_old_a_in_050_052, chain(('D', 'E'), ('E', 'B'))),
        'handover_chain_unlisted_slice': (replace_old_a_in_050_052, chain(('D', 'B'), ('B', 'E'), listed=['B'])),
        'handover_chain_repeat': (replace_old_a_in_050_052, chain(('D', 'B'), ('B', 'D'))),
        'handover_chain_one_step_list': (replace_old_a_in_050, chain(('D', 'B'))),
        'handover_chain_step_no_reason': (replace_old_a_in_050_052, lambda k: (chain(('D', 'B'), ('B', 'E'))(k), k['handover']['api.old_a'][1].__setitem__('reason', ' '))),
    }
    bad = [k for k, e in refused.items() if run(mig_edit=e) is not False]
    bad += [k for k, e in gov_refused.items() if run(gov_edit=e) is not False]
    bad += [k for k, (m, g) in handover_refused.items() if run(mig_edit=m, gov_edit=g) is not False]
    wrong += [k for k, e in accepted.items() if run(mig_edit=e) is not True]
    wrong += [k for k, (m, g) in handover_accepted.items() if run(mig_edit=m, gov_edit=g) is not True]
    if bad or wrong:
        raise ValueError('K-3 self-test: check accepted ' + (', '.join(bad) or 'nothing') + ('; refused valid ' + ', '.join(wrong) if wrong else ''))
    return True


def check_no_run_generated_ids(text=None):
    """A suite creates its ids with randomUUID() on every run: a gate that pins one fails every real run (slice D review, M1).
    Refuse any UUID literal in this gate's own source, in any letter case."""
    import re
    from pathlib import Path
    src = Path(__file__).read_text(encoding='utf-8') if text is None else text
    hits = re.findall(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', src, re.I)
    if hits:
        raise ValueError('a gate pins a run-generated id: ' + ', '.join(sorted(set(hits))[:5]))
    return True


_SUPPORT_CHECKED = set()


def validate(receipt):
    check_no_run_generated_ids()
    gov = _governance()
    from pathlib import Path
    migs = {int(m.name[:3]): m.read_text(encoding='utf-8') for m in (Path(__file__).resolve().parents[1] / 'migrations').glob('[0-9][0-9][0-9]_*.sql')}
    check_function_ownership(gov, migs)
    _k3_self_test()
    names = [m.name for m in (Path(__file__).resolve().parents[1] / 'migrations').glob('[0-9][0-9][0-9]_*.sql')]
    _function_ownership_self_test(gov, names)
    check_function_ownership_receipt(receipt.get('function_ownership'), gov, names)
    check_downstream_preconditions(gov)
    _dap_self_test(gov)
    support = _repo_support_inputs()
    # The support check and its self-test read only the committed repository, never the receipt: run them once per
    # process for the same repository content (the key covers the register, every migration text and the Master
    # table set); any change of content runs them again. Without this every receipt test repeats ~10 s of work.
    import hashlib
    key = hashlib.sha256(json.dumps([support[0], sorted(support[1].items()), sorted(support[2])],
                                    sort_keys=True, ensure_ascii=True).encode('utf-8')).hexdigest()
    if key not in _SUPPORT_CHECKED:
        check_support_tables(*support)
        _support_self_test(*support)
        _SUPPORT_CHECKED.add(key)
    for gate, spec in SPEC.items():
        entry = receipt.get(gate)
        if not isinstance(entry, dict) or not entry:
            raise ValueError('B02 gate missing from PostgreSQL receipt: ' + gate)
        if spec.get('whole'):  # a section checked as one object (cross-key rules), fail-closed
            spec['whole'](entry, gate)
            continue
        expected = set(spec['pass']) | set(spec['other'])
        if set(entry) != expected:
            raise ValueError(f'{gate}: scenario set differs; missing {sorted(expected - set(entry))} unexpected {sorted(set(entry) - expected)}')
        for name in spec['pass']:
            if entry[name] != PASS:
                raise ValueError(f'{gate}.{name} is not pass: {entry[name]!r}')
        for name, check in spec['other'].items():
            check(entry[name], gate)
    return True
