import copy, json, sys, unittest
from pathlib import Path
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'tools'))
import b02_gates
VALID = json.loads((root / 'tests/fixtures/b02_receipt_valid.json').read_text())

def mutate(fn):
    r = copy.deepcopy(VALID); fn(r); return r

class Gates(unittest.TestCase):
    def test_valid_receipt_passes(self):
        self.assertTrue(b02_gates.validate(VALID))
    def rejects(self, fn):
        with self.assertRaises(ValueError): b02_gates.validate(mutate(fn))
    def test_missing_gate(self): self.rejects(lambda r: r.pop('approval_state_postgres'))
    def test_failed_scenario(self): self.rejects(lambda r: r['native_review_postgres'].__setitem__('tenant_isolation', 'fail'))
    def test_dropped_scenario(self): self.rejects(lambda r: r['owned_provisioning_postgres'].pop('approval_negatives'))
    def test_unlisted_scenario(self): self.rejects(lambda r: r['native_review_postgres'].__setitem__('surprise', 'pass'))
    def test_restore_as_string(self): self.rejects(lambda r: r['approval_state_postgres'].__setitem__('restore', 'restored'))
    def test_unvalidated_fk(self): self.rejects(lambda r: r['owned_provisioning_postgres']['restore'].__setitem__('fk_unvalidated_over_total', '5/160'))
    def test_fk_count_shrunk(self): self.rejects(lambda r: r['owned_provisioning_postgres']['restore'].__setitem__('fk_unvalidated_over_total', '0/12'))
    def test_wrong_negative_code(self): self.rejects(lambda r: r['approval_state_postgres']['settings_negatives'].__setitem__('update', '00000'))
    def test_missing_negative(self): self.rejects(lambda r: r['approval_state_postgres']['origination_negatives'].pop('regress'))
    def test_route_result_changed(self): self.rejects(lambda r: r['approval_state_postgres']['http_route'].__setitem__('forged', 200))
    def test_policy_created_flag(self): self.rejects(lambda r: r['approval_state_postgres'].__setitem__('no_policy_or_authority_created', False))
    def test_dict_scenario_not_ignored(self): self.rejects(lambda r: r['owned_provisioning_postgres'].__setitem__('rejection_reasons', {'conflicting_replay': 'ok'}))
    def test_genesis_missing_independence_case(self): self.rejects(lambda r: r['genesis_route_postgres']['review_independence'].pop('requester_self_approval'))
    def test_genesis_wrong_code(self): self.rejects(lambda r: r['genesis_route_postgres']['review_independence'].__setitem__('intent_actor_review', '00000'))
    def test_genesis_quorum_flag(self): self.rejects(lambda r: r['genesis_route_postgres']['stage_quorum'].__setitem__('two_of_two', False))
    def test_genesis_hold_control(self): self.rejects(lambda r: r['genesis_route_postgres'].__setitem__('production_hold_still_fails_closed', False))
    def test_genesis_restore_unvalidated(self): self.rejects(lambda r: r['genesis_route_postgres']['restore'].__setitem__('fk_unvalidated_over_total', '1/175'))
    def test_genesis_after_use_available(self): self.rejects(lambda r: r['genesis_route_postgres']['after_genesis'].__setitem__('new_route_for_same_scope_family', None))
    def test_trust_synthetic_resolved(self): self.rejects(lambda r: r['trust_anchor_postgres']['synthetic_never_operational'].__setitem__('operational_service_resolves', {'k': 1}))
    def test_trust_tampered_intent_accepted(self): self.rejects(lambda r: r['trust_anchor_postgres']['signed_intent'].__setitem__('tampered_definition', {'ok': True}))
    def test_trust_missing_independence(self): self.rejects(lambda r: r['trust_anchor_postgres']['verification_independence'].pop('by_enroller'))
    def test_trust_revoked_still_valid(self): self.rejects(lambda r: r['trust_anchor_postgres']['revocation'].__setitem__('intent_after_revocation', {'ok': 1}))
    def test_trust_rotation_old_key_valid(self): self.rejects(lambda r: r['trust_anchor_postgres']['rotation'].__setitem__('old_key_intent_after_rotation', {'ok': 1}))
    def test_trust_refusal_marker_pass(self): self.rejects(lambda r: r['trust_anchor_postgres']['input_hygiene'].__setitem__('private_pem', 'pass'))
    def test_trust_tamper_flag(self): self.rejects(lambda r: r['trust_anchor_postgres'].__setitem__('tamper_detected', False))
    def test_lifecycle_unknown_action_accepted(self): self.rejects(lambda r: r['lifecycle_postgres']['fail_closed'].__setitem__('unknown_action_request', '23514'))
    def test_lifecycle_second_definition_succeeded(self): self.rejects(lambda r: r['lifecycle_postgres']['definition_negatives'].__setitem__('second_definition_same_approval', 'pass'))
    def test_lifecycle_concurrency_duplicate(self): self.rejects(lambda r: r['lifecycle_postgres']['concurrency'].__setitem__('duplicate_definitions_registered', 2))
    def test_lifecycle_missing_scenario(self): self.rejects(lambda r: r['lifecycle_postgres']['publication_negatives'].pop('other_proof'))
    def test_lifecycle_self_approval_passed(self): self.rejects(lambda r: r['lifecycle_postgres']['review_negatives'].__setitem__('requester_self_approval', None))
    def test_lifecycle_partial_not_resumed(self): self.rejects(lambda r: r['lifecycle_postgres']['partial_genesis'].__setitem__('resumed_and_published', False))
    def test_lifecycle_restore_unvalidated(self): self.rejects(lambda r: r['lifecycle_postgres']['restore'].__setitem__('fk_unvalidated_over_total', '3/190'))
    def test_lifecycle_gate_absent(self): self.rejects(lambda r: r.pop('lifecycle_postgres'))
    def test_gcoord_tampered_accepted(self): self.rejects(lambda r: r['genesis_coordinator_postgres']['negatives'].__setitem__('tampered_definition', 'ok'))
    def test_gcoord_replay_succeeded(self): self.rejects(lambda r: r['genesis_coordinator_postgres']['replay_and_duplicate'].__setitem__('replay', None))
    def test_gcoord_deny_ignored(self): self.rejects(lambda r: r['genesis_coordinator_postgres']['authority'].pop('deny_overrides_allow'))
    def test_gcoord_gate_absent(self): self.rejects(lambda r: r.pop('genesis_coordinator_postgres'))

if __name__ == '__main__': unittest.main()
