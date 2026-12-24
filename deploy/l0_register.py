#!/usr/bin/env python3
"""Write the L0 registrations of one release train (Center H-21.33 (1)). C10-INTEGRATOR runs it; the builders send one entry per migration.

  l0_register.py number   <train.json>   rename the placeholder files to the next free numbers, in the order of the list
  l0_register.py register <train.json>   measure on PostgreSQL, compare with what the builder declared, then write every record

train.json: {"migrations": [{"file": "140_name.sql", "slice": "B04-E4-ISSUE",
                             "changes": ["api.function_of_an_earlier_migration"],
                             "handover": {"api.function_of_an_earlier_migration": "why, when an earlier slice already owns it"},
                             "foreign_keys": 7,          how many it adds; may be left out when it adds none
                             "suites": [{"key": "ei", "file": "tests/b04-eng-issue-postgres.mjs", "note": "what the suite proves",
                                         "cases": ["EI-01", "EI-02", "EI-09"], "not_run": ["EI-09"]}]}],
             "successors": [{"path": "tests/b03-s5-postgres.mjs", "required_by": "140_name.sql", "ruling_section": "...", "reason": "..."}],
             "console": {"ops": 78, "screens": 24}}      only when the train changes what the console lists

It never accepts a measured value on its own. It stops, and then writes nothing, when a function changes without being declared or a declared
one does not change, when a suite fails, when a case is missing, new or not run without being declared, when the foreign keys or the console
list differ from what is declared, and at an event trigger or a gap in the numbers.
It writes governance/B02.json (K-3), B03.json (new entries only), B04.json, the receipt fixture and the suite lists of tests/postgres.py,
tools/b02_gates.py and tests/test_b04_admission_record.py. It decides nothing about a suite that existed before: a changed pin there is a
"successors" entry with the builder's reason, and the fixture values of such a suite stay hand work. The usual gates still run afterwards.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib, json, os, re, subprocess, sys, time

ROOT = Path(__file__).resolve().parents[1]
NAME = re.compile(r'[0-9]{3}_[a-z0-9_]+\.sql')
FIXTURE, SUITES, GATES, RECORD = 'tests/fixtures/b02_receipt_valid.json', 'tests/postgres.py', 'tools/b02_gates.py', 'tests/test_b04_admission_record.py'


class Refused(Exception): pass


def need(ok, *why):
    if not ok: raise Refused(' '.join(str(w) for w in why))


def read_train(path):
    train = json.loads(Path(path).read_text(encoding='utf-8'))
    need(isinstance(train, dict) and set(train) <= {'migrations', 'successors', 'console'} and train.get('migrations'), 'the list needs "migrations" and may have "successors" and "console"')
    for m in train['migrations']:
        need(set(m) <= {'file', 'slice', 'changes', 'handover', 'foreign_keys', 'suites'} and NAME.fullmatch(m.get('file', '')) and re.fullmatch(r'[A-Z0-9-]+', m.get('slice', '')), 'migration entry', m)
        for s in m.get('suites', []):
            need(set(s) <= {'key', 'file', 'note', 'cases', 'not_run'} and s.get('cases') and re.fullmatch(r'[a-z0-9]+', s.get('key', '')) and s.get('note') and "'" not in s.get('file', "'"), 'suite entry', s)
            need('\n' not in s['note'], 'a suite note is one line', s['key'])
    for a in train.get('successors', []):
        need(set(a) == {'path', 'required_by', 'ruling_section', 'reason'} and all(a.values()), 'successor entry', a)
        need(a['required_by'] in {m['file'] for m in train['migrations']}, 'a successor names a migration of this train', a['path'])
    files = [m['file'] for m in train['migrations']]
    need(len(files) == len(set(files)), 'a migration is listed twice')
    return train


def load(root, path): return json.loads((root / path).read_text(encoding='utf-8'))


def next_number(root): return max(int(n) for n in load(root, 'governance/B02.json')['thread_contracts']['K-3']['migrations']) + 1


def number(root, path):
    train = read_train(path); first = next_number(root); new = {}
    for i, m in enumerate(train['migrations']):
        need((root / 'migrations' / m['file']).is_file(), 'no such file', m['file'])
        new[m['file']] = '%03d%s' % (first + i, m['file'][3:])
    taken = {f.name[:3] for f in (root / 'migrations').glob('*.sql') if f.name not in new}
    need(not taken & {n[:3] for n in new.values()}, 'number already in use', sorted(taken & {n[:3] for n in new.values()}))
    tracked = [p for p in subprocess.run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=root, check=True,
                                         capture_output=True, text=True).stdout.split('\0') if p and not (root / p).is_symlink()]
    for old in new: os.rename(root / 'migrations' / old, root / 'migrations' / (old + '.moving'))
    for old, now in new.items(): os.rename(root / 'migrations' / (old + '.moving'), root / 'migrations' / now)
    stems = {o[:-4]: n[:-4] for o, n in new.items() if o != n}
    pattern = re.compile('|'.join(re.escape(s) + r'(?![a-z0-9_])' for s in sorted(stems, key=len, reverse=True))) if stems else None
    left = []
    for p in tracked if stems else []:
        f = root / 'migrations' / new[p[11:]] if p.startswith('migrations/') and p[11:] in new else root / p
        try: text = f.read_text(encoding='utf-8')
        except (UnicodeDecodeError, FileNotFoundError): continue
        out = pattern.sub(lambda m: stems[m[0]], text)
        if out != text: f.write_text(out, encoding='utf-8')
        # The bare number means other things too, so it is only shown: whoever composes the train reads these lines.
        if f.parent.name == 'migrations' and f.name in new.values() or p.startswith(('tests/', 'ui/tests/', 'src/ops-')):
            for old in stems:
                left += [f'{f.relative_to(root)}:{i}: {l.strip()[:160]}' for i, l in enumerate(out.splitlines(), 1) if re.search(r'(?<![0-9A-Za-z.-])' + old[:3] + r'(?![0-9A-Za-z.%])', l)]
    text = Path(path).read_text(encoding='utf-8')
    if pattern: Path(path).write_text(pattern.sub(lambda m: stems[m[0]], text), encoding='utf-8')
    return {'renamed': new, 'read_by_hand': left}


def declared(root, train):
    """The K-3 map as it would be after this train, from the declarations only."""
    gov = load(root, 'governance/B02.json'); k3 = gov['thread_contracts']['K-3']; first = next_number(root)
    for i, m in enumerate(train['migrations']):
        need(m['file'][:3] == '%03d' % (first + i), 'expected number %03d' % (first + i), 'found', m['file'], '(run "number" first)')
        need((root / 'migrations' / m['file']).is_file(), 'no such file', m['file'])
        need(m['slice'] not in k3['migrations'].values(), 'slice name already used', m['slice'])
        k3['migrations'][m['file'][:3]] = m['slice']
        given = dict(m.get('handover', {}))
        for f in m.get('changes', []):
            owner = [s for s, names in k3['may_replace'].items() if f in names]
            if not owner: continue
            need(f in given, f, 'belongs to', owner, 'already: say why it moves to', m['slice'], 'in "handover"')
            steps = k3['handover'].get(f, []); steps = steps if isinstance(steps, list) else [steps]
            steps = steps + [{'from': steps[-1]['to'] if steps else owner[0], 'to': m['slice'], 'reason': given.pop(f)}]
            k3['handover'][f] = steps if len(steps) > 1 else steps[0]
        need(not given, m['file'], 'gives a handover that is not needed:', sorted(given))
        if m.get('changes'): k3['may_replace'][m['slice']] = sorted(m['changes'])
    extra = [f.name for f in (root / 'migrations').glob('*.sql') if int(f.name[:3]) >= first and f.name not in {m['file'] for m in train['migrations']}]
    need(not extra, 'migrations without an entry', sorted(extra))
    return gov


def check_functions(m, keys, wrong):
    need(not wrong, 'K-3:', '; '.join(wrong))
    unused = set(m.get('changes', [])) - {k.split('(', 1)[0] for k in keys}
    need(not unused, m['file'], 'declares functions it does not change:', sorted(unused))
    return keys


def check_suite(s, returncode, out, stderr):
    tests = out.get('tests') or {}; cases = {k: v.get('status') for k, v in sorted(tests.items())}
    need(returncode == 0 and out.get(f"b04_{s['key']}_postgres") == 'pass' and cases and set(cases.values()) <= {'PASS', 'NOT_RUN'}, s['file'], 'did not pass:',
         {k: v for k, v in cases.items() if v not in ('PASS', 'NOT_RUN')} or stderr.strip()[-800:])
    skipped = {k: (v.get('observed') or {}).get('not_run_reentry') for k, v in sorted(tests.items()) if v.get('status') == 'NOT_RUN'}
    need(sorted(skipped) == sorted(s.get('not_run', [])), s['file'], 'does not run', sorted(skipped), 'but declares', sorted(s.get('not_run', [])))
    need(sorted(cases) == sorted(s['cases']), s['file'], 'has the cases', sorted(cases), 'but declares', sorted(s['cases']))
    need(all(isinstance(v, list) and v for v in skipped.values()), s['file'], 'a case that does not run needs a named re-entry')
    return {'not_run': skipped, 'cases': cases}


CONSOLE = """import {CONSOLE_OPS,createWorkspaceConsoleRoute} from './src/workspace-console-route.ts';
import {OP_FUNCTIONS} from './src/workspace-console-postgres.ts';
const built=async()=>new Set(Object.keys(CONSOLE_OPS).filter(o=>(OP_FUNCTIONS[o]??[]).length)),id='00000000-0000-4000-8000-000000000000';
const {status,body}=await createWorkspaceConsoleRoute({visibility:'BUILT',built,builtFor:built})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'Bearer x',body:{tenant_id:id,scope_id:id}});
if(status!==200)throw new Error('the catalog answered '+status);
console.log(JSON.stringify({ops:Object.keys(body.ops).length,screens:Object.keys(body.screens).length}));"""


def console(root):
    """What the composed console lists. tests/runtime-compose.mjs proves the same two numbers on the running application."""
    r = subprocess.run(['node', '--experimental-strip-types', '--input-type=module', '-e', CONSOLE], cwd=root, capture_output=True, text=True)
    need(r.returncode == 0, 'the console list could not be read:', r.stderr.strip()[-600:]); return json.loads(r.stdout)


FOREIGN_KEYS = "SELECT count(*) FILTER (WHERE NOT convalidated)||'/'||count(*) FROM pg_constraint WHERE contype='f';"   # as fk_state in tests/postgres.py


@contextmanager
def server(pg):
    """One private PostgreSQL without a network: gives its socket folder and a function that runs SQL in it."""
    with TemporaryDirectory(prefix='core10-l0-') as tmp:
        sock = Path(tmp) / 'socket'; sock.mkdir()
        cid = pg.invoke([*pg.docker, 'run', '--pull=never', '--rm', '-d', '--network', 'none', '--mount', f'type=bind,src={sock},dst=/var/run/postgresql',
                         '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', pg.image, '-c', 'listen_addresses=']).stdout.strip()
        def psql(text, db='postgres'):
            r = subprocess.run([*pg.docker, 'exec', '-i', cid, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], input=text, capture_output=True, text=True, env=pg.env)
            need(r.returncode == 0, 'PostgreSQL refused:', r.stderr.strip()[-1500:]); return r.stdout.strip()
        try:
            for _ in range(160):
                if subprocess.run([*pg.docker, 'exec', cid, 'pg_isready', '-U', 'postgres'], capture_output=True, env=pg.env).returncode == 0 and \
                   pg.invoke([*pg.docker, 'exec', cid, 'cat', '/proc/1/comm']).stdout.strip() == 'postgres': break
                time.sleep(.25)
            else: need(False, 'PostgreSQL did not start')
            yield sock, psql
        finally: subprocess.run([*pg.docker, 'rm', '-f', cid], capture_output=True, env=pg.env)


def measure(root, train, gov):
    """Every new migration by itself on a clean database, and every new suite. Each has its own server: suites change roles and settings of the
    whole server, so two of them on one server disturb each other."""
    sys.path[:0] = [str(root / 'tests'), str(root / 'tools')]
    import b02_gates, postgres as pg
    sql = lambda name: (root / 'migrations' / name).read_text(encoding='utf-8')
    names = sorted(f.name for f in (root / 'migrations').glob('*.sql')); new = [m['file'] for m in train['migrations']]

    def functions():
        changed, keys_after = {}, []
        with server(pg) as (_, psql), TemporaryDirectory() as folder:
            def through(name):
                (Path(folder) / name).write_text(sql(name), encoding='utf-8'); return pg.migration_sql(Path(folder))
            for n in names:
                if n not in new: (Path(folder) / n).write_text(sql(n), encoding='utf-8')
            psql(pg.migration_sql(Path(folder)))
            before = json.loads(psql(pg.FUNCTION_SNAPSHOT)); keys_after.append(psql(FOREIGN_KEYS))
            for m in train['migrations']:
                psql(through(m['file'])); after = json.loads(psql(pg.FUNCTION_SNAPSHOT))
                keys, wrong = b02_gates.function_ownership_changes(gov, m['file'], before, after)
                changed[m['file']] = check_functions(m, keys, wrong); before = after; keys_after.append(psql(FOREIGN_KEYS))
        return changed, keys_after

    def suite(s):
        db = 'b04_' + s['key']
        with server(pg) as (sock, psql):
            psql(f'CREATE DATABASE {db}'); psql(pg.migration_sql(root / 'migrations'), db)
            r = subprocess.run(['node', str(root / s['file']), 'local', str(sock), db], capture_output=True, text=True, env={'PATH': os.environ['PATH'], 'PGPASSFILE': os.devnull})
        out = json.loads(r.stdout) if r.stdout.strip().startswith('{') else {}
        return s['key'], check_suite(s, r.returncode, out, r.stderr)

    with ThreadPoolExecutor(3) as pool:
        measured = pool.submit(functions); results = dict(pool.map(suite, [s for m in train['migrations'] for s in m.get('suites', [])]))
        return (*measured.result(), results, console(root))


def once(text, pattern, repl, what):
    out, n = re.subn(pattern, repl, text, flags=re.M)
    need(n == 1, what, 'found', n, 'times instead of once'); return out


def plan(root, train, gov, changed, keys_after, results, lists):
    """Every file as it will be; nothing is written here."""
    out = {'governance/B02.json': gov}
    b04 = load(root, 'governance/B04.json'); pending = b04['demo_and_preview']['preview_pending_migrations']; out['governance/B04.json'] = b04
    fixture = (root / FIXTURE).read_text(encoding='utf-8'); want = json.loads(fixture)
    suites_py, gates, record = ((root / p).read_text(encoding='utf-8') for p in (SUITES, GATES, RECORD))
    last = want['function_ownership']['checked_migrations'][-1]
    done = want['b04_slices_postgres']; last_key = [k for k in done if re.fullmatch(r'b04_[a-z0-9]+_cases', k)][-1]
    dump = lambda v, pad: json.dumps(v, indent=1, ensure_ascii=False).replace('\n', '\n' + ' ' * pad)
    for m in train['migrations']:
        name, keys = m['file'], changed[m['file']]
        need(name[:3] not in pending, name, 'is already in the pending list'); pending.append(name[:3])
        fixture = once(fixture, r'^( +)"%s"$' % re.escape(last), lambda x: x[0] + f',\n{x[1]}"{name}"', 'the last checked migration')
        fixture = once(fixture, r'^( +)"%s": (\[\]|\[\n(?: +".*\n)+ +\])$' % re.escape(last), lambda x: x[0] + f',\n{x[1]}"{name}": ' + dump(keys, len(x[1])), 'the last changed list')
        want['function_ownership']['checked_migrations'].append(name); want['function_ownership']['changed'][name] = keys; last = name
        for s in m.get('suites', []):
            k, r = s['key'], results[s['key']]; new = {f'b04_{k}_postgres': 'pass', f'b04_{k}_not_run': r['not_run'], f'b04_{k}_cases': r['cases']}
            need(not set(new) & set(done), 'suite key already used', k)
            fixture = once(fixture, r'^  "%s": \{\n(?:   .*\n)+  \}' % last_key, lambda x: x[0] + ''.join(f',\n  "{a}": ' + dump(b, 2) for a, b in new.items()), 'the last suite')
            done.update(new); last_key = f'b04_{k}_cases'
            suites_py = once(suites_py, r"^( +for b04_slice, b04_suite in tuple\(.*')\)\):$", lambda x: f"{x[1]}), ('{k}', '{s['file']}')):", 'the suite list of ' + SUITES)
            gates = once(gates, r"^(B04_SUITES = .*')(\)   # .*)$", lambda x: f"{x[1]}, '{k}'{x[2]}; {s['note']}", 'B04_SUITES')
            gates = once(gates, r'^(B04_CASES = \{.*\})\}$', lambda x: f'{x[1]}, "{k}": {json.dumps(r["cases"])}}}', 'B04_CASES')
            record = once(record, r"^( +def test_b04_suites_are_s1_to_s12_and_s7md.*')(\)\)  # .*)$", lambda x: f"{x[1]}, '{k}'{x[2]}; {name[:3]}: {k.upper()}", 'the suite test')
    pinned = want['runtime_compose']['workspace_console']; was = {k: pinned[k] for k in ('ops', 'screens')}
    need(lists == train.get('console', was), 'the console lists', lists, 'but the train declares', train.get('console', was))
    if lists != was:
        for k, n in lists.items():
            fixture = once(fixture, r'^(  "workspace_console": \{\n(?:   .*\n)*?   "%s": )%d(,?)$' % (k, was[k]), lambda x: f'{x[1]}{n}{x[2]}', 'the console count')
            gates = once(gates, r"^( +'workspace_console': .*'%s': )%d(,.*)$" % (k, was[k]), lambda x: f'{x[1]}{n}{x[2]}', 'the console count')
        gates = once(gates, r'\(%(ops)d ops on %(screens)d screens at' % was, lambda _: '(%(ops)d ops on %(screens)d screens at' % lists, 'the console comment')
        pinned.update(lists)
    total = want['b03_slices_postgres']['b03_exit_restore']; first = total['fk_unvalidated_over_total']; expected = [int(first[2:])]
    for m in train['migrations']: expected.append(expected[-1] + m.get('foreign_keys', 0))
    need(keys_after == [f'0/{n}' for n in expected], 'the foreign keys (not validated/all) before the train and after each migration are', keys_after, 'but the pin and the train say', expected)
    if keys_after[-1] != first:
        need(fixture.count(f'"{first}"') == 2, 'the foreign key total stands', fixture.count(f'"{first}"'), 'times in the fixture instead of twice')
        fixture = fixture.replace(f'"{first}"', f'"{keys_after[-1]}"')
        added = ''.join(f"; +{m['foreign_keys']} at {m['file'][:3]} ({m['slice']})" for m in train['migrations'] if m.get('foreign_keys'))
        gates = once(gates, r"^( 'fk_unvalidated_over_total': ')%s(',  # .*)$" % first, lambda x: f'{x[1]}{keys_after[-1]}{x[2]}{added}', 'the foreign key total')
        for block in (total, want['tenant_suspension_postgres']['restore']): block['fk_unvalidated_over_total'] = keys_after[-1]
    need(json.loads(fixture) == want and list(json.loads(fixture)['b04_slices_postgres']) == list(done), 'the fixture text and its content differ')
    if train.get('successors'):
        b03 = load(root, 'governance/B03.json'); entries = b03['successor_amendments']['entries']; out['governance/B03.json'] = b03
        for a in train['successors']:
            earlier = [e['sha256_after'] for e in entries if e['path'] == a['path']]
            now = hashlib.sha256((root / a['path']).read_bytes()).hexdigest()
            need(earlier, a['path'], 'has no earlier entry: write its first one by hand')
            need(earlier[-1] != now, a['path'], 'did not change')
            entries.append({'id': 'SA-%03d' % (int(entries[-1]['id'][3:]) + 1), 'path': a['path'], 'change': 'MODIFY', 'sha256_before': earlier[-1], 'sha256_after': now,
                            'required_by': 'migrations/' + a['required_by'], 'ruling_section': a['ruling_section'], 'reason': a['reason']})
    text = {p: json.dumps(v, indent=2, ensure_ascii=False) + '\n' for p, v in out.items()}
    for p in out: need(json.dumps(load(root, p), indent=2, ensure_ascii=False) + '\n' == (root / p).read_text(encoding='utf-8'), p, 'is not in its usual layout')
    return {**text, FIXTURE: fixture, SUITES: suites_py, GATES: gates, RECORD: record}


def register(root, path, measured=None):
    train = read_train(path); gov = declared(root, train)
    changed, keys_after, results, lists = measured(root, train, gov) if measured else measure(root, train, gov)
    files = plan(root, train, gov, changed, keys_after, results, lists)
    written = [p for p, t in files.items() if (root / p).read_text(encoding='utf-8') != t]
    for p in written: (root / p).write_text(files[p], encoding='utf-8')
    return {'written': written, 'changed': changed, 'cases': {k: len(v['cases']) for k, v in results.items()}}


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in ('number', 'register'): sys.exit(__doc__)
    try: print(json.dumps({'number': number, 'register': register}[sys.argv[1]](ROOT, sys.argv[2]), indent=1, ensure_ascii=False))
    except Refused as why: sys.exit(f'refused, nothing written: {why}')
