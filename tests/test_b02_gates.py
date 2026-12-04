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

if __name__ == '__main__': unittest.main()
