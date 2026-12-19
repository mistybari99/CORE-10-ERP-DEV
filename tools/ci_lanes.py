#!/usr/bin/env python3
"""Lane rules for the CI allow-list (card U4 #147; Center H-21.3 lanes, H-21.7 Owner yes E-118).

The verify job's allow-list admits new files of the H-21.3 lanes by path pattern (LANE_PATTERNS below, the same list as in
.github/workflows/b01.yml) instead of one entry per file. Admitting by pattern must not let anything slip past the suite, so
this check, run in the same job, refuses:
  1. a migration numbering that is not contiguous from 001, or two files with one number;
  2. a test file admitted by a lane pattern that no runner executes: tests/*.test.mjs run under `npm test`
     (tools/verify.py); every other lane test must be named in tests/postgres.py or tools/ci_part.py;
  3. a governance file admitted by a lane pattern that no gate or test reads (its name must appear in tests/, tools/ or
     deploy/ outside the file itself).
Nothing here admits a file the workflow's allow-list refuses; it only refuses more. Standard library only; reads git.
"""
import re, subprocess, sys
from pathlib import Path

LANE_PATTERNS = (
    r'migrations/[0-9]{3}_[a-z0-9_]+\.sql',
    r'tests/b04-(eng|pur|pay)-[a-z0-9-]+((\.test)?\.mjs|\.py)',
    r'tests/b05-[a-z0-9-]+((\.test)?\.mjs|\.py)',
    r'b05/design/[A-Za-z0-9_-]+\.(json|md)',
    r'tests/app-[a-z0-9-]+(\.test)?\.mjs',
    r'ui/tests/app_[a-z0-9_]+\.py',
    r'web/app(-[a-z0-9-]+)?\.(js|json|css)',
    r'web/(preview-registry|preview-locales|business-templates)\.json',
    r'tools/gen-[a-z0-9-]+\.mjs',
    r'src/ops-[a-z0-9-]+\.ts',
    r'governance/B[0-9]{2}(-[A-Za-z0-9-]+)?\.json',
)
LANE = re.compile('(?:' + '|'.join(LANE_PATTERNS) + ')')
TEST = re.compile(r'(tests/(b04-(eng|pur|pay)|b05|app)-[a-z0-9-]+((\.test)?\.mjs|\.py)|ui/tests/app_[a-z0-9_]+\.py)')
RUNNERS = ('tests/postgres.py', 'tools/ci_part.py')
READERS = ('tests', 'tools', 'deploy')
MIGRATION = re.compile(r'([0-9]{3})_[a-z0-9_]+\.sql')

def lane(path): return LANE.fullmatch(path) is not None

def migration_errors(names):
    errors, seen = [], {}
    for name in names:
        m = MIGRATION.fullmatch(name)
        if not m: continue
        n = int(m.group(1))
        if n in seen: errors.append(f'migration number {n:03d} used twice: {seen[n]} and {name}')
        seen[n] = name
    want = 1
    for n in sorted(seen):
        if n != want: errors.append(f'migration numbering gap: expected {want:03d}, found {n:03d}'); break
        want += 1
    return errors

def runner_errors(changed, runner_text):
    errors = []
    for path in changed:
        if not lane(path) or not TEST.fullmatch(path): continue
        if path.startswith('tests/') and path.endswith('.test.mjs') and '/' not in path[len('tests/'):]: continue  # npm test glob
        if path.startswith('tests/lib-') or Path(path).name.startswith('lib-'): continue
        if path not in runner_text and Path(path).name not in runner_text:
            errors.append(f'{path}: admitted by a lane pattern but no runner executes it (name it in {" or ".join(RUNNERS)}, or make it tests/*.test.mjs)')
    return errors

def governance_errors(changed, reader_text_of):
    errors = []
    for path in changed:
        if not path.startswith('governance/') or not lane(path): continue
        stem = Path(path).stem  # e.g. B05: gates load governance/{package}.json by package id
        if not reader_text_of(path, stem):
            errors.append(f'{path}: admitted by a lane pattern but no gate or test reads it (name it in {", ".join(READERS)})')
    return errors

def main(argv):
    if len(argv) != 2: raise SystemExit('usage: tools/ci_lanes.py <product-sha>')
    root = Path(__file__).resolve().parent.parent
    git = lambda *a: subprocess.run(['git', *a], cwd=root, check=True, capture_output=True, text=True).stdout
    changed = [p for p in git('diff', '--name-only', '--diff-filter=d', argv[1], 'HEAD').splitlines() if p]
    names = sorted(p.name for p in (root / 'migrations').iterdir() if p.is_file())
    runner_text = '\n'.join((root / r).read_text(encoding='utf-8') for r in RUNNERS if (root / r).exists())
    def reader_text_of(path, stem):
        for d in READERS:
            for f in (root / d).rglob('*'):
                if f.is_file() and f.suffix in ('.py', '.mjs', '.ts', '.js', '.sh') and f.relative_to(root).as_posix() != path:
                    try:
                        if stem in f.read_text(encoding='utf-8'): return True
                    except UnicodeDecodeError: pass
        return False
    errors = migration_errors(names) + runner_errors(changed, runner_text) + governance_errors(changed, reader_text_of)
    for e in errors: print('lane rule:', e)
    if errors: return 1
    print(f'lane rules: {len(changed)} changed files, {len(names)} migrations contiguous, every lane test and governance file is run or read')
    return 0

if __name__ == '__main__': sys.exit(main(sys.argv))
