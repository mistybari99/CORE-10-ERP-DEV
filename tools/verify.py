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
        # B02 candidate gates: every required scenario, negative-code set, route result and restored FK count is validated by name.
        sys.path.insert(0, str(root / 'tools'))
        import b02_gates
        b02_gates.validate(receipt)
        subprocess.run([sys.executable, '-m', 'unittest', 'tests.test_b02_gates'], cwd=root, check=True)
    else:
        subprocess.run(command,cwd=root,check=True)
