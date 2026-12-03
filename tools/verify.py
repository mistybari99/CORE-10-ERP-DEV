"""Reproduce B01 from its pinned toolchain. Stop at the first failed check."""
from pathlib import Path
import subprocess, sys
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
    subprocess.run(command,cwd=root,check=True)
