"""Check the TR-002A handoffs in a disposable, patched copy against a native run."""
import ast
import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path.cwd() / 'tools'))
import b02_gates


def check(path):
    raw = Path(path).read_text()
    runtime = json.JSONDecoder().raw_decode(raw[raw.index('\n{\n') + 1:])[0]
    assert runtime['b03_tr002a_postgres'] == 'pass' and runtime['failed'] == []
    cases = {k: v['status'] for k, v in runtime['tests'].items()}
    restore = json.JSONDecoder().raw_decode(raw[raw.index('\n{\n "tr002a_restore"') + 1:])[0]
    assert restore['tr002a_restore'] == 'pass' and restore['failed'] == []
    assert 'M009-restored' not in cases
    cases['M009-restored'] = restore['tests']['M009-restored']['status']
    assert cases['M009-restored'] == 'PASS'
    pending = {k: v['observed']['not_run_reentry'] for k, v in runtime['tests'].items()
               if v['status'] == 'NOT_RUN'}
    fixture = json.loads(Path('tests/fixtures/b02_receipt_valid.json').read_text())['b03_slices_postgres']
    assert cases == fixture['b03_tr002a_cases'] == b02_gates.B03_CASES['tr002a']
    assert pending == fixture['b03_tr002a_not_run'] and len(pending) == 4
    assert fixture['b03_tr001_cases']['MC04-TR001-04-positive'] == 'NOT_RUN'
    runner = ast.parse(Path('tests/postgres.py').read_text())
    suites = [ast.literal_eval(loop.iter) for loop in ast.walk(runner)
              if isinstance(loop, ast.For) and ast.unparse(loop.target) == '(b03_slice, b03_suite)']
    assert len(suites) == 1 and tuple(k for k, _ in suites[0]) == b02_gates.B03_SUITES
    assert suites[0][-1] == ('tr002a', 'tests/b03-tr002a-postgres.mjs')
    b02_gates._b03_slices(fixture, 'M009')
    print('PASS runner order, native statuses, fixture and four exact re-entry lists')
    for case in (k for k in cases if k.startswith('M009-')):
        probe = copy.deepcopy(fixture)
        del probe['b03_tr002a_cases'][case]
        try:
            b02_gates._b03_slices(probe, 'M009')
        except ValueError as error:
            assert 'b03_tr002a_' in str(error), error
            print('PASS rejected omission', case)
        else:
            raise AssertionError(case)
    for case in pending:
        for mutation in ('promote', 'drop', 'empty'):
            probe = copy.deepcopy(fixture)
            if mutation == 'promote':
                probe['b03_tr002a_cases'][case] = 'PASS'
                del probe['b03_tr002a_not_run'][case]
            elif mutation == 'drop':
                del probe['b03_tr002a_cases'][case]
                del probe['b03_tr002a_not_run'][case]
            else:
                probe['b03_tr002a_not_run'][case] = []
            try:
                b02_gates._b03_slices(probe, 'M009')
            except ValueError as error:
                assert 'b03_tr002a_' in str(error), error
                print('PASS rejected', mutation, case)
            else:
                raise AssertionError((case, mutation))


if __name__ == '__main__':
    check(sys.argv[1])
