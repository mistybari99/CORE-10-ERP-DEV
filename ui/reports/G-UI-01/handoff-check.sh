set -eu
root="$PWD"
dest=$(mktemp -d /workspace/work/verify-XXXXXXXX)
echo "$dest"
git checkout-index --all --prefix="$dest/"
cd "$dest"
ln -s "$root/node_modules" node_modules
for patch in ui/handoff/UI-F1/runtime-bind.patch ui/handoff/UI-002/tests-postgres.py.patch ui/handoff/UI-002/workspace-locales.json.patch; do
  git apply --check "$patch"
  git apply "$patch"
  echo "applied $patch"
done
cp web/workspace-locales.json ../patched.json
python3 ui/tools/workspace_locales.py
cmp ../patched.json web/workspace-locales.json
echo 'generated and patched bundles identical'
python3 - <<'PY'
from pathlib import Path
import ast,re,json
source=Path('tests/postgres.py').read_text()
ast.parse(source)
suites=re.findall(r"\('([a-z0-9_]+)', (?:'node'|sys.executable), '(ui/tests/[^']+)'\)",source)
assert len(suites)==26 and all(Path(p).is_file() for _,p in suites)
print('26 UI runner entries found, all paths exist')
d=json.load(open('ui/reports/COVERAGE.json'))
ops={s['op']:s for s in d['ops']}
assert not any((s['database_function'] or '').startswith('api._') for s in d['ops'])
for op in ('my_requests','withdraw_request','expire_request','review_return','review_acknowledge','resolve_effective_configuration'):
    s=ops[op]
    print(op,s['database_function'],s['screens'],s['screenshots'])
    assert s['covered'] and s['database_function']
PY
node ui/tools/coverage.mjs --check
export npm_config_offline=true npm_config_update_notifier=false
npm run typecheck
npm test
