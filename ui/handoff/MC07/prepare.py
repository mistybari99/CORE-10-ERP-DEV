"""Reconstruct the tested, disposable numbered UI candidate. Never writes to a checkout."""
from hashlib import sha256
from pathlib import Path
import io
import subprocess as sp
import sys
import tarfile

LANE = '240a588cf4b9e3258be822daf6a3756a7ec92feb'
NUMBERED = '1b537f47cbf46216a9ff4afc537182d8703d0032'
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def git(*args):
    return sp.check_output(['git', *args], cwd=ROOT)


def merged(name, old, lane, target, scratch):
    # Three-way file comparison only. Leave #90's P1 rules intact. Fail if conflict shapes drift.
    for path, content in [('base', old), ('candidate', lane)]:
        (scratch / path).write_bytes(content)
    result = sp.run(['git', 'merge-file', '--diff3', '-p', '-L', 'numbered', '-L', 'workspace', '-L', 'candidate',
                     target, scratch / 'base', scratch / 'candidate'], stdout=sp.PIPE)
    if not 0 <= result.returncode <= 4:
        raise RuntimeError(name)
    return result.stdout


def prepare(out):
    import tempfile
    if out.exists() or out.is_relative_to(ROOT):
        raise ValueError('Choose a new directory outside the checkout')
    out.mkdir(mode=0o700)
    head = git('rev-parse', 'HEAD').decode().strip()
    with tarfile.open(fileobj=io.BytesIO(git('archive', NUMBERED))) as archive:
        archive.extractall(out, filter='data')
    paths = git('diff', '--name-only', LANE, head, '--', 'web', 'src', 'tests', 'ui/tools', 'ui/tests').decode().splitlines()
    pins = dict(line.split('  ', 1)[::-1] for line in (HERE / 'numbered.sha256').read_text().splitlines())
    if set(paths) | {'web/workspace-locales.json', 'ui/reports/COVERAGE.json'} != pins.keys():
        raise ValueError('Changed file set differs from the reviewed manifest')
    with tempfile.TemporaryDirectory() as tmp:
        for name in paths:
            target = out / name
            target.parent.mkdir(parents=True, exist_ok=True)
            candidate = git('show', head + ':' + name)
            if target.exists():
                base = git('show', LANE + ':' + name)
                if target.read_bytes() != base:
                    candidate = merged(name, base, candidate, target, Path(tmp))
            target.write_bytes(candidate)
    sp.run(['patch', '--batch', '--forward', '--fuzz=0', '-p1', '-i', HERE / 'reconcile.patch'], cwd=out, check=True)
    for command in ([sys.executable, '-B', 'ui/tools/workspace_locales.py'], ['node', 'ui/tools/coverage.mjs'],
                    ['node', 'ui/tools/coverage.mjs', '--check']):
        sp.run(command, cwd=out, check=True)
    for path, pin in pins.items():
        if sha256((out / path).read_bytes()).hexdigest() != pin:
            raise ValueError('Numbered output mismatch in ' + path)
    print(head, 'on', NUMBERED, len(pins), 'files verified')


if __name__ == '__main__':
    prepare(Path(sys.argv[1]).resolve())
