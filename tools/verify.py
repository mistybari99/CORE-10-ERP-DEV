"""Reproduce B01 from its pinned toolchain. Stop at the first failed check."""
from pathlib import Path
import json, subprocess, sys
root=Path(__file__).resolve().parents[1]
def version(args):
    return subprocess.check_output(args,text=True,cwd=root).strip()
if version(['node','--version'])!='v24.22.3' or version(['npm','--version'])!='11.19.1':
    raise SystemExit('B01 requires the pinned Node/npm toolchain')
for command in [
    ['npm','run','typecheck'],['npm','test'],[sys.executable,'tests/postgres.py'],
    [sys.executable,'tests/browser.py'],[sys.executable,'tools/scan.py','--self-test'],
    [sys.executable,'tools/scan.py','--commit','HEAD']]:
    print('Running '+' '.join(command),flush=True)
    if command[1:] == ['tests/postgres.py']:
        result = subprocess.run(command, cwd=root, stdout=subprocess.PIPE, text=True)
        print(result.stdout, end='', flush=True)
        result.check_returncode()
        receipt = json.loads(result.stdout)
        if not isinstance(receipt, dict):
            raise ValueError('PostgreSQL must emit one JSON receipt object')
        # B02 candidate gates: the real-database review and owned-provisioning suites must report every scenario as pass.
        for gate in ('native_review_postgres', 'owned_provisioning_postgres', 'approval_state_postgres'):
            scenarios = receipt.get(gate)
            if not isinstance(scenarios, dict) or not scenarios:
                raise ValueError('B02 gate missing from PostgreSQL receipt: ' + gate)
            failed = [k for k, v in scenarios.items() if isinstance(v, str) and v != 'pass']
            if failed:
                raise ValueError('B02 gate scenarios not passing: ' + gate + ' ' + ','.join(failed))
    else:
        subprocess.run(command,cwd=root,check=True)
