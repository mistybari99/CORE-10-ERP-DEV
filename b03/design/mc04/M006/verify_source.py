"""Verify private R02 inputs locally. Only identifiers, hashes and counts leave the input directory."""
import hashlib
import json
from pathlib import Path
import sys


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return digest(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode())


def read(label, expected):
    [path] = Path(sys.argv[1]).rglob('CORE10_R02_' + label + '.json')
    raw = path.read_bytes()
    if digest(raw) != expected:
        raise ValueError('source digest mismatch: ' + label)
    print(label, len(raw), expected)
    return json.loads(raw)


def check():
    packet = read('BLOCKER_SOURCE_CATCHUP', 'b0eab6f562092c7fa90f0ba69d15ac6da37025063e6cbdaddbc7714a90b60cf7')
    root = read('CURRENT_SELECTION', '8f0e3d24c3e3dc5ad2e861f62dc806a12f127ae40e4d1033f252fe88a7f7012c')
    flows = read('03_ALL_32_WORKFLOW_PACKAGE_CONTRACTS', '82ddaf9595dade8d034862ddafc70bed77825d2a1b22aec1f83f428ecc0f6137')
    members = {Path(r['member']).stem: r['sha256'] for r in root['normative_members']}
    native, stores, consumers = (read(k, members[k]) for k in [
        '17_EFFECTIVE_NATIVE_CONTRACTS', '18_EFFECTIVE_STORAGE_AND_DEFINITIONS', '19_EFFECTIVE_CONSUMER_BINDINGS'])
    assert not packet['unresolved_source_acceptance_or_engineering_ids']
    key = ('ChangeGroup', '0.4-semantic-audit-candidate', 'B02')

    def same(r):
        return (r['command'], r.get('wire_version', r.get('version')), r['package']) == key

    [row] = [r for r in packet['rows'] if same(r['assignment'])]
    assert row['assignment_index'] == 15
    [ux] = [r['ux_routing'] for r in packet['rows'] if same(r['ux_routing'])]
    [selected] = [r for r in packet['selected_07E36R_assignment_rows'] if same(r)]
    cmd, assignment = row['original_command_candidate'], row['assignment']
    assert canonical(cmd) == selected['07e36r_selected_command_sha256']
    assert cmd['contract_version'] == key[1] and cmd['result_state'] == 'RECORDED' and cmd['effects'] == 'none'
    for part, fields in [('request', {'business_id','group_id','effective_from','operation'}),
                         ('result', {'group_membership_id'})]:
        schema = cmd[part+'_schema']
        assert set(schema['required']) == set(schema['properties']) == fields and not schema['additionalProperties']
        assert canonical(schema) == selected['07e36r_'+part+'_sha256'] == assignment[part+'_sha256']
        print(part, canonical(schema))
    assert cmd['request_schema']['properties']['operation']['enum'] == ['ADD', 'END']
    [eng] = [x for x in packet['engineering_only_acceptance_rows'] if x['command'] == key[0]]
    assert eng['test_id'] == 'P03-ENG-03' and eng['request_sha256'] == assignment['request_sha256']
    assert eng['design_version'] == key[1] and eng['positive_oracle'] and eng['negative_oracle']
    tests = {x['test_id'] for x in packet['test_architecture_all_32'] if x['expected_oracle']}
    clauses = {x['id'] for x in packet['dod_register'] if x['exact_owner_clause']}
    for r in [assignment, selected]:
        assert r['engineering_acceptance_ids'] == [eng['test_id']] and not r['source_acceptance_ids']
        assert set(r['prioritized_test_types'] + r['remaining_test_types_require_explicit_applicability_review']) == tests
        assert set(r['dod_clause_ids']) == clauses
    assert set(ux['tests']) == {x['id'] for x in packet['ux_tests'] if x['expected']}
    assert (len(tests), len(clauses), len(ux['tests'])) == (32,25,10)
    [flow] = [f for f in flows if f['workflow'] == 'WF-GROUP']
    [binding] = [f for f in consumers['workflow_bindings'] if f['workflow'] == 'WF-GROUP']
    actions = flow['current_action_bindings']
    assert binding['original_actions'] == actions and binding['runtime'] == 'NOT_RUN'
    assert [r['action'] for r in actions] == ['ChangeGroup','DefineConsolidationPerimeter',
        'MatchIntercompany','GenerateConsolidatedClose','ReadScopedProjection']
    assert (actions[0]['action'],actions[0]['version'],actions[0]['package']) == key
    assert actions[0]['route_status'] == 'DESIGN_ONLY'
    assert 'ChangeGroup' not in json.dumps([root['selected_actions'], native['branches']])
    assert all(word not in json.dumps(stores) for word in ['reporting_group','group_membership'])
    print('PASS C15', *key, canonical(cmd))
    print('PASS WF-GROUP binding, P03-ENG-03, 0 source IDs, 32 test types, 25 DoD, 10 UX')
    print('DESIGN_ONLY | exact group genesis, kind policy and native version owner unresolved')


if __name__ == '__main__':
    if not __debug__ or len(sys.argv) != 2:
        sys.exit('usage: python3 -B verify_source.py <private packet directory>')
    check()
