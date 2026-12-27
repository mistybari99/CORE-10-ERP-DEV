"""B03 exit record: the MC04 combined ruling (CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11) section 1 scoped proofs.

Reads governance/B03.json and the migrations from the committed HEAD (git show HEAD:<path>), like tools/package_gate.py, and checks that
package_gate.exit.scoped_proofs carries every required proof and that the proofs agree with the repository:
  C014  every table created by migrations 058-064 is listed with its migration and line;
  C017  every function defined in migrations 058-064 is listed, and every table it writes directly;
  C022  every foreign key declared in migrations 058-064 is listed;
  C008  the 16 B03 commands and all 64 routed B03 acceptance IDs are present;
  evidence_manifest  the sha256 of each B03 suite file equals the file at HEAD and every case has PASS or NOT_RUN; the recorded run's inputs
                     equal the accepted exit commit, and after it HEAD only adds forward migrations (> 066) and evolves tests/postgres.py;
and that open_exit_blockers marks a scoped proof DELIVERED only when the proof is present, while the exit-head CI and the combined MC04
verification stay OPEN and package_exit / exit_receipt stay unset. Records only; admits nothing. Stdlib only.
"""
import ast
import builtins
import hashlib
import json
import re
import sys
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# MC04 final ruling 2026-12-11 (MC04-FINAL-B03EXIT-B04-20261211) section 2: the accepted B03 scoped technical exit
EXIT_COMMIT = '565850d628c1948a4f2056575c8f5cab0e181e8c'
EXIT_TREE = '8a6bbab951c5a046ed6137e9d2f7d25baf121ac0'
EXIT_CI_HEAD = 'a5ca4b87d98572dcb15584f68cb21452c955e11c'
FINAL_RULING = 'https://drive.google.com/file/d/1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI/view'
SLICES = ('058', '059', '060', '061', '062', '063', '064')
REQUIRED = ('C007', 'C008', 'C009_C016_C018', 'C014', 'C017', 'C022', 'no_loss_trace', 'fe_matrix', 'evidence_manifest')
# every B03 suite the strict receipt gate pins (tools/b02_gates.py B03_SUITES), not a second hand-kept list (exit review round 2)
sys.path.insert(0, str(ROOT / 'tools'))
import b02_gates as _gates  # noqa: E402
SUITES = tuple('tests/b03-%s-postgres.mjs' % k for k in _gates.B03_SUITES)
# The highest migration number of the accepted exit commit: after the exit only forward migrations above it are added (ruling section 4).
FORWARD_FROM = 66
COMMANDS = ('ApproveOpening', 'CaptureOccurrence', 'OpenEvidenceIntent', 'PublishConversion', 'PublishFormVersion', 'PublishMasterAttribute',
            'RegisterBarcode', 'RegisterEvidenceArtifact', 'RegisterIdentityCrosswalk', 'RegisterItem', 'RegisterParty', 'RegisterPartyContact',
            'ReplayEnvelope', 'ResolveDuplicate', 'RetireMasterIdentity', 'StageOpening')


def git(*args, binary=False):
    out = subprocess.run(['git', '-C', str(ROOT), *args], capture_output=True, check=True)
    return out.stdout if binary else out.stdout.decode('utf-8')


def head_file(path, binary=False):
    return git('show', 'HEAD:' + path, binary=binary)


def forward_input_problems(lines, amended=None):
    """The git diff --name-status lines (EXIT_COMMIT..HEAD, recorded-run inputs) that are not forward-only: allowed are an added migration
    NNN_name.sql numbered above FORWARD_FROM, a modified tests/postgres.py (which postgres_b03_problems then checks) and (Q04a) a B03 suite
    whose status equals the one its successor amendment chain records in `amended` ({path: 'M' | 'A'}, from amendment_view); every other
    change (an applied migration, a B03 suite without its entry, tests/lib-b03.mjs, a harness module, a rename, type change or delete, a
    malformed line) is returned."""
    amended = amended or {}
    bad = []
    for line in lines:
        if not line:
            continue
        status, *paths = line.split('\t')
        if not paths or not status.strip():
            bad.append(line)
            continue
        path = paths[-1]
        if status == 'M' and path == 'tests/postgres.py':
            continue
        if len(paths) == 1 and amended.get(path) == status:
            continue
        m = re.fullmatch(r'migrations/(\d{3})_[a-z0-9_]+\.sql', path)
        if status == 'A' and m and int(m.group(1)) > FORWARD_FROM:
            continue
        bad.append(line)
    return bad


# The test-side modules the B03 suites and tests/lib-b03.mjs import (b03_import_closure at EXIT_COMMIT): frozen with the recorded run. The
# product sources under src/ they import evolve with later packages and are re-proven by the B03 suites of each head's CI full suite.
B03_HARNESS = ('tests/b02-synthetic-harness.mjs', 'tests/lib-pg-fixtures.mjs', 'tests/lib-settings-flow.mjs', 'tests/lib-synthetic-root.mjs')
RUN_INPUTS = ('migrations', 'tests/postgres.py', 'tests/lib-b03.mjs', *B03_HARNESS)


# ---- Q04a: B03 successor amendments (CORE10_LEAD_INTEGRATION_PLAN_2026-12-12 section 8 item 6; MC04-FINAL-B03EXIT-B04-20261211 section 0:
# existing receipt history stays immutable, successors are appended; section 3 TR-08: evidence manifest of old and new source). The exit
# evidence manifest stays the record of EXIT_COMMIT. After it a B03 suite may change, a B03 held-work suite may be added, the B03 suite
# loop of tests/postgres.py may grow and statements may follow it directly ONLY as entries of governance/B03.json successor_amendments.
SUITE_PATH = re.compile(r'tests/b03-([a-z0-9]+)-postgres\.mjs')
FORWARD_MIGRATION = re.compile(r'migrations/(\d{3})_[a-z0-9_]+\.sql')
SHA256 = re.compile(r'[0-9a-f]{64}')
AMENDMENT_RULING_ID = 'MC04-FINAL-B03EXIT-B04-20261211'
REGISTER_KEYS = ['entries', 'exit_commit', 'rule', 'ruling', 'ruling_sections']
ENTRY_KEYS = {'MODIFY': {'id', 'path', 'change', 'sha256_before', 'sha256_after', 'required_by', 'ruling_section', 'reason'},
              'POSTGRES_SUCCESSOR': {'id', 'path', 'change', 'sha256_before', 'sha256_after', 'required_by', 'ruling_section', 'reason',
                                     'suite', 'statements', 'statements_sha256'}}
ENTRY_KEYS['ADD'] = ENTRY_KEYS['MODIFY']


def rev_file(rev, path):
    """The bytes of path at rev, or None if it is absent there."""
    r = subprocess.run(['git', '-C', str(ROOT), 'show', '%s:%s' % (rev, path)], capture_output=True)
    return r.stdout if r.returncode == 0 else None


def rev_sha256(rev, path):
    """sha256 of path at rev if it is a regular file there; None if absent; 'NOT_A_REGULAR_FILE' for a directory, link or submodule
    (git show prints a directory's listing, and node runs a directory's index.js: Q04a review round 1 S1)."""
    entry = git('ls-tree', rev, '--', path).strip()
    if not entry:
        return None
    if not entry.startswith('100644 blob ') or entry.split('\t', 1)[-1] != path:
        return 'NOT_A_REGULAR_FILE'
    return hashlib.sha256(rev_file(rev, path)).hexdigest()


def register_entries(rev):
    reg = json.loads(rev_file(rev, 'governance/B03.json') or b'{}').get('successor_amendments')
    return reg.get('entries') if isinstance(reg, dict) and isinstance(reg.get('entries'), list) else []


def has_register(rev):
    return 'successor_amendments' in json.loads(rev_file(rev, 'governance/B03.json') or b'{}')


def append_only_problems(rev):
    """The register is append-only across canonical history: the entries of every first-parent ancestor after the accepted exit that
    changed governance/B03.json are an unchanged prefix of rev's (Q04a review round 1 S1: an added suite and its entries are never
    taken back), and once an ancestor holds the register it is never removed (Q04a review round 2 F1). CI checks out the whole history
    (b01.yml fetch-depth 0)."""
    now, here = register_entries(rev), has_register(rev)
    head = git('rev-parse', rev).strip()
    bad = []
    for c in git('rev-list', '--first-parent', '%s..%s' % (EXIT_COMMIT, rev), '--', 'governance/B03.json').split():
        if c == head:
            continue
        before = register_entries(c)
        if now[:len(before)] != before:
            bad.append('successor_amendments: the entries recorded at %s are not an unchanged prefix of the entries at the head' % c[:12])
        if not here and has_register(c):
            bad.append('successor_amendments: the register recorded at %s is removed at the head' % c[:12])
    return bad


def rev_b03_suites(rev):
    """tools/b02_gates.py B03_SUITES at rev (one top-level literal assignment), or None."""
    data = rev_file(rev, 'tools/b02_gates.py')
    try:
        found = [n.value for n in ast.parse(data or b'').body if isinstance(n, ast.Assign) and [getattr(t, 'id', None) for t in n.targets] == ['B03_SUITES']]
        value = ast.literal_eval(found[-1]) if len(found) == 1 else None
    except (SyntaxError, ValueError):
        return None
    return value if isinstance(value, tuple) and all(isinstance(k, str) for k in value) else None


EXIT_SUITES = tuple('tests/b03-%s-postgres.mjs' % k for k in rev_b03_suites(EXIT_COMMIT))


def amendment_view(rev):
    """(problems, view) for governance/B03.json successor_amendments at rev. view: 'paths' {suite path: 'M' (exit suite changed) or 'A'
    (suite added)}, 'added' [(key, path)] in entry order, 'successors' [POSTGRES_SUCCESSOR entries] in order. No register means no
    amendment (the accepted exit commit has none); every entry is checked against the bytes at rev and at EXIT_COMMIT."""
    view = {'paths': {}, 'added': [], 'successors': []}
    doc = json.loads(rev_file(rev, 'governance/B03.json') or b'{}')
    reg = doc.get('successor_amendments')
    exit_keys = rev_b03_suites(EXIT_COMMIT)
    bad = append_only_problems(rev)
    if reg is None:
        suites = rev_b03_suites(rev)
        return bad + ([] if suites is not None and list(suites) == list(exit_keys) else
                      ['tools/b02_gates.py B03_SUITES differs from the accepted exit and there is no successor_amendments register']), view
    if not isinstance(reg, dict) or sorted(reg) != REGISTER_KEYS:
        return ['successor_amendments: keys must be exactly %s' % REGISTER_KEYS], view
    if reg['ruling'] != FINAL_RULING or reg['exit_commit'] != EXIT_COMMIT:
        bad.append('successor_amendments: ruling and exit_commit must be the final ruling and the accepted exit commit')
    if not isinstance(reg['entries'], list):
        return bad + ['successor_amendments: entries must be a list'], view
    chains = {}
    for i, e in enumerate(reg['entries']):
        where = 'successor_amendments entry %d' % (i + 1)
        change = e.get('change') if isinstance(e, dict) else None
        if not isinstance(change, str) or change not in ENTRY_KEYS or set(e) != ENTRY_KEYS[change]:
            bad.append('%s: unknown change or fields' % where)
            continue
        if e['id'] != 'SA-%03d' % (i + 1):
            bad.append('%s: id must be SA-%03d (append-only, in order)' % (where, i + 1))
        req = FORWARD_MIGRATION.fullmatch(e['required_by'] or '') if isinstance(e['required_by'], str) else None
        if not req or int(req.group(1)) <= FORWARD_FROM or rev_file(rev, e['required_by']) is None:
            bad.append('%s: required_by must be a forward migration (above %03d) present at the head' % (where, FORWARD_FROM))
        if not (isinstance(e['ruling_section'], str) and e['ruling_section'].startswith(AMENDMENT_RULING_ID + ' section ')):
            bad.append('%s: ruling_section must name a section of %s' % (where, AMENDMENT_RULING_ID))
        if not (isinstance(e['reason'], str) and e['reason'].strip()):
            bad.append('%s: no reason' % where)
        if change == 'POSTGRES_SUCCESSOR':
            if (e['path'] != 'tests/postgres.py' or e['sha256_before'] is not None or e['sha256_after'] is not None
                    or e['suite'] not in [k for k, _ in view['added']] or not isinstance(e['statements'], int) or isinstance(e['statements'], bool)
                    or e['statements'] < 1 or not SHA256.fullmatch(str(e['statements_sha256']))):
                bad.append('%s: a POSTGRES_SUCCESSOR names tests/postgres.py, no file hashes, an added suite recorded before it, a statement '
                           'count and the sha256 of those statements' % where)
            else:
                view['successors'].append(e)
            continue
        m = SUITE_PATH.fullmatch(str(e['path']))
        after = e['sha256_after']
        if not m or not (isinstance(after, str) and SHA256.fullmatch(after)) or after == e['sha256_before']:
            bad.append('%s: path must be a B03 suite and sha256_after a new sha256' % where)
            continue
        path = e['path']
        if change == 'ADD':
            if (path in chains or m.group(1) in exit_keys or m.group(1) in [k for k, _ in view['added']] or e['sha256_before'] is not None
                    or rev_sha256(EXIT_COMMIT, path) is not None):
                bad.append('%s: ADD is the first entry of a suite absent at the accepted exit, with no sha256_before' % where)
                continue
            view['added'].append((m.group(1), path))
            view['paths'][path] = 'A'
        else:
            want = chains[path] if path in chains else (rev_sha256(EXIT_COMMIT, path) if m.group(1) in exit_keys else None)
            if want is None or e['sha256_before'] != want:
                bad.append('%s: MODIFY must continue its chain (first: an exit suite with its bytes at the accepted exit)' % where)
                continue
            view['paths'].setdefault(path, 'M')
        chains[path] = after
    for path, after in chains.items():
        if rev_sha256(rev, path) != after:
            bad.append('successor_amendments: the chain of %s does not end in its bytes at the head' % path)
    suites = rev_b03_suites(rev)
    if suites is None or list(suites) != list(exit_keys) + [k for k, _ in view['added']]:
        bad.append('tools/b02_gates.py B03_SUITES must be the exit suites followed by the added suites, in entry order')
    return bad, view


def successor_problems(nodes, protected, owned, suite):
    """What one POSTGRES_SUCCESSOR's statements reach that they may not: everything slot_problems refuses (b03_ names other than its own
    suite's included), except that they may call restricted_restore with source and target databases of their own suite (b03_<suite> or
    b03_<suite>_...) and use b03_slices only by a constant key of their own suite (b03_<suite>_...), read or written (Q04a review round 1
    M1, S4, N1)."""
    own_db = re.compile(r'b03_%s(?:_[a-z0-9_]*)?' % re.escape(suite))
    found = set(slot_problems(nodes, protected, owned - {'restricted_restore', 'b03_slices'}, (suite,)))
    parents = {c: n for x in nodes for n in ast.walk(x) for c in ast.iter_child_nodes(n)}
    for x in nodes:
        for n in ast.walk(x):
            if not isinstance(n, ast.Name) or n.id not in ('restricted_restore', 'b03_slices'):
                continue
            up = parents.get(n)
            if n.id == 'restricted_restore':
                if not (isinstance(up, ast.Call) and up.func is n and len(up.args) >= 2
                        and all(isinstance(a, ast.Constant) and isinstance(a.value, str) and own_db.fullmatch(a.value) for a in up.args[:2])):
                    found.add('uses restricted_restore other than on databases of its own suite')
            elif not (isinstance(up, ast.Subscript) and up.value is n and isinstance(up.slice, ast.Constant)
                      and isinstance(up.slice.value, str) and up.slice.value.startswith('b03_%s_' % suite)):
                found.add('uses b03_slices other than by a constant key of its own suite')
            elif {'writes b03_slices'} & found:
                found.discard('writes b03_slices')
    return sorted(found)


def statements_sha256(src, nodes):
    """sha256 of the statements' exact source text (ast.get_source_segment, joined by newline): stable across Python versions."""
    return hashlib.sha256('\n'.join(ast.get_source_segment(src, n) for n in nodes).encode()).hexdigest()
# What statements added in the forward slot of tests/postgres.py may reach outside themselves (PR #61 review round 2 MUST-R2-1).
SLOT_ATTRIBUTES = frozenset({'subprocess.run', 'json.loads', 'json.dumps', 'os.environ', 'os.devnull', 'sys.executable'})
SLOT_FORBIDDEN_NAMES = frozenset({'exec', 'eval', 'compile', 'globals', 'locals', 'vars', 'getattr', 'setattr', 'delattr', 'open',
                                  'breakpoint', 'input'})
SLOT_FORBIDDEN_NODES = ('Return', 'Yield', 'YieldFrom', 'Await', 'Global', 'Nonlocal', 'Import', 'ImportFrom', 'Delete', 'ClassDef',
                        'AsyncFunctionDef', 'AsyncFor', 'AsyncWith')


def scope_bindings(nodes):
    """The names the nodes bind in their own scope: not inside a nested function, lambda, class body or comprehension (whose walrus
    targets, decorators and defaults do bind or run here)."""
    out = set()

    def visit(n):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            out.add(n.name)
            args = getattr(n, 'args', None)
            for d in [*n.decorator_list, *getattr(n, 'bases', []), *(args.defaults if args else []), *(args.kw_defaults if args else [])]:
                if d is not None:
                    visit(d)
            return
        if isinstance(n, (ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            out.update(w.target.id for w in ast.walk(n) if isinstance(w, ast.NamedExpr))
            return
        if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
            out.add(n.id)
        elif isinstance(n, (ast.Import, ast.ImportFrom)):
            out.update((a.asname or a.name).split('.')[0] for a in n.names)
        elif isinstance(n, (ast.Global, ast.Nonlocal)):
            out.update(n.names)
        elif isinstance(n, ast.ExceptHandler) and n.name:
            out.add(n.name)
        elif type(n).__name__ in ('MatchAs', 'MatchStar') and getattr(n, 'name', None):
            out.add(n.name)
        elif type(n).__name__ == 'MatchMapping' and getattr(n, 'rest', None):
            out.add(n.rest)
        for c in ast.iter_child_nodes(n):
            visit(c)
    for n in nodes:
        visit(n)
    return out


def _path_get(tree, path):
    node = tree
    for field, i in path:
        node = getattr(node, field)
        if i is not None:
            node = node[i]
    return node


def b03_slot(tree):
    """(path to the statement list of run_suite holding the B03 code, index of the forward slot, run_suite node, the B03 statements):
    the B03 statements run from `b03_slices = {}` through `b03_slices['b03_exit_restore'] = b03_exit_restore`; the slot follows the
    B03 suite loop (the EG-05 block starts there at the accepted exit commit)."""
    run_suite = [i for i, n in enumerate(tree.body) if isinstance(n, ast.FunctionDef) and n.name == 'run_suite']
    assert len(run_suite) == 1, run_suite
    found = []

    def walk(node, path):
        for field, value in ast.iter_fields(node):
            if isinstance(value, list):
                for i, st in enumerate(value):
                    if (isinstance(st, ast.Assign) and isinstance(st.value, ast.Dict) and not st.value.keys
                            and [getattr(t, 'id', None) for t in st.targets] == ['b03_slices']):
                        found.append((path + ((field, None),), i))
                    if isinstance(st, ast.AST):
                        walk(st, path + ((field, i),))
    rs = tree.body[run_suite[0]]
    walk(rs, (('body', run_suite[0]),))
    assert len(found) == 1, found
    path, first = found[0]
    stmts = _path_get(tree, path)
    loop = first + 1
    assert isinstance(stmts[loop], ast.For) and [getattr(e, 'id', None) for e in getattr(stmts[loop].target, 'elts', [])] == ['b03_slice', 'b03_suite']
    last = [i for i, st in enumerate(stmts) if isinstance(st, ast.Assign) and ast.unparse(st) == "b03_slices['b03_exit_restore'] = b03_exit_restore"]
    assert len(last) == 1 and last[0] > loop, last
    return path, loop + 1, rs, stmts[first:last[0] + 1]


def census_widened(exit_sql, head_sql):
    """head_sql is exit_sql with schema names appended to its IN (...) lists and nothing else changed."""
    lst = r"IN \(([^()]*)\)"
    if re.sub(lst, 'IN ()', exit_sql) != re.sub(lst, 'IN ()', head_sql):
        return False
    pairs = list(zip(re.findall(lst, exit_sql), re.findall(lst, head_sql)))
    return all(h.startswith(e) and re.fullmatch(r"(,'[a-z_][a-z0-9_]*')*", h[len(e):]) for e, h in pairs)


def _receipt_return(tree):
    return [n for n in ast.walk(tree) if isinstance(n, ast.Return) and isinstance(n.value, ast.Call) and getattr(n.value.func, 'id', None) == 'dict'
            and any(k.arg == 'b03_slices_postgres' for k in n.value.keywords)]


def _census(tree):
    return [n for n in ast.walk(tree) if isinstance(n, ast.Assign) and [getattr(t, 'id', None) for t in n.targets] == ['owner_census']]


# A b03 name in any letter case (Postgres folds unquoted names), ending at a name boundary or at the end of a string piece (Q04a review
# round 2 F3: 'b03' + '_exit'). The check is lexical over tests/postgres.py: the suites themselves are pinned by sha256, not parsed.
B03_NAME = re.compile(r'b03(?![a-z0-9])', re.I)
B03_HEAD = re.compile(r'(?<![a-z0-9])b0?$', re.I)
B03_TAIL = re.compile(r'0?3(?![0-9])', re.I)
ALIAS_DISPLAYS = (ast.Tuple, ast.List, ast.Set, ast.Starred, ast.IfExp, ast.BoolOp, ast.NamedExpr, ast.Lambda,
                  ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)
# Outside containers that hold only strings (tests/postgres.py: docker argv, the environment, run_suite's fixture_env): a copy of one,
# by unpacking or by a copy call, is the copier's own object; immutable outside values never alias (Q04a review round 2 F5).
STR_CONTAINERS = frozenset({'docker', 'os.environ', 'fixture_env'})
IMMUTABLE_PATHS = frozenset({'sys.executable', 'os.devnull'})
# Calls whose result is a new object holding no argument: scalars, decoded or encoded data, psql's output text.
FRESH_CALLS = frozenset({'str', 'int', 'float', 'bool', 'len', 'repr', 'hash', 'isinstance', 'print', 'json.loads', 'json.dumps', 'psql'})
COPY_CALLS = frozenset({'dict', 'list', 'tuple', 'set', 'frozenset', 'sorted'})
BUILTINS = frozenset(dir(builtins))


def dotted(e):
    """'a.b.c' for a Name or an attribute chain of one, else None."""
    parts = []
    while isinstance(e, ast.Attribute):
        parts.insert(0, e.attr)
        e = e.value
    return '.'.join([e.id, *parts]) if isinstance(e, ast.Name) else None


def may_alias(e, outside):
    """Whether the value of e can be an object reached from a name in `outside`: a name, an attribute or subscript chain rooted at one, a
    display / conditional / boolean / walrus / comprehension / lambda holding one (Q04a review round 1 S3), or a call's result unless the
    call is known to return a new object (FRESH_CALLS, a copy of a string container, subprocess.run of a fresh argv): a builtin's result
    may be any argument, a method's may be its object or any argument, any other function's anything (Q04a review round 2 F2)."""
    if dotted(e) in IMMUTABLE_PATHS:
        return False
    if isinstance(e, ast.Name):
        return e.id in outside
    if isinstance(e, (ast.Attribute, ast.Subscript)):
        return may_alias(e.value, outside)
    if isinstance(e, ast.Starred):
        return dotted(e.value) not in STR_CONTAINERS and may_alias(e.value, outside)
    if isinstance(e, ast.Dict):
        return any((k is not None or dotted(v) not in STR_CONTAINERS) and may_alias(v, outside) for k, v in zip(e.keys, e.values))
    if isinstance(e, ALIAS_DISPLAYS):
        return any(may_alias(c, outside) for c in ast.iter_child_nodes(e) if isinstance(c, ast.expr))
    if isinstance(e, ast.Call):
        f = dotted(e.func)
        values = [*e.args, *(k.value for k in e.keywords)]
        if f in FRESH_CALLS:
            return False
        if f == 'subprocess.run':
            values = [*e.args[:1], *(k.value for k in e.keywords if k.arg == 'args')]
        elif f in COPY_CALLS:
            return any(dotted(v) not in STR_CONTAINERS and may_alias(v, outside) for v in values)
        elif not (isinstance(e.func, ast.Name) and e.func.id in BUILTINS and e.func.id in outside):
            values.append(e.func.value if isinstance(e.func, ast.Attribute) else e.func)
        return any(may_alias(v, outside) for v in values)
    return False


def outside_names(nodes, protected):
    """(local, outside): the names the nodes bind that start out as their own objects, and every other name, which includes each local
    bound (by assignment, walrus, for, comprehension or with ... as) to a value that may alias an outside object, to a fixed point."""
    bound = {n.id for x in nodes for n in ast.walk(x) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)} - protected
    tainted = set()
    while True:
        outside = lambda name: name not in bound or name in tainted
        grow = set()
        for x in nodes:
            for n in ast.walk(x):
                pairs = []
                if isinstance(n, ast.Assign):
                    pairs = [(t, n.value) for t in n.targets]
                elif isinstance(n, (ast.AnnAssign, ast.AugAssign, ast.NamedExpr)) and n.value is not None:
                    pairs = [(n.target, n.value)]
                elif isinstance(n, (ast.For, ast.comprehension)):
                    pairs = [(n.target, n.iter)]
                elif isinstance(n, ast.withitem) and n.optional_vars is not None:
                    pairs = [(n.optional_vars, n.context_expr)]
                elif isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute):
                    # a method given an outside object may keep it in its own object: local.append(docker) (Q04a review round 2 F2)
                    pairs = [(n.func.value, ast.Tuple(elts=[*n.args, *(k.value for k in n.keywords)], ctx=ast.Load()))]
                for target, value in pairs:
                    if may_alias(value, {m.id for m in ast.walk(value) if isinstance(m, ast.Name) and outside(m.id)}):
                        grow.update(t.id for t in ast.walk(target) if isinstance(t, ast.Name) and t.id in bound)
        if grow <= tainted:
            return bound - tainted, None
        tainted |= grow


def b03_name_problems(nodes, allowed_keys):
    """String text naming a B03 database or receipt key (b03_...) other than those of allowed_keys, each ending at a name boundary; a
    b03_ in an f-string or a bare 'b03_' piece is refused (Q04a review round 1 S4: the slot and successors never touch an exit database)."""
    found = set()
    keys = '|'.join(map(re.escape, allowed_keys))
    ok = re.compile(r'b03_(?:%s)(?![a-z0-9])' % keys, re.I) if allowed_keys else None
    # Q04: the suite's own file, to run it again (e.g. on its restore database): the whole string is exactly tests/b03-<key>-postgres.mjs
    # (review round 1 S1)
    ok_file = re.compile(r'tests/b03-(?:%s)-postgres\.mjs' % keys) if allowed_keys else None
    pieces = []
    for x in nodes:
        for n in ast.walk(x):
            if isinstance(n, ast.JoinedStr) and any(isinstance(v, ast.Constant) and B03_NAME.search(str(v.value)) for v in n.values):
                found.add('builds a b03_ name in an f-string')
            elif isinstance(n, ast.Constant) and isinstance(n.value, str):
                pieces.append(((n.lineno, n.col_offset), n.value))
                for m in B03_NAME.finditer(n.value):
                    if not (ok and (ok.match(n.value, m.start()) or (m.start() == 6 and ok_file.fullmatch(n.value)))):
                        found.add('names %r' % n.value)
    # Q04 review round 1 S2 / round 2 S2-a: a b03 name split over string constants ('b0' + '3_exit', ''.join([...]), or pieces in two
    # statements): all constants of the block in source order, joined, may hold a b03 only inside one constant
    joined, ends, at = '', set(), 0
    for _, v in sorted(pieces):
        joined += v; at += len(v); ends.add(at)
    for m in B03_NAME.finditer(joined):
        if any(m.start() < e < m.end() + 1 for e in ends):
            found.add('splits a b03 name over strings')
    # round 2 S2-a: pieces apart in the source ('b0' in one statement, '3_exit' in another): no constant ends in the start of a b03 name or
    # begins with the rest of one
    for _, v in pieces:
        if B03_HEAD.search(v) or B03_TAIL.match(v):
            found.add('holds a piece of a b03 name: %r' % v)
    return found


def slot_problems(nodes, protected, owned, allowed_keys=()):
    """What added code reaches that it may not: a binding of a module or run_suite name, a B03 name, a forbidden statement, reflection,
    dynamic execution, open or a dunder name, an outside object other than through SLOT_ATTRIBUTES (mutation through a method, a
    subscript store or a builtin's method counts; so does the same through a local alias, a display or an augmented assignment, Q04a
    review round 1 S3), or a B03 database or receipt name outside allowed_keys."""
    local, _ = outside_names(nodes, protected)
    found = {'rebinds %s' % name for name in scope_bindings(nodes) & protected}
    found |= b03_name_problems(nodes, allowed_keys)
    for x in nodes:
        for n in ast.walk(x):
            kind = type(n).__name__
            if kind in SLOT_FORBIDDEN_NODES:
                found.add('uses %s' % kind)
            elif isinstance(n, ast.comprehension):
                found.update('rebinds %s in a comprehension' % t.id for t in ast.walk(n.target) if isinstance(t, ast.Name) and t.id in protected)
            elif isinstance(n, ast.arg) and n.arg in protected:
                found.add('rebinds %s as a parameter' % n.arg)
            elif isinstance(n, ast.AugAssign) and isinstance(n.target, ast.Name) and n.target.id not in local:
                found.add('changes %s in place' % n.target.id)
            elif isinstance(n, ast.Name):
                if n.id.startswith('__') or n.id in SLOT_FORBIDDEN_NAMES:
                    found.add('uses %s' % n.id)
                elif n.id in owned:
                    found.add('reaches the B03 name %s' % n.id)
            elif isinstance(n, (ast.Attribute, ast.Subscript)):
                if isinstance(n, ast.Attribute) and n.attr.startswith('__'):
                    found.add('uses .%s' % n.attr)
                root, chain, pure = n, [], True
                while isinstance(root, (ast.Attribute, ast.Subscript)):
                    if isinstance(root, ast.Attribute):
                        chain.insert(0, root.attr)
                    else:
                        pure = pure and root is n
                    root = root.value
                if not isinstance(root, ast.Name):
                    outside = {m.id for m in ast.walk(root) if isinstance(m, ast.Name) and m.id not in local}
                    if may_alias(root, outside):
                        found.add('reaches an outside object through %s' % type(root).__name__)
                    continue
                if root.id in local:
                    continue
                dotted = '.'.join([root.id, *chain])
                store = isinstance(n.ctx, (ast.Store, ast.Del))
                # a load through an allowed attribute path, or a subscript load of a name or of an allowed path, reads only
                if not store and pure and (dotted in SLOT_ATTRIBUTES or (isinstance(n, ast.Subscript) and not chain)):
                    continue
                found.add(('writes ' if store else 'reaches ') + dotted)
    return sorted(found)


def postgres_b03_problems(head, view=None):
    """tests/postgres.py at head against the accepted exit commit, by syntax tree (comments and layout are free): equal except for statements
    added in the forward slot (after the B03 suite loop, before the EG-05 block), keyword arguments added to the receipt's return dict(...)
    and schema names appended to the owner census lists; the added code passes slot_problems (PR #61 review round 2 MUST-R2-1). What the
    added code does at run time (for example to a database) is left to each head's CI full suite, which reruns the B03 suites."""
    view = view or {'added': [], 'successors': []}
    exit_tree = ast.parse(git('show', EXIT_COMMIT + ':tests/postgres.py'))
    src = git('show', head + ':tests/postgres.py')
    try:
        tree = ast.parse(src)
    except SyntaxError as e:
        return ['tests/postgres.py: does not parse (%s)' % e]
    path, slot, exit_rs, b03 = b03_slot(exit_tree)
    exit_stmts = _path_get(exit_tree, path)
    try:
        stmts = _path_get(tree, path)
        assert isinstance(stmts, list) and len(stmts) >= len(exit_stmts)
    except (AttributeError, IndexError, TypeError, AssertionError):
        return ['tests/postgres.py: the statements holding the B03 code are no longer where the accepted exit commit has them']
    bad, added_kw = [], []
    # Q04a: the B03 suite loop may be the exit loop plus the added suites, in entry order; the POSTGRES_SUCCESSOR statements follow it
    # directly, each entry pinning its statements' exact text; both are checked here and then taken out, so the rest compares as before
    loop, exit_loop = stmts[slot - 1], exit_stmts[slot - 1]
    want = [ast.dump(e) for e in exit_loop.iter.elts]
    try:
        elts = loop.iter.elts
        extra = [ast.literal_eval(e) for e in elts[len(want):]]
    except (AttributeError, ValueError):
        elts, extra = [], None
    if [ast.dump(e) for e in elts[:len(want)]] == want and extra == [tuple(a) for a in view['added']]:
        loop.iter.elts = exit_loop.iter.elts
    elif view['added'] or len(elts) != len(want):
        bad.append('tests/postgres.py: the B03 suite loop is not the exit loop followed by the added suites in entry order')
    successors, parts, at = [], [], slot
    for e in view['successors']:
        part = stmts[at:at + e['statements']]
        if len(part) != e['statements'] or statements_sha256(src, part) != e['statements_sha256']:
            bad.append('tests/postgres.py: the statements after the B03 suite loop are not those %s pins' % e['id'])
        parts.append((e, part))
        successors += part
        at += e['statements']
    del stmts[slot:at]
    end = len(stmts) - (len(exit_stmts) - slot)
    added = stmts[slot:end]
    del stmts[slot:end]
    exit_ret, ret = _receipt_return(exit_tree), _receipt_return(tree)
    assert len(exit_ret) == 1
    if len(ret) == 1:
        want, keep = [ast.dump(k) for k in exit_ret[0].value.keywords], []
        for k in ret[0].value.keywords:
            if len(keep) < len(want) and ast.dump(k) == want[len(keep)]:
                keep.append(k)
            else:
                added_kw.append(k)
        if len(keep) == len(want):
            ret[0].value.keywords = keep
        if any(k.arg is None for k in added_kw):
            bad.append('tests/postgres.py: a receipt keyword added by ** expansion')
    exit_census, census = _census(exit_tree), _census(tree)
    if (len(exit_census) == len(census) == 1 and isinstance(census[0].value, ast.Constant) and isinstance(census[0].value.value, str)
            and census_widened(exit_census[0].value.value, census[0].value.value)):
        census[0].value.value = exit_census[0].value.value
    if ast.dump(tree) != ast.dump(exit_tree):
        bad.append('tests/postgres.py: changed outside the forward slot (only statements after the B03 suite loop and before the EG-05 '
                   'block, receipt keywords and owner census schemas may be added)')
    # a builtin bound anywhere in run_suite becomes local to all of it, so the B03 code after the slot would call the new binding
    protected = scope_bindings(exit_tree.body) | scope_bindings(exit_rs.body) | {a.arg for a in exit_rs.args.args} | set(dir(builtins))
    owned = scope_bindings(b03) | {'restricted_restore', 'owner_census'}
    for e, part in parts:
        bad += ['tests/postgres.py: the successor statements of %s %s' % (e['id'], f) for f in successor_problems(part, protected, owned, e['suite'])]
        owned |= scope_bindings(part)
    bad += ['tests/postgres.py: the forward slot %s' % f for f in slot_problems(added + [k.value for k in added_kw], protected, owned)]
    return bad


def manifest_input_problems(run_commit, head):
    """Why the recorded run's inputs do not hold at head: they must equal the accepted exit commit, and head must be forward-only after it."""
    bad = []
    if subprocess.run(['git', '-C', str(ROOT), 'diff', '--quiet', run_commit, EXIT_COMMIT, '--', *RUN_INPUTS, *EXIT_SUITES]).returncode != 0:
        bad.append('an input of the recorded run differs at the accepted exit commit')
    problems, view = amendment_view(head)
    bad += problems
    # every B03 suite path, not only the listed ones: an added suite file is a change the register must record (Q04a)
    lines = git('diff', '--no-renames', '--name-status', EXIT_COMMIT, head, '--', *RUN_INPUTS, *EXIT_SUITES, ':(glob)tests/b03-*-postgres.mjs',
                ':(glob)tests/b03-*-postgres.mjs/**').splitlines()
    bad += forward_input_problems(lines, view['paths'])
    if view['paths']:
        bad += closure_problems(head, view['paths'])
    if 'M\ttests/postgres.py' in lines or view['added'] or view['successors']:
        bad += postgres_b03_problems(head, view)
    return bad


# Ways a module loads code other than a static relative import (Q04a review round 2 F4): none occurs in a B03 suite at the accepted exit.
DYNAMIC_LOAD = re.compile(r'\bimport\s*\(|\bimport\.meta\b|\brequire\b|\bcreateRequire\b|\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|'
                          r'node:vm|[\'"]vm[\'"]|child_process|\bWorker\s*\(|\bexecArgv\b')


# The one data read of the frozen migrations directory a suite may make (tests/b03-tr001-postgres.mjs reads the HW6 migration's text, Q04).
MIGRATIONS_DIR_READ = re.compile(r"""new\s+URL\(\s*(['"])\.\./migrations/\1\s*,\s*import\.meta\.url\s*\)""")


def closure_problems(rev, paths=()):
    """A changed or added B03 suite imports only frozen run inputs, another B03 suite or product sources under src/ (Q04a review round 1
    S2: a new test-side module would be an input no entry pins), and only by static import: dynamic import, require, import.meta, eval,
    Function, vm, child_process and workers are refused in the suites the register changes or adds (Q04a review round 2 F4); the one
    import.meta use allowed is reading the frozen migrations directory as data, new URL('../migrations/', import.meta.url) (Q04)."""
    bad = ['%s loads code other than by a static import (%s)' % (p, m.group(0)) for p in sorted(paths)
           for m in [DYNAMIC_LOAD.search(MIGRATIONS_DIR_READ.sub('MIGRATIONS_DIR', (rev_file(rev, p) or b'').decode('utf-8', 'replace')))] if m]
    try:
        closure = b03_import_closure(rev)
    except AssertionError as e:
        return bad + ['an import of a B03 suite is missing at the head (%s)' % e]
    return bad + ['a B03 suite imports %s, which is neither a frozen run input nor under src/' % f for f in closure
            if not (f.startswith('src/') or f in RUN_INPUTS or SUITE_PATH.fullmatch(f))]


def b03_import_closure(rev=EXIT_COMMIT):
    """Every repository file the B03 suites and tests/lib-b03.mjs import (relative imports, transitively) at rev, the seeds excluded."""
    import posixpath
    seeds = (*(EXIT_SUITES if rev == EXIT_COMMIT else tuple('tests/b03-%s-postgres.mjs' % k for k in rev_b03_suites(rev) or ())), 'tests/lib-b03.mjs')
    seen, todo = set(), list(seeds)

    def text(path):
        r = subprocess.run(['git', '-C', str(ROOT), 'show', '%s:%s' % (rev, path)], capture_output=True)
        return r.stdout.decode('utf-8') if r.returncode == 0 else None
    while todo:
        path = todo.pop()
        if path in seen:
            continue
        seen.add(path)
        src = text(path)
        assert src is not None, 'import target missing at %s: %s' % (rev, path)
        for rel in re.findall(r"""(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]""", src):
            q = posixpath.normpath(posixpath.join(posixpath.dirname(path), rel))
            if text(q) is None and q.endswith('.js'):
                q = next((a for a in (q[:-3] + '.ts', q[:-3] + '.mjs') if text(a) is not None), q)
            todo.append(q)
    return sorted(seen - set(seeds))


def synthetic_head(changes, parent=None):
    """A test-only commit object on top of EXIT_COMMIT with {path: bytes | None} applied, built in a private index: the work tree, the real
    index and every ref stay untouched (the objects are unreferenced). Used to prove the forward-only rule on real forward heads."""
    import os
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        env = dict(os.environ, GIT_INDEX_FILE=os.path.join(d, 'index'), GIT_AUTHOR_NAME='synthetic', GIT_AUTHOR_EMAIL='synthetic@local.invalid',
                   GIT_COMMITTER_NAME='synthetic', GIT_COMMITTER_EMAIL='synthetic@local.invalid', GIT_AUTHOR_DATE='2026-12-11T00:00:00Z',
                   GIT_COMMITTER_DATE='2026-12-11T00:00:00Z')

        def run(*a, data=None):
            return subprocess.run(['git', '-C', str(ROOT), *a], env=env, input=data, capture_output=True, check=True).stdout.decode().strip()
        parent = parent or EXIT_COMMIT
        run('read-tree', parent)
        for path, data in changes.items():
            if data is None:
                run('update-index', '--force-remove', path)
            else:
                blob = run('hash-object', '-w', '--stdin', data=data)
                run('update-index', '--add', '--cacheinfo', '100644,%s,%s' % (blob, path))
        return run('commit-tree', run('write-tree'), '-p', parent, '-m', 'synthetic forward head (test only, unreferenced)')


def slice_migrations():
    names = [n for n in git('ls-tree', '--name-only', 'HEAD', 'migrations/').split() if re.match(r'migrations/(\d{3})_', n)]
    return [n for n in names if n.split('/')[1][:3] in SLICES]


def strip_comments(s):
    s = re.sub(r'/\*.*?\*/', ' ', s, flags=re.S)
    return re.sub(r'--[^\n]*', '', s)


def created_tables(text):
    return {m.group(1).lower() for m in re.finditer(r'^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(',
                                                     strip_comments(text), re.I | re.M)}


def defined_functions(text):
    return {m.group(1).lower() for m in re.finditer(r'\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(',
                                                     strip_comments(text), re.I)}


def reference_count(text):
    return len(re.findall(r'\bREFERENCES\s+[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*', strip_comments(text), re.I))


ADMISSION_DEF = re.compile(r'\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+"?pol"?\s*\.\s*"?typed_definition_admission"?\s*\(', re.I)
ADMISSION_DDL = re.compile(r'\b(CREATE|ALTER|DROP)\b[^;]*?\bFUNCTION\b[^;(]*?typed_definition_admission', re.I)


def parse_admission(sql, raw=True):
    """The definitions of pol.typed_definition_admission in one migration's text: [{family: hold, 'ELSE': text}] (raw: each branch's SQL
    expression as written, comments removed). Review round 2 S3: names are matched case-insensitively, quoted or spaced; a duplicate
    family, a WHEN the parser does not read as a bare family literal, an ALTER or DROP of the function, or a CREATE it cannot read is
    recorded under '#problems'."""
    out = []
    text = (lambda t: ' '.join(re.sub(r'--[^\n]*', '', t).split())) if raw else (lambda t: ''.join(re.findall(r"'((?:[^']|'')*)'", t)).replace("''", "'"))
    for m in ADMISSION_DEF.finditer(sql):
        end = sql.find('$$;', m.start())
        body = sql[m.start():end if end >= 0 else len(sql)]
        fam, bad = {}, []
        for w in re.finditer(r"WHEN '([A-Za-z_]+)' THEN (.*?)(?=\n\s*(?:WHEN|ELSE) )", body, re.S):
            if w.group(1) in fam:
                bad.append('family %s has two branches' % w.group(1))
            fam[w.group(1)] = text(w.group(2))
        whens = len(re.findall(r'\bWHEN\b', blank(body), re.I))
        if whens != len(re.findall(r"WHEN '([A-Za-z_]+)' THEN ", body)):
            bad.append('%d WHEN branches, not all a bare family literal' % whens)
        e = re.search(r'ELSE (.*?)END', body, re.S)
        fam['ELSE'] = text(e.group(1)) if e else None
        if bad:
            fam['#problems'] = bad
        out.append(fam)
    ddl = ADMISSION_DDL.findall(blank(sql))
    if len([d for d in ddl if d.upper() == 'CREATE']) != len(out) or any(d.upper() != 'CREATE' for d in ddl):
        out.append({'#problems': ['typed_definition_admission is created, altered or dropped where the parser cannot read it']})
    return out


def admission_definitions(raw=False):
    """Every definition of pol.typed_definition_admission in migration order: [(migration, {family: hold text, 'ELSE': text})]; with raw,
    each branch's SQL expression as written (Q04 review round 1 S3: a lift is exactly the literal NULL)."""
    return [(n, fam) for n in sorted(x for x in git('ls-tree', '--name-only', 'HEAD', 'migrations/').split() if x.endswith('.sql'))
            for fam in parse_admission(head_file(n), raw)]

def admission_problems(defs, lifts, adds=None):
    """Q04 review round 1 S3. defs: admission_definitions(raw=True). From one definition to the next every family's hold and, from 066 on,
    the ELSE branch stay byte-equal, except that exactly the families lifts lists for a migration become the literal NULL there and stay
    NULL; a family a replacement adds is never NULL, except exactly the families adds lists for that migration, which had no hold of their own
    before (the ELSE branch refused them); every listed lift and add happens."""
    adds, added = adds or {}, set()
    bad, lifted = ['%s: %s' % (m, p) for m, d in defs for p in d.get('#problems', ())], set()
    for (m0, a), (m1, b) in zip(defs, defs[1:]):
        for fam, text in a.items():
            if fam == '#problems':
                continue
            if fam == 'ELSE':
                if m0[11:14] >= '066' and b.get('ELSE') != text:
                    bad.append('%s rewords the ELSE branch of %s' % (m1, m0))
                continue
            if fam not in b:
                bad.append('%s drops the %s hold of %s' % (m1, fam, m0))
            elif fam in lifts.get(m1, ()) or fam in lifted:
                if b[fam] != 'NULL':
                    bad.append('%s: %s must be admitted by exactly THEN NULL' % (m1, fam))
                lifted.add(fam)
            elif b[fam] != text:
                bad.append('%s rewords the %s hold of %s' % (m1, fam, m0))
        bad += ['%s adds %s admitted' % (m1, f) for f in b if f not in a and b[f] == 'NULL' and f not in adds.get(m1, ())]
        new = {f for f in adds.get(m1, ()) if f not in a and b.get(f) == 'NULL'}
        added |= new
        lifted |= new
    missing = set().union(set(), *lifts.values()) - lifted
    return bad + ['lift of %s never happens' % f for f in sorted(missing)] + ['add of %s never happens' % f for f in sorted(set().union(set(), *adds.values()) - added)]

# ---- review round 1 (APPROVE-WITH-FIXES) additions: re-derivation helpers (literals and comments blanked, newlines kept)
C018_URL = 'https://docs.google.com/document/d/11ktKmBhq_7S9CXT1_IJceCxwYs-ikhaCaV2-iaO_xa8/view'
NAME = r'([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)'
DOLLAR = re.compile(r'\$([A-Za-z_]*)\$')


def blank(s):
    """Comments removed and string-literal contents emptied ('' kept), newlines preserved; dollar-quoted bodies kept as SQL."""
    out, i, n = [], 0, len(s)
    while i < n:
        if s.startswith('--', i):
            j = s.find('\n', i); i = n if j < 0 else j
        elif s.startswith('/*', i):
            j = s.find('*/', i + 2); j = n if j < 0 else j + 2; out.append('\n' * s.count('\n', i, j)); i = j
        elif s[i] == "'":
            j = i + 1
            while j < n and not (s[j] == "'" and (j + 1 >= n or s[j + 1] != "'")):
                j += 2 if s[j] == "'" else 1
            out.append("''" + '\n' * s.count('\n', i, j)); i = j + 1
        else:
            out.append(s[i]); i += 1
    return ''.join(out)


def statements(s):
    """Top-level statements of a blanked text with their 1-based start line; dollar-quoted bodies stay inside their statement."""
    res, start, i, n = [], 0, 0, len(s)
    while i < n:
        m = DOLLAR.match(s, i) if s[i] == '$' else None
        if m:
            j = s.find(m.group(0), m.end()); i = n if j < 0 else j + len(m.group(0)); continue
        if s[i] == ';':
            res.append(start); start = i + 1
        i += 1
    res.append(start)
    out = []
    for k, a in enumerate(res):
        b = res[k + 1] - 1 if k + 1 < len(res) else n
        t = s[a:b]
        if t.strip():
            lead = len(t) - len(t.lstrip())
            out.append((t.strip(), s.count('\n', 0, a + lead) + 1))
    return out


def function_bodies(s):
    """{name: body} of every CREATE [OR REPLACE] FUNCTION in a blanked text (the last definition wins)."""
    res = {}
    for st, _ in statements(s):
        m = re.match(r'CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+' + NAME + r'\s*\(', st, re.I)
        if m:
            b = DOLLAR.search(st)
            e = st.find(b.group(0), b.end()) if b else -1
            res[m.group(1).lower()] = st[b.end():e] if b and e > 0 else ''
    return res


DML = (('INSERT', r'\bINSERT\s+INTO\s+' + NAME), ('UPDATE', r'\bUPDATE\s+' + NAME + r'\s+(?:AS\s+\w+\s+|\w+\s+)?SET\b'),
       ('DELETE', r'\bDELETE\s+FROM\s+' + NAME))
TOP = (('INSERT', r'INSERT\s+INTO\s+' + NAME), ('UPDATE', r'UPDATE\s+(?:ONLY\s+)?' + NAME), ('DELETE', r'DELETE\s+FROM\s+' + NAME),
       ('ALTER TABLE', r'ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?' + NAME),
       ('CREATE INDEX', r'CREATE\s+(?:UNIQUE\s+)?INDEX\b.*?\bON\s+(?:ONLY\s+)?' + NAME),
       ('CREATE TRIGGER', r'CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\b.*?\bON\s+' + NAME),
       ('CREATE POLICY', r'CREATE\s+POLICY\b.*?\bON\s+' + NAME), ('GRANT/REVOKE', r'(?:GRANT|REVOKE)\b[^;]*?\bON\s+(?:TABLE\s+)?' + NAME),
       ('COMMENT', r'COMMENT\s+ON\s+(?:TABLE|COLUMN)\s+' + NAME), ('TRUNCATE', r'TRUNCATE\s+(?:TABLE\s+)?' + NAME),
       ('DROP', r'DROP\s+(?:TABLE|INDEX|VIEW|TRIGGER|POLICY)\s+(?:IF\s+EXISTS\s+)?' + NAME))


def master_b03():
    import sys
    sys.path.insert(0, str(ROOT / 'tools'))
    import package_gate
    return package_gate.load_master()


def table_owner():
    m = master_b03()
    own = {}
    for pkg, v in sorted(m['packages'].items()):
        for t in v['tables']:
            own.setdefault(t, pkg)
    for t, v in json.loads(head_file('governance/storage-sources.json'))['support_tables']['tables'].items():
        own.setdefault(t, v.get('package', 'NOT_IN_DAG'))
    return own


# MC06-FIN02-103-C014-20261215-01 (Option B approved-modified; Option A, re-pinning the accepted label to HEAD, rejected): the storage
# evidence of C014 / C017 / C022 (the source hash of governance/storage-sources.json, its support-table count 62, the B03 support-table
# membership and the proof scope) is the record of the accepted exit, validated against the files at EXIT_COMMIT and never against HEAD.
# The register at HEAD is validated on its own: tools/b02_gates.py check_support_tables, every table listed at the exit keeps its identity,
# and the only tables added after the exit are those the pinned forward migrations below create, each listed with that migration and the
# package that owns the migration's K-3 slice (governance/B02.json thread_contracts.K-3.migrations).
STORAGE = 'governance/storage-sources.json'
SCOPED = ('C014', 'C017', 'C022')
# A support table's identity (what "keeps its identity" above means, in the wording of MC06-FIN02-103-C014-20261215-01) is exactly its
# migration, line and package. Its purpose, master_basis, writers, sole_writer, writer_note, synthetic_or_test_only, tests and review notes
# describe the table; they are not identity, so a later register refresh may change them without touching the accepted exit.
SUPPORT_IDENTITY = ('migration', 'line', 'package')
M103 = 'migrations/103_b04_manual_purchase_demand.sql'
# H-2.1 hosted demo marker (CORE10 control H-13.1..H-13.3, cut by H-13.5; K-3 slice B04-H21-DEMO-MARKER): the binding table of 107
M107 = 'migrations/107_h21_demo_marker.sql'
# control ruling K-130 (card #117; K-3 slice B03-C168): the append-only history of the standard HELD -> SUPPORTED registry path
M112 = 'migrations/112_b03_c168_publish_master_attribute.sql'
# Center K-133 (Owner approval E-125; K-3 slice B03-K133-ITEM-PROFILE): the per-business item profile revisions of 115
M115 = 'migrations/115_b03_business_item_profile.sql'
# Center K-149 (1) (K-3 slice B04-K149-ACCOUNT-ROLES): which account of an entity's chart plays each posting role
M124 = 'migrations/124_b04_eng_account_roles.sql'
# Center H-21.36 (1) (K-3 slice B02-H2136-WORKSPACE-OWNER): who the Owner of a workspace is
M131 = 'migrations/131_h2136_workspace_owner.sql'
# Center K-158 (1): the default approval route of a tenant (K-3 slice B04-K158-DEFAULT-APPROVAL)
M132 = 'migrations/132_b04_eng_default_approval.sql'
# Center K-156 (1): the document of a money approval (K-3 slice B04-K156-EFFECT-SUBJECT)
M134 = 'migrations/134_b04_eng_effect_subject.sql'
# Center K-154 (5), K-161 (4): what another person does with a supplier's bill that was stored HELD (K-3 slice B04-W2-RESOLVE-MATCH)
M146 = 'migrations/146_b04_pur_resolve_invoice_match.sql'
# Center K-146, K-155: what happens to a cashier's drawer after it was opened (K-3 slice B04-W4-CASH-SHIFT)
M150 = 'migrations/150_b04_pay_cash_shift.sql'
# Center K-152 (2): goods thrown away, with the kind and the reason (K-3 slice B04-E5-ISSUE-WASTE)
M159 = 'migrations/159_b04_eng_issue_and_waste.sql'
# Center K-162 (1): the options of a business (K-3 slice B04-ENG-BUSINESS-OPTION)
M165 = 'migrations/165_b04_eng_business_option.sql'
# Center K-139, K-167: a shop's running cost and its voucher (K-3 slice B04-W4-EXPENSE)
M167 = 'migrations/167_b04_pay_operating_expense.sql'
# Center K-167 (8), K-185: a running cost taken back (K-3 slice B04-W4-EXPENSE-BACK)
M172 = 'migrations/172_b04_pay_expense_taken_back.sql'
# Center K-163 (K-3 slice B05-SALES-SETTINGS): how a business sells
M175 = 'migrations/175_b05_com_sales_settings.sql'
# Center K-163 (K-3 slice B05-5-PRICE-LIST): a price list before it is approved
M176 = 'migrations/176_b05_com_price_list.sql'
# Center K-170 (K-3 slice B05-7-SALE-TAKEN-BACK): a whole counter sale taken back
M180 = 'migrations/180_b05_com_sale_taken_back.sql'
# Center K-171 (1): the expiry date of a lot corrected (C-319) (K-3 slice B04-ENG-LOT-DATE)
M194 = 'migrations/194_b04_eng_lot_date.sql'
# Center K-172 (2): a purchase slip withdrawn (C-320) (K-3 slice B04-ENG-SLIP-WITHDRAW)
M195 = 'migrations/195_b04_eng_slip_withdraw.sql'
# Center K-150 (1): the materials of a recipe (K-3 slice B05-1-RECIPE)
M196 = 'migrations/196_b05_mfg_recipe_bom.sql'
# Center K-185 (6): a running cost on the wrong expense account (K-3 slice B04-W4-EXPENSE-ACCOUNT)
M210 = 'migrations/210_b04_pay_expense_other_account.sql'
# Center K-174 (5), K-183: a yield taken back and an order cancelled (K-3 slice B05-2-UNDO)
M216 = 'migrations/216_b05_mfg_undo.sql'
# Center K-189 (5): the name of an account in three languages (K-3 slice B04-ENG-ACCOUNT-NAME)
M217 = 'migrations/217_b04_eng_account_names.sql'
# Center H-21.39 (1) (W-03): what became of goods that were sent (K-3 slice B04-ENG-TRANSFER)
M224 = 'migrations/224_b04_eng_transfer.sql'
# Center K-213: a payment to a supplier taken back (K-3 slice B04-K213-REVERSE-SUPPLIER-PAYMENT)
M264 = 'migrations/264_b04_pay_reverse_supplier_payment.sql'
# Center K-223: a supplier's credit note taken back (K-3 slice B04-ENG-SUPPLIER-CREDIT-BACK)
M270 = 'migrations/270_b04_eng_supplier_credit_back.sql'
SUPPORT_SUCCESSORS = {M103: ('B04', ('pur.manual_demand', 'pur.purchase_request_line')),
                      M107: ('B04', ('foundation.demo_environment_binding',)),
                      M112: ('B03', ('iam.grantable_action_history',)),
                      M115: ('B03', ('mdm.business_item_profile',)),
                      M124: ('B04', ('fin.account_role_assignment',)),
                      M131: ('B02', ('iam.workspace_owner',)),
                      M132: ('B04', ('pol.default_approval_route',)),
                      M134: ('B04', ('pol.effect_subject',)),
                      M146: ('B04', ('pur.invoice_match_resolution',)),
                      M159: ('B04', ('inv.disposition',)),
                      M150: ('B04', ('pay.cash_shift_event',)),
                      M165: ('B04', ('pol.option_definition', 'pol.option_value')),
                      M167: ('B04', ('fin.expense_voucher',)),
                      M172: ('B04', ('fin.expense_reversal',)),
                      M175: ('B05', ('com.sales_setting', 'com.sales_setting_site')),
                      M176: ('B05', ('com.price_draft', 'com.price_line')),
                      M180: ('B05', ('com.order_cancellation',)),
                      M194: ('B04', ('inv.lot_expiry_correction',)),
                      M195: ('B04', ('pur.direct_note_withdrawal',)),
                      M196: ('B05', ('mfg.bom_line',)),
                      M210: ('B04', ('fin.expense_reclassification',)),
                      M216: ('B05', ('mfg.work_order_cancellation', 'mfg.yield_reversal')),
                      M217: ('B04', ('fin.account_name',)),
                      M224: ('B04', ('inv.transfer_event', 'inv.transfer_event_line')),
                      M264: ('B04', ('pay.supplier_payment_reversal',)),
                      M270: ('B04', ('pur.supplier_credit_reversal',))}


def historical_storage_problems(proofs, exit_proofs, exit_storage):
    """The problems of the C014 / C017 / C022 storage evidence in `proofs` (scoped_proofs of governance/B03.json at HEAD), measured against
    the accepted exit: `exit_proofs` (scoped_proofs at EXIT_COMMIT) and `exit_storage` (the bytes of governance/storage-sources.json at
    EXIT_COMMIT). Each proof keeps the scope and sources recorded at the exit and states its scope (058-064, where 065 and 066 stand);
    C014 cites the register exactly once; every cited register source has the sha256 of the exit file, the support-table count listed
    there, and names exactly the B03 support tables listed there, each either a C014 row (created by 058-064) or stated as created by
    its migration outside this proof."""
    bad = []
    digest = hashlib.sha256(exit_storage).hexdigest()
    register = json.loads(exit_storage)['support_tables']
    support = register['tables']
    b03 = {t: v for t, v in support.items() if v.get('package') == 'B03'}
    c014_rows = {r.get('table') for r in (proofs.get('C014') or {}).get('rows', [])}
    for k in SCOPED:
        p, then = proofs.get(k) or {}, exit_proofs.get(k) or {}
        if (p.get('scope'), p.get('sources')) != (then.get('scope'), then.get('sources')):
            bad.append('%s scope or sources differ from the record at the accepted exit %s' % (k, EXIT_COMMIT))
        for word in ('058-064', '065', '066'):
            if word not in (p.get('scope') or ''):
                bad.append('%s scope does not say where %s stands' % (k, word))
        cited = [s for s in p.get('sources', []) if s.get('file') == STORAGE]
        if k == 'C014' and len(cited) != 1:
            bad.append('C014 cites %s %d times, not once' % (STORAGE, len(cited)))
        for src in cited:
            field = src.get('field') or ''
            if src.get('sha256') != digest:
                bad.append('%s source hash %s is not %s at the accepted exit (%s)' % (k, src.get('sha256'), STORAGE, digest))
            n = re.search(r'\((\d+)', field)
            if not n or int(n.group(1)) != len(support) or int(n.group(1)) != register.get('count'):
                bad.append('%s support-table count differs from the %d listed at the accepted exit: %s' % (k, len(support), field))
            if b03 and 'none for B03' in field:
                bad.append('%s claims no B03 support table: %s' % (k, ', '.join(sorted(b03))))
            named = set(re.findall(r'\b[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*\b', field)) - {'support_tables.tables'}
            if named != set(b03):
                bad.append('%s names the B03 support tables %s, the accepted exit lists %s' % (k, sorted(named), sorted(b03)))
            for t, v in sorted(b03.items()):
                num = str(v.get('migration', '')).split('/')[-1][:3]
                if num in SLICES:
                    if t not in c014_rows:
                        bad.append('%s is created inside 058-064 (%s) without a C014 row' % (t, num))
                elif '%s, created by migration %s, outside this proof (scope)' % (t, num) not in field:
                    bad.append('%s does not state that %s is created by migration %s, outside 058-064' % (k, t, num))
    return bad


def current_support_problems(exit_storage, head_storage, texts, master_tables, exists, b02, successors=SUPPORT_SUCCESSORS):
    """The problems of the support-table register at HEAD (`head_storage`, the migrations `texts`, the Master table set and the file test
    of tools/b02_gates.py _repo_support_inputs), independent of the historical record: check_support_tables refuses it; a table listed
    at the accepted exit (`exit_storage`, bytes) is gone or has another migration, line or package; the tables added after the exit are
    not exactly those the pinned successor migrations create (no more, no fewer); a successor is not a forward migration of a K-3 slice
    of its package (`b02`, governance/B02.json at HEAD); or one of its tables is listed with another migration or package."""
    bad = []
    try:
        _gates.check_support_tables(head_storage, texts, master_tables, exists)
    except ValueError as e:
        bad.append('check_support_tables: %s' % e)
    then = json.loads(exit_storage)['support_tables']['tables']
    sec = head_storage.get('support_tables') if isinstance(head_storage, dict) else None
    now = sec.get('tables') if isinstance(sec, dict) and isinstance(sec.get('tables'), dict) else {}
    for t, v in sorted(then.items()):
        if t not in now:
            bad.append('%s (listed at the accepted exit) is not listed at HEAD' % t)
            continue
        for f in SUPPORT_IDENTITY:   # identity only (migration, line, package); purpose, writers, tests etc. are not compared
            if now[t].get(f) != v.get(f):
                bad.append('%s %s changed after the accepted exit: %r -> %r' % (t, f, v.get(f), now[t].get(f)))
    want = {t: (m, pkg) for m, (pkg, ts) in successors.items() for t in ts}
    added = set(now) - set(then)
    if added != set(want):
        bad.append('support tables added after the accepted exit %s, expected exactly %s' % (sorted(added), sorted(want)))
    k3 = b02.get('thread_contracts', {}).get('K-3', {}).get('migrations', {})
    for m, (pkg, ts) in sorted(successors.items()):
        num = m.split('/')[-1][:3]
        if not (num.isdigit() and int(num) > FORWARD_FROM):
            bad.append('%s is not a forward migration (> %03d)' % (m, FORWARD_FROM))
        if not str(k3.get(num, '')).startswith(pkg + '-'):
            bad.append('%s is K-3 slice %r, not a %s slice' % (m, k3.get(num), pkg))
        made = created_tables(texts.get(m) or '') - set(master_tables)
        if made != set(ts):
            bad.append('%s creates the support tables %s, expected exactly %s' % (m, sorted(made), sorted(ts)))
        for t in ts:
            e = now.get(t) or {}
            if (e.get('migration'), e.get('package')) != (m, pkg):
                bad.append('%s is listed with %s / %s, not %s / %s' % (t, e.get('migration'), e.get('package'), m, pkg))
    if (sec or {}).get('count') != len(then) + len(want):
        bad.append('support_tables.count %r is not the %d listed at the accepted exit plus the %d successor tables'
                   % ((sec or {}).get('count'), len(then), len(want)))
    return bad


class B03ExitScopedProofs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = json.loads(head_file('governance/B03.json'))
        cls.exit = cls.doc['package_gate']['exit']
        cls.proofs = cls.exit.get('scoped_proofs')
        cls.migrations = {n: head_file(n) for n in slice_migrations()}
        # MC06-FIN02-103-C014-20261215-01: the historical evidence at the accepted exit, the register inputs at HEAD
        cls.exit_proofs = json.loads(rev_file(EXIT_COMMIT, 'governance/B03.json'))['package_gate']['exit']['scoped_proofs']
        cls.exit_storage = rev_file(EXIT_COMMIT, STORAGE)
        cls.support = _gates._repo_support_inputs()
        cls.b02 = json.loads(head_file('governance/B02.json'))

    def test_00_exit_only_as_the_labelled_legacy_scoped_technical_exit(self):
        # MC04 final ruling 2026-12-11 section 0: package_exit here means the earlier technical gate, so the receipt must say so
        self.assertIs(self.doc.get('package_exit'), True)
        self.assertEqual(self.doc.get('status'), 'EXITED_LEGACY_SCOPED_TECHNICAL')
        rc = self.doc['package_gate']['exit_receipt']
        self.assertEqual(rc['exit_scope'], 'LEGACY_SCOPED_TECHNICAL_EXIT')
        self.assertIs(rc['synthetic_complete'], False)
        self.assertEqual(rc['ui_catchup'], 'UI_CATCHUP_OPEN')

    def test_01_every_scoped_proof_is_present(self):
        self.assertIsInstance(self.proofs, dict, 'package_gate.exit.scoped_proofs is missing')
        missing = [k for k in REQUIRED if not isinstance(self.proofs.get(k), dict) or not self.proofs[k]]
        self.assertEqual(missing, [], 'scoped proofs missing: %s' % missing)
        for k in REQUIRED:
            p = self.proofs[k]
            self.assertTrue(p.get('method') and p.get('summary'), k + ' has no method or summary')
            for src in p.get('sources', []):
                self.assertRegex(src.get('sha256', ''), r'^[0-9a-f]{64}$', k + ' source without sha256')

    def test_02_C014_every_created_table(self):
        self.assertEqual(len(self.migrations), 7)
        created = set().union(*(created_tables(t) for t in self.migrations.values()))
        rows = {r['table']: r for r in self.proofs['C014']['rows']}
        self.assertEqual(sorted(created - set(rows)), [], 'C014 misses tables created by 058-064')
        for t in created:
            self.assertIn(rows[t]['migration'], self.migrations, t)
            self.assertIsInstance(rows[t]['line'], int, t)
            self.assertTrue(rows[t].get('master_layer') or rows[t].get('support_table'), t + ' has neither a Master layer nor a support listing')

    def test_03_C017_every_function_and_direct_write(self):
        defined = set().union(*(defined_functions(t) for t in self.migrations.values()))
        rows = {r['function']: r for r in self.proofs['C017']['rows']}
        self.assertEqual(sorted(defined - set(rows)), [], 'C017 misses functions defined in 058-064')
        for f, r in rows.items():
            for t, kinds in r['writes'].items():
                self.assertTrue(kinds and r['target_owner'].get(t), '%s writes %s without a native owner' % (f, t))
            if r.get('k3_cross_package_write'):
                self.assertTrue(r.get('k3_disposition'), f + ' writes another package table without a disposition')

    def test_04_C022_every_foreign_key(self):
        declared = sum(reference_count(t) for t in self.migrations.values())
        rows = self.proofs['C022']['rows']
        self.assertEqual(len(rows), declared, 'C022 lists %d FKs, the migrations declare %d' % (len(rows), declared))
        self.assertTrue(all(r['migration'] in self.migrations and r['target'] for r in rows))
        self.assertRegex(self.proofs['C022']['restored_census'], r'^0/\d+$')

    def test_05_C008_commands_and_acceptance_ids(self):
        rows = {r['action']: r for r in self.proofs['C008']['rows']}
        self.assertEqual(sorted(rows), sorted(COMMANDS))
        ids = {i for r in rows.values() for i in r['acceptance_ids']}
        self.assertEqual(len(ids), 64, 'expected the 64 routed B03 acceptance IDs')
        for r in rows.values():
            self.assertIn(r['state'], ('EVIDENCED', 'HELD', 'NOT_ROUTED'))
            self.assertTrue(r['version'])
        den = self.proofs['C008']['denominators']
        self.assertEqual((den['current']['acceptance_rows'], den['current']['base_commands']), (651, 310))
        self.assertEqual((den['historical']['source_cases'], den['historical']['candidate_actions']), (520, 268))

    def test_06_evidence_manifest_hashes_and_cases(self):
        # Q04a: the manifest stays the record of the accepted exit (its suites and their bytes at EXIT_COMMIT, never re-pinned); a suite that
        # differs at HEAD is covered by a successor amendment chain ending in its HEAD bytes (test_26), and HEAD's suites are the exit's plus
        # the recorded additions, in order
        man = self.proofs['evidence_manifest']
        files = {s['file']: s for s in man['suites']}
        self.assertEqual(sorted(files), sorted(EXIT_SUITES))
        problems, view = amendment_view('HEAD')
        self.assertEqual(problems, [])
        self.assertEqual(SUITES, EXIT_SUITES + tuple(path for _, path in view['added']))
        for f, s in files.items():
            self.assertEqual(s['sha256'], hashlib.sha256(git('show', EXIT_COMMIT + ':' + f, binary=True)).hexdigest(), f + ' differs from the accepted exit')
            if f not in view['paths']:
                self.assertEqual(s['sha256'], hashlib.sha256(head_file(f, binary=True)).hexdigest(), f + ' changed without a successor amendment')
            self.assertTrue(s['cases'], f + ' has no per-case outcome')
            self.assertTrue(all(v in ('PASS', 'NOT_RUN') for v in s['cases'].values()), f)
        ci = man['exit_head_ci']
        self.assertEqual((ci['state'], ci['run'], ci['job'], ci['head_sha']), ('RECORDED', 48690976456, 149665968900, EXIT_CI_HEAD))
        self.assertEqual(ci['recorded_in'], 'governance/B03.json#package_gate.exit_receipt.ci')

    def test_07_other_proofs_have_rows(self):
        self.assertEqual(len(self.proofs['C007']['rows']), 6)
        self.assertEqual(len(self.proofs['C009_C016_C018']['dod_rows']), 25)
        nl = self.proofs['no_loss_trace']
        self.assertEqual((len(nl['EN']), len(nl['X']), len(nl['NE']), nl['item_rows_total']), (75, 16, 21, 612))
        self.assertTrue(self.proofs['fe_matrix']['rows'])

    def test_08_blockers_follow_the_proofs(self):
        blk = self.exit['open_exit_blockers']
        for k, where in (('EXIT_HEAD_CI', 'exit_receipt.ci'), ('MC04_COMBINED_VERIFICATION', 'exit_receipt.mc04_final_verification')):
            self.assertEqual(blk[k]['state'], 'MET', k)
            self.assertEqual(blk[k]['proof_location'], 'governance/B03.json#package_gate.' + where, k)
            self.assertIn(where.split('.')[1], self.doc['package_gate']['exit_receipt'], k)
        self.assertEqual(sorted({b['state'] for b in blk.values()}), ['DELIVERED', 'MET'])
        for k, b in blk.items():
            if b['state'] == 'DELIVERED':
                key = b['proof_location'].split('scoped_proofs.')[-1].split(' ')[0]
                self.assertIn(key, self.proofs, k + ' marked DELIVERED without its proof')

    # ---- review round 1 (APPROVE-WITH-FIXES) additions
    def test_09_dod_rows_follow_outcome_matrix(self):
        om = self.exit['outcome_matrix']['dod']
        p = self.proofs['C009_C016_C018']
        rows = {str(r['dod_id']): r for r in p['dod_rows']}
        self.assertEqual(sorted(rows, key=int), sorted(om, key=int))
        for k, r in rows.items():
            self.assertEqual(r['outcome'], om[k]['outcome'], 'dod_rows[%s] differs from outcome_matrix.dod' % k)
        from collections import Counter
        self.assertEqual(dict(p['dod_summary']['by_state']), dict(Counter(r['state'] for r in rows.values())))
        if any(b['state'] == 'OPEN' for b in self.exit['open_exit_blockers'].values()):
            self.assertTrue(om['24']['outcome'].startswith('PENDING:'), 'DoD 24 must stay PENDING while an exit blocker is OPEN')
            self.assertNotEqual(rows['24']['state'], 'PASS')
        # review round 2 SHOULD-1: no outcome that is PENDING anywhere maps to PASS (not only DoD 24)
        for k, r in rows.items():
            if 'PENDING' in r['outcome']:
                self.assertNotEqual(r['state'], 'PASS', 'DoD %s is PENDING in its outcome but PASS in dod_rows' % k)

    def test_10_master_extract(self):
        b = master_b03()['packages']['B03']
        p = self.proofs
        self.assertEqual(sorted(r['action'] for r in p['C008']['rows']), sorted(b['actions']))
        self.assertEqual(sorted(r['workflow'] for r in p['C007']['rows']), sorted(b['workflows']))
        c014 = {r['table'] for r in p['C014']['rows'] if r['dag_owner'] == 'B03'} | {r['table'] for r in p['C014']['dag_refs_not_created_by_slices']}
        self.assertEqual(sorted(c014), sorted(b['tables']))
        acc = {i for c in self.exit['outcome_matrix']['commands'].values() for i in c.get('source_acceptance_refs', [])}
        ids = {i for r in p['C008']['rows'] for i in r['acceptance_ids']}
        self.assertEqual(ids, acc)
        self.assertEqual(len(ids), self.exit['counts']['source_acceptance_refs'])
        self.assertEqual({s['selected_successor_id'] for s in p['C008']['successors']}, ids)

    def test_11_C022_table_target_multiset(self):
        from collections import Counter
        got = Counter()
        for t in self.migrations.values():
            s = blank(t)
            heads = [(m.start(), m.group(1).lower()) for m in re.finditer(
                r'\b(?:CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?)' + NAME, s, re.I)]
            for m in re.finditer(r'\bREFERENCES\s+' + NAME, s, re.I):
                owner = [h for pos, h in heads if pos < m.start()][-1]
                got[(owner, m.group(1).lower())] += 1
        listed = Counter((r['table'], r['target']) for r in self.proofs['C022']['rows'])
        self.assertEqual(listed, got)

    def test_12_C017_writes_and_calls_rederived(self):
        bodies = {}
        for name in sorted(self.migrations):
            bodies.update(function_bodies(blank(self.migrations[name])))
        rows = {r['function']: r for r in self.proofs['C017']['rows']}
        self.assertEqual(sorted(rows), sorted(bodies))
        for f, body in bodies.items():
            w = {}
            for kind, rx in DML:
                for t in re.findall(rx, body, re.I):
                    w.setdefault(t.lower(), set()).add(kind)
            self.assertEqual({t: sorted(k) for t, k in w.items()}, {t: sorted(k) for t, k in rows[f]['writes'].items()}, f)
            for c in rows[f]['calls']:
                self.assertRegex(body.lower(), re.escape(c) + r'\s*\(', '%s: call %s not in its body' % (f, c))
            for c in rows[f]['indirect_writes_via_called_functions']:
                self.assertIn(c, rows[f]['calls'], f)

    def test_13_C017_migration_level_cross_package(self):
        own = table_owner()
        want = {}
        for name in sorted(self.migrations):
            for st, line in statements(blank(self.migrations[name])):
                for kind, rx in TOP:
                    m = re.match(rx, st, re.I | re.S)
                    if m:
                        o = m.group(1).lower()
                        if own.get(o, 'NOT_IN_DAG') != 'B03':
                            want[(name, line, o)] = (kind, own.get(o, 'NOT_IN_DAG'))
                        break
        rows = self.proofs['C017']['migration_level_cross_package']['rows']
        got = {(r['migration'], r['line'], r['object']): (r['statement_kind'], r['owner_package']) for r in rows}
        self.assertEqual(got, want)
        self.assertTrue(all(r.get('disposition') for r in rows))

    def test_14_C018_packet_and_mapping_basis(self):
        c018 = self.proofs['C009_C016_C018']['C018']
        self.assertEqual(c018['url'], C018_URL)
        self.assertIn(C018_URL, self.exit['open_exit_blockers']['C009/C016/C018']['proof_location'])
        nl = self.proofs['no_loss_trace']
        self.assertTrue(all(v.get('mapping_basis') == 'LEAD_MAPPING' for v in list(nl['EN'].values()) + list(nl['X'].values())))
        self.assertTrue(all(v.get('mapping_basis') == 'SOURCE' for v in nl['NE'].values()))

    def test_15_C008_mixed_acceptance_states(self):
        rows = {r['action']: r['state'] for r in self.proofs['C008']['rows']}
        for s in self.proofs['C008']['successors']:
            states = {c: rows[c] for c in s['b03_commands']}
            self.assertEqual(s['b03_command_states'], states)
            mixed = 'EVIDENCED' in states.values() and len(set(states.values())) > 1
            self.assertEqual(s.get('mixed', False), mixed)
            if mixed:
                self.assertEqual(s['b03_state'], 'EVIDENCED_IN_PART')

    # ---- review round 2 (final, APPROVE-WITH-FIXES) additions
    def test_17_dod_23_documentation_basis(self):
        p = self.proofs['C009_C016_C018']
        self.assertIn('documentation clause 23', p['method'])
        self.assertTrue(self.exit['residuals_disclosed'])
        r23 = [r for r in p['dod_rows'] if r['dod_id'] == 23][0]
        for ev in r23['evidence']:
            node = self.doc
            for part in ev.split('#', 1)[1].split('.'):
                node = node[part]
            self.assertTrue(node, ev + ' is empty')

    def test_18_no_loss_item_rows_every_id(self):
        nl = self.proofs['no_loss_trace']
        ids = [r['id'] for r in nl['item_rows_b03']] + [r['id'] for r in nl['item_rows_not_b03']]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(ids), nl['item_rows_total'])
        self.assertTrue(all(r['b03_affected'] is False for r in nl['item_rows_not_b03']))

    def test_19_manifest_case_pins_equal_gate_pins_and_harness_hashed(self):
        import sys
        sys.path.insert(0, str(ROOT / 'tools'))
        import b02_gates
        man = self.proofs['evidence_manifest']
        for s in man['suites']:
            key = s['receipt_key'][len('b03_'):-len('_postgres')]
            self.assertEqual(dict(s['cases']), dict(b02_gates.B03_CASES[key]), s['file'])
        harness = {h['file']: h['sha256'] for h in man['harness']}
        self.assertEqual(sorted(harness), ['tests/lib-b03.mjs', 'tests/postgres.py'])
        for f, h in harness.items():
            # tests/postgres.py may evolve after the exit (test_25): its manifest hash is the file at the accepted exit commit
            ref = EXIT_COMMIT if f == 'tests/postgres.py' else 'HEAD'
            self.assertEqual(h, hashlib.sha256(git('show', ref + ':' + f, binary=True)).hexdigest(), f + ' changed since the manifest')
        self.assertNotIn('independent checks', man['method'])

    def test_16_evidence_manifest_names_the_gate(self):
        import sys
        sys.path.insert(0, str(ROOT / 'tools'))
        import b02_gates
        man = self.proofs['evidence_manifest']
        if 'b02_gates' in man['method']:
            self.assertIn('b03_slices_postgres', b02_gates.SPEC, 'the manifest cites a b02_gates check that is not registered')
        self.assertIn('b03_slices_postgres', man['method'])
        # the run is named by its commit; its inputs equal the accepted exit commit and HEAD is forward-only after it (test_25)
        run_commit = man['run']['commit']
        self.assertRegex(run_commit, r'^[0-9a-f]{7,40}$')
        self.assertIn(run_commit, man['run']['label'])
        self.assertEqual(manifest_input_problems(run_commit, 'HEAD'), [])
        self.assertIn('superseded by the exit-head CI', man['run']['label'])
        # PR #61 review round 1 SHOULD-1: the record says which head 'this head' is, and the forward-only rule, so text and test agree
        for text in (man['method'], man['run']['label']):
            self.assertIn('accepted exit commit ' + EXIT_COMMIT, text)
        self.assertIn('forward-only', man['method'])
        self.assertIn('above 066', man['method'])

    # ---- HW1 review round 2 (APPROVE-WITH-FIXES) SHOULD-1, SHOULD-2, NIT-1
    def test_20_hw1_holds_have_exit_records(self):
        """Every hold of migration 065 (the five typed families, the variant branch and supersession) is a HELD item of the B03 exit gate
        (tools/package_gate.py E3) with a fixed HELD record whose text is the migration's own refusal, not only in a record no gate reads."""
        import package_gate as pg
        sql = head_file('migrations/065_b03_e2_family_delta.sql')
        # the live hold of each family is its text in the latest definition of the single admission point (065, replaced by 066 HW2)
        texts = {k: v for k, v in admission_definitions()[-1][1].items() if k != 'ELSE'}
        # the chart of accounts is no hold of 065: admitted from the first (Center K-189 (2); test_23 pins where), so it has no refusal text
        self.assertEqual(admission_definitions(raw=True)[-1][1]['account_definition_ref'], 'NULL')
        texts.pop('account_definition_ref')
        self.assertEqual(sorted(texts), sorted(['formula_ref', 'formula_version_ref', 'TRADE_SCAN_SCHEME', 'TRADE_MEASUREMENT_METHOD',
                                                'UNIT_AND_ALIASES', 'UNIT_ROLE_AND_PACKAGE']))
        for code in ('VARIANT_BRANCH_HELD', 'SUPERSESSION_HELD'):
            m = re.search(r"RAISE EXCEPTION 'HELD: (%s: (?:[^']|'')*)'" % code, sql)
            self.assertTrue(m, code + ' refusal not found in 065')
            texts[code] = m.group(1).replace("''", "'")
        held = pg.held_items(self.doc)
        records = self.exit['held_reentry']
        own = sorted(k for k in held if k.startswith(('e2_family_delta_hw1', 'tracking_prerequisites_hw2')))
        self.assertEqual(len(own), len(texts), 'the HW1 / HW2 sections add items beyond their holds: %s' % own)
        for name, text in texts.items():
            keys = [k for k in held if k.endswith(':%s.%s' % ('HW2' if name == 'formula_version_ref' else 'HW1', name))]
            self.assertEqual(len(keys), 1, 'hold %s is not exactly one HELD item of governance/B03.json: %s' % (name, keys))
            rec = records.get(keys[0])
            self.assertIsNone(pg.decided(rec), keys[0])
            self.assertEqual(rec['state'], 'HELD', keys[0])
            self.assertIn(text, rec['reason'] + ' ' + rec['re_entry'], keys[0] + ' does not carry the 065 refusal text')

    def test_21_scoped_proofs_name_their_scope_and_support_tables(self):
        """C014/C017/C022 are scoped to 058-064: each says so and names 065 and 066 as outside it. Their storage evidence is the record
        of the accepted exit (MC06-FIN02-103-C014-20261215-01, Option B): no source label claims a support-table count, source hash or
        B03 membership that differs from governance/storage-sources.json at EXIT_COMMIT, and none is re-pinned to HEAD. The register
        at HEAD is validated on its own: check_support_tables, the exit tables unchanged, and only the pinned successor tables added."""
        self.assertEqual(historical_storage_problems(self.proofs, self.exit_proofs, self.exit_storage), [])
        self.assertEqual(current_support_problems(self.exit_storage, *self.support, self.b02), [])

    # MC06-FIN02-103-C014-20261215-01 item 4: the historical 62 and the current 64 coexist, while tampered historical evidence or an
    # invalid current register fails. Each case mutates a copy: the record at HEAD (and, where the check itself is the point, the record
    # at the exit too), or the register and migrations at HEAD.
    def historical_rejects(self, fn, want, at_exit_too=False):
        import copy
        proofs, then = copy.deepcopy(self.proofs), copy.deepcopy(self.exit_proofs)
        fn(proofs)
        if at_exit_too:
            fn(then)
        bad = historical_storage_problems(proofs, then, self.exit_storage)
        self.assertTrue(any(want in b for b in bad), 'not refused for %r: %s' % (want, bad))
        return bad

    def current_rejects(self, fn, want, successors=SUPPORT_SUCCESSORS):
        import copy
        storage, texts, master, exists = copy.deepcopy(self.support[:3]) + (self.support[3],)
        fn(storage['support_tables'], texts)
        bad = current_support_problems(self.exit_storage, storage, texts, master, exists, self.b02, successors)
        self.assertTrue(any(want in b for b in bad), 'not refused for %r: %s' % (want, bad))
        return bad

    @staticmethod
    def storage_source(proofs):
        return next(s for s in proofs['C014']['sources'] if s['file'] == STORAGE)

    def test_21a_historical_62_and_current_64_coexist(self):
        then = json.loads(self.exit_storage)['support_tables']
        now = self.support[0]['support_tables']
        self.assertEqual((then['count'], len(then['tables'])), (62, 62))
        self.assertEqual(self.storage_source(self.proofs)['field'],
                         'support_tables.tables (62; B03: pol.typed_definition_command, created by migration 065, outside this proof (scope))')
        self.assertEqual(self.storage_source(self.proofs)['sha256'], hashlib.sha256(self.exit_storage).hexdigest())
        self.assertNotEqual(hashlib.sha256(head_file(STORAGE, binary=True)).hexdigest(), self.storage_source(self.proofs)['sha256'])
        self.assertEqual(SUPPORT_SUCCESSORS[M103], ('B04', ('pur.manual_demand', 'pur.purchase_request_line')))
        self.assertEqual((now['count'], len(now['tables'])), (62 + sum(len(ts) for _, ts in SUPPORT_SUCCESSORS.values()),) * 2)
        self.assertEqual(SUPPORT_SUCCESSORS[M107], ('B04', ('foundation.demo_environment_binding',)))
        self.assertEqual(sorted(set(now['tables']) - set(then['tables'])), ['com.order_cancellation', 'com.price_draft', 'com.price_line', 'com.sales_setting', 'com.sales_setting_site', 'fin.account_name', 'fin.account_role_assignment', 'fin.expense_reclassification', 'fin.expense_reversal', 'fin.expense_voucher', 'foundation.demo_environment_binding', 'iam.grantable_action_history', 'iam.workspace_owner', 'inv.disposition', 'inv.lot_expiry_correction', 'inv.transfer_event', 'inv.transfer_event_line', 'mdm.business_item_profile', 'mfg.bom_line', 'mfg.work_order_cancellation', 'mfg.yield_reversal', 'pay.cash_shift_event', 'pay.supplier_payment_reversal', 'pol.default_approval_route', 'pol.effect_subject', 'pol.option_definition', 'pol.option_value', 'pur.direct_note_withdrawal', 'pur.invoice_match_resolution', 'pur.manual_demand', 'pur.purchase_request_line', 'pur.supplier_credit_reversal'])
        self.assertEqual(sorted(t for t, v in now['tables'].items() if v['migration'] == M103), ['pur.manual_demand', 'pur.purchase_request_line'])
        self.assertEqual(sorted(t for t, v in now['tables'].items() if v['migration'] == M107), ['foundation.demo_environment_binding'])
        self.assertTrue(_gates.check_support_tables(*self.support))
        self.assertEqual(historical_storage_problems(self.proofs, self.exit_proofs, self.exit_storage), [])
        self.assertEqual(current_support_problems(self.exit_storage, *self.support, self.b02), [])

    def test_21b_historical_count_tampered_fails(self):
        # 63: a tampered count; 64: Option A (the accepted label re-pinned to the HEAD count), rejected by the ruling
        for n in (63, 64):
            fn = lambda p, n=n: self.storage_source(p).__setitem__('field', self.storage_source(p)['field'].replace('(62;', '(%d;' % n))
            self.historical_rejects(fn, 'differ from the record at the accepted exit')
            self.historical_rejects(fn, 'support-table count differs from the 62 listed at the accepted exit', at_exit_too=True)

    def test_21c_historical_source_hash_tampered_fails(self):
        head_digest = hashlib.sha256(head_file(STORAGE, binary=True)).hexdigest()
        for digest in (head_digest, '0' * 64):
            fn = lambda p, d=digest: self.storage_source(p).__setitem__('sha256', d)
            self.historical_rejects(fn, 'differ from the record at the accepted exit')
            self.historical_rejects(fn, 'source hash %s is not %s at the accepted exit' % (digest, STORAGE), at_exit_too=True)

    def test_21d_historical_membership_and_scope_tampered_fails(self):
        field = lambda p, old, new: self.storage_source(p).__setitem__('field', self.storage_source(p)['field'].replace(old, new))
        cases = (
            (lambda p: field(p, 'pol.typed_definition_command', 'pol.typed_definition'), 'names the B03 support tables'),
            (lambda p: field(p, 'B03: ', 'B03: pur.manual_demand, '), 'names the B03 support tables'),
            (lambda p: field(p, 'B03: pol.typed_definition_command', 'none for B03'), 'claims no B03 support table'),
            (lambda p: field(p, 'migration 065', 'migration 064'), 'created by migration 065, outside 058-064'),
            (lambda p: p['C017'].__setitem__('scope', p['C017']['scope'].replace('065', '06x')), 'C017 scope does not say where 065'),
            (lambda p: p['C022'].__setitem__('scope', p['C022']['scope'].replace('066', '06x')), 'C022 scope does not say where 066'),
            (lambda p: p['C014']['sources'].append(dict(self.storage_source(p))), 'C014 cites %s 2 times' % STORAGE),
            (lambda p: p['C014']['sources'].remove(self.storage_source(p)), 'C014 cites %s 0 times' % STORAGE),
        )
        for fn, want in cases:
            self.historical_rejects(fn, 'differ from the record at the accepted exit')
            self.historical_rejects(fn, want, at_exit_too=True)

    def test_21e_historical_identity_altered_at_head_fails(self):
        b02_table = sorted(t for t, v in json.loads(self.exit_storage)['support_tables']['tables'].items() if v['package'] == 'B02')[0]
        renamed = lambda s, tx: s['tables'].__setitem__('pol.typed_definition_command_v2', s['tables'].pop('pol.typed_definition_command'))
        bad = self.current_rejects(renamed, 'pol.typed_definition_command (listed at the accepted exit) is not listed at HEAD')
        self.assertTrue(any(b.startswith('check_support_tables:') for b in bad), bad)
        moved = lambda s, tx: s['tables'][b02_table].__setitem__('line', s['tables'][b02_table]['line'] + 1)
        self.current_rejects(moved, '%s line changed after the accepted exit' % b02_table)
        # an owner change of a historical table passes check_support_tables (any B00-B12 package); the identity check refuses it
        owner = lambda s, tx: s['tables'][b02_table].__setitem__('package', 'B04')
        bad = self.current_rejects(owner, "%s package changed after the accepted exit: 'B02' -> 'B04'" % b02_table)
        self.assertFalse(any(b.startswith('check_support_tables:') for b in bad), bad)

    def test_21f_invalid_current_storage_fails(self):
        third = 'CREATE TABLE pur.manual_demand_extra (\n  id uuid PRIMARY KEY\n);\n'
        line = lambda tx: tx[M103].count('\n') + 1
        # a third table created by 103 and not listed: check_support_tables refuses it, and 103 creates more than the two pinned
        unlisted = lambda s, tx: tx.__setitem__(M103, tx[M103] + third)
        bad = self.current_rejects(unlisted, 'check_support_tables: support_tables: 1 table(s) created by migrations are neither Master tables nor listed')
        self.assertTrue(any('creates the support tables' in b for b in bad), bad)

        def listed(s, tx):  # a third table created by 103 and validly listed: only the pinned successor set refuses it
            entry = dict(s['tables']['pur.manual_demand'], line=line(tx))
            tx[M103] = tx[M103] + third
            s['tables']['pur.manual_demand_extra'] = entry
            s['count'] += 1
        bad = self.current_rejects(listed, 'support tables added after the accepted exit')
        self.assertFalse(any(b.startswith('check_support_tables:') for b in bad), bad)
        # one of the two with the wrong owner (check_support_tables accepts any B00-B12 package) or the wrong migration
        owner = lambda s, tx: s['tables']['pur.manual_demand'].__setitem__('package', 'B03')
        bad = self.current_rejects(owner, 'pur.manual_demand is listed with %s / B03, not %s / B04' % (M103, M103))
        self.assertFalse(any(b.startswith('check_support_tables:') for b in bad), bad)
        mig = lambda s, tx: s['tables']['pur.purchase_request_line'].__setitem__('migration', 'migrations/091_b04_pur_procure_to_pay.sql')
        bad = self.current_rejects(mig, 'pur.purchase_request_line is listed with migrations/091_b04_pur_procure_to_pay.sql / B04')
        self.assertTrue(any(b.startswith('check_support_tables:') for b in bad), bad)
        # one of the two not listed at all, or the count not moved with the register
        dropped = lambda s, tx: (s['tables'].pop('pur.purchase_request_line'), s.__setitem__('count', s['count'] - 1))
        self.current_rejects(dropped, 'support tables added after the accepted exit')
        self.current_rejects(lambda s, tx: s.__setitem__('count', 62), 'support_tables.count 62 is not the 62 listed at the accepted exit plus the 32')
        # a successor pinned to a package that does not own its K-3 slice (103 is B04-S7-MD1)
        self.current_rejects(lambda s, tx: None, "%s is K-3 slice 'B04-S7-MD1', not a B03 slice" % M103,
                             successors={M103: ('B03', SUPPORT_SUCCESSORS[M103][1])})

    def test_22_e2tr_record_follows_065_and_the_gate(self):
        import b02_gates
        rec = json.loads(head_file('governance/B03-PRE-B04-E2-TR.json'))
        sql = head_file('migrations/065_b03_e2_family_delta.sql')
        listed = rec['tests']['product_state'] + rec['tests']['rehearsal']
        pinned = sorted(c for c in b02_gates.B03_CASES['hw1'] if not c.startswith('setup_'))
        self.assertEqual(sorted(listed), pinned, 'E2-TR case lists differ from the gate pins')
        self.assertIn('%d cases' % len(pinned), rec['tests']['suite'])
        self.assertNotIn('065 provisional', json.dumps(rec), 'the record still calls 065 provisional')
        holds = {h['part']: h for h in rec['held_with_reentry']}
        self.assertIn('TYPED_DEFINITION_SYNTHETIC_ONLY', holds['non-synthetic tenants']['hold'])
        for part, code in (('variant_id branch (UNIT families)', 'VARIANT_BRANCH_HELD'), ('supersedes_version_id (UNIT families)', 'SUPERSESSION_HELD')):
            m = re.search(r"%s: [^']*?; re-entry ((?:[^']|'')*)'" % code, sql)
            self.assertEqual(holds[part]['reentry'], m.group(1).replace("''", "'"), part)

    # ---- HW2 integration (066): holds are never weakened by a replacement; the TR record carries TR-01..TR-08
    def test_23_admission_holds_kept_across_replacements(self):
        """A later definition of pol.typed_definition_admission keeps every earlier family's hold text byte-equal: a replacement may add a
        family, never drop or reword an existing hold (HW1 round-1 N2 added the C/299 precondition; 066 must keep it)."""
        defs = admission_definitions(raw=True)
        self.assertGreaterEqual(len(defs), 2)
        # Q04: the MC04 final ruling (CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11 section 3) makes HW2.formula_version_ref
        # (E3-33, TR-A) and HW1.formula_ref (E3-26, TR-A/B) BUILD-NOW once an owning writer exists; exactly these two holds are lifted,
        # each by the migration that adds its writer (080 HW4: C/299 pair and manifest r1; 081 HW5: METRIC_COVERAGE, C/192, C/75, C/74),
        # each to exactly THEN NULL, and stay lifted. Every other hold stays byte-equal.
        lifts = {'migrations/080_b03_hw4_tr_a_registration.sql': {'formula_version_ref'}, 'migrations/081_b03_hw5_tr_b_rpt.sql': {'formula_ref'}}
        # Center K-189 (2), ruled 2026-12-25: a chart of accounts is handed in on screen. Exactly this family is new and admitted, in exactly
        # this migration; its native consumer (084) reads and checks the whole document. No hold is lifted or reworded.
        adds = {'migrations/222_b04_eng_chart_paper.sql': {'account_definition_ref'}}
        self.assertEqual(admission_problems(defs, lifts, adds), [])

    def test_24_e2tr_record_carries_tr_items(self):
        rec = json.loads(head_file('governance/B03-PRE-B04-E2-TR.json'))
        tr = rec.get('tr') or {}
        items = tr.get('items') or {}
        self.assertEqual(sorted(items), ['TR-%02d' % i for i in range(1, 9)])
        for k, v in items.items():
            self.assertNotRegex(v['status'], r'\bPASS\b', k + ' claims PASS')
            self.assertTrue(v.get('blocks_pass'), k + ' names nothing that blocks PASS')
        self.assertTrue(tr['b04_admission'].startswith('BLOCKED'))
        self.assertEqual(tr['migration'], 'migrations/066_b03_tracking_prerequisites.sql')
        clauses = tr['tr07_interface']['contract_clauses']
        self.assertTrue(clauses and all(c.get('id') and c.get('clause') and c.get('source') for c in clauses))


    # ---- after the exit (UI catch-up 067+, B04 slices): the recorded run's inputs stay frozen at the accepted exit commit, and a later head
    # may only add forward migrations above the exit's highest number and extend tests/postgres.py by statements in the forward slot (after
    # the B03 suite loop, before the EG-05 block) that cannot reach the B03 code or rebind what it uses; an applied migration, a B03 suite,
    # tests/lib-b03.mjs or a test-side harness module the suites import never changes (MC04 final ruling section 2: the accepted exit is
    # EXIT_COMMIT; section 4: forward numbers only). PR #61 review round 1 MUST-1, TQ-1..TQ-4; review round 2 MUST-R2-1, NIT-R2-1/2.
    def test_25_run_inputs_frozen_at_exit_and_forward_only_at_head(self):
        self.assertEqual(FORWARD_FROM, max(int(n.split('/')[1][:3]) for n in git('ls-tree', '--name-only', EXIT_COMMIT, 'migrations/').split()
                                           if re.match(r'migrations/\d{3}_', n)))
        ok = ['A\tmigrations/067_ui_b02a_workspace_authority_reads.sql', 'M\ttests/postgres.py', '']
        self.assertEqual(forward_input_problems(ok), [])
        for bad in ('M\tmigrations/058_b03_effect_core_and_evidence_intent.sql', 'D\tmigrations/064_b03_opening_import_crosswalk.sql',
                    'R100\tmigrations/065_b03_e2_family_delta.sql\tmigrations/099_b03_e2_family_delta.sql', 'T\tmigrations/066_b03_tracking_prerequisites.sql',
                    'A\tmigrations/066_b03_second_066.sql', 'A\tmigrations/067-bad-name.sql', 'A\tmigrations/067_X.sql', 'A\tmigrations/1067_x.sql',
                    'A\tmigrations/67_x.sql', 'A\tmigrations/067_notes.md', 'A\tmigrations/067_x.sql.bak', 'A\tmigrations/sub/067_x.sql',
                    'A\tmigrations/README.md', 'M\ttests/lib-b03.mjs', 'M\ttests/b03-s1-postgres.mjs', 'D\ttests/b03-s5-postgres.mjs',
                    'D\ttests/postgres.py', 'A migrations/067_x.sql', '\t', '   '):
            self.assertEqual(forward_input_problems([bad]), [bad], repr(bad))
        # real forward heads (unreferenced commit objects on EXIT_COMMIT): the UI catch-up shape passes; any weakening of the B03 proofs fails
        run_commit = self.proofs['evidence_manifest']['run']['commit']
        pg = git('show', EXIT_COMMIT + ':tests/postgres.py')
        eg05 = '        # EG-05 (MC04 ruling'
        ret = 'b03_slices_postgres=b03_slices, '
        assert pg.count(eg05) == 1 and pg.count(ret) == 1
        ui = pg.replace(eg05, '        ui_slices = {}  # forward work inserted between the B03 blocks\n' + eg05).replace(ret, ret + 'ui_slices=ui_slices, ')
        forward = synthetic_head({'migrations/067_ui_forward_reads.sql': b'SELECT 1;\n', 'tests/postgres.py': ui.encode()})
        self.assertEqual(manifest_input_problems(run_commit, forward), [])

        def slot(code, text=pg):
            return text.replace(eg05, ''.join('        ' + l + '\n' for l in code.splitlines()) + eg05, 1)
        # the real forward shapes: the UI catch-up loop (claude/ui-b02a..b03b) and the B04 slice loop with the census widened to 'fin'
        ui_loop = slot("""ui_slices = {}
for ui_slice, ui_runner, ui_suite in (('b02a_postgres', 'node', 'ui/tests/ui-b02a-postgres.mjs'), ('b02a_browser', sys.executable, 'ui/tests/ui_b02a_browser.py')):
    ui_db = 'ui_' + ui_slice
    psql(f'CREATE DATABASE {ui_db}'); psql(migration, db=ui_db)
    ui_run = subprocess.run([ui_runner, str(root/ui_suite), str(socket_dir), ui_db], capture_output=True, text=True, env={**os.environ, 'PGPASSFILE': os.devnull}, cwd=root)
    ui_out = json.loads(ui_run.stdout) if ui_run.stdout.strip().startswith('{') else {}
    assert ui_run.returncode == 0 and ui_out.get(f'ui_{ui_slice}') == 'pass', (ui_slice, ui_out.get('failed'), ui_run.stderr[-2000:])
    ui_slices[f'ui_{ui_slice}'] = {k: v.get('status') for k, v in sorted(ui_out.get('tests', {}).items())}""").replace(ret, ret + 'ui_slices=ui_slices, ')
        b04_loop = slot("""b04_slices = {}
for b04_slice, b04_suite in (('s1', 'tests/b04-s1-postgres.mjs'),):
    b04_db = 'b04_' + b04_slice
    psql(f'CREATE DATABASE {b04_db}'); psql(migration, db=b04_db)
    b04_run = subprocess.run(['node', str(root/b04_suite), 'local', str(socket_dir), b04_db], capture_output=True, text=True, env=fixture_env)
    b04_out = json.loads(b04_run.stdout) if b04_run.stdout.strip().startswith('{') else {}
    assert b04_run.returncode == 0 and b04_out.pop(f'b04_{b04_slice}_postgres', None) == 'pass', (b04_slice, b04_out.get('failed'))
    b04_slices[f'b04_{b04_slice}_cases'] = {k: v.get('status') for k, v in sorted(b04_out.get('tests', {}).items())}""").replace(",'mdm')", ",'mdm','fin')")
        assert b04_loop.count(",'mdm','fin')") == 2
        for name, text in (('UI catch-up loop', ui_loop), ('B04 slice loop and census widened', b04_loop),
                           ('comment reworded inside the EG-05 block', pg.replace(eg05, '        # EG-05, reworded comment (MC04 ruling', 1))):
            self.assertEqual(manifest_input_problems(run_commit, synthetic_head({'tests/postgres.py': text.encode()})), [], name)
        # the pre-PR rule (byte-equal at HEAD) refused exactly this forward head
        self.assertNotEqual(subprocess.run(['git', '-C', str(ROOT), 'diff', '--quiet', run_commit, forward, '--', *RUN_INPUTS]).returncode, 0)
        b03_loop = next(l for l in pg.splitlines(True) if l.strip().startswith('# B03 exit suite'))
        eg05_end = "        b03_slices['b03_exit_restore'] = b03_exit_restore\n"
        assert pg.count(b03_loop) == 1 and pg.count(eg05_end) == 1
        b03_region = pg[pg.index(b03_loop):pg.index(eg05_end) + len(eg05_end)]
        assert '"""' not in b03_region
        drop_assert = [l for l in pg.splitlines(True) if "'B03 row counts differ after restore'" not in l]
        assert len(drop_assert) == len(pg.splitlines(True)) - 1
        weakened = {
            'restore assert dropped': ''.join(drop_assert),
            'zero assert dropped': ''.join(l for l in pg.splitlines(True) if "'committed receipt, effect or consumption after restore'" not in l),
            'suite tuple dropped': pg.replace("('hw2', 'tests/b03-hw2-postgres.mjs')", '', 1).replace(", )", ")", 1),
            'chain migration changed': pg.replace("psql(migration, db=b03_db)", "psql('SELECT 1', db=b03_db)", 1),
            'restricted_restore weakened': pg.replace('def restricted_restore(source, target, census, subject_pinned=False):',
                                                      'def restricted_restore(source, target, census, subject_pinned=False):\n            return {}', 1),
            'line inserted inside the EG-05 block': pg.replace("        b03_exit_restore['committed_receipts_slots_bindings_consumption'] = '0/0/0/0'",
                                                               "        b03_zero = 'SELECT 1'\n        b03_exit_restore['committed_receipts_slots_bindings_consumption'] = '0/0/0/0'", 1),
            'receipt key dropped from the return': pg.replace(ret, '', 1),
            # review round 2 MUST-R2-1: byte-equal blocks whose behaviour is changed from outside them
            'second restricted_restore def in the slot': slot('def restricted_restore(source, target, census, subject_pinned=False):\n'
                                                              '    return dict(owner_acl_policy_census_equal=True)'),
            'restricted_restore rebound in the slot': slot('restricted_restore = lambda s, t, c, subject_pinned=False: {}'),
            'psql rebound in the slot': slot("_p = psql\npsql = lambda sql, db='postgres', failure=None: '0/0/0/0' if 'committed_at' in sql else _p(sql, db=db)"),
            'root rebound in the slot': slot("root = Path('/tmp/fake-b03')"),
            'early return before the B03 loop': pg.replace(b03_loop, '        return dict(b03_slices_postgres={})\n' + b03_loop, 1),
            'B03 blocks wrapped in a string': pg.replace(b03_region, '        _dead = r"""\n' + b03_region + '\n"""\n        b03_slices = {}', 1),
            'docker mutated in the slot': slot("docker.append('--fake')"),
            'environment mutated in the slot': slot("os.environ.update(PGHOST='fake')"),
            'reflection in the slot': slot("getattr(os, 'environ').update(PGHOST='fake')"),
            'exec in the slot': slot("exec('psql = None')"),
            'dunder in the slot': slot('ui_b = __builtins__'),
            'shared list mutated through a builtin': slot("list.append(docker, '--fake')"),
            'builtin rebound in the slot (local to run_suite, so EG-05 calls it)': slot('zip = lambda *a: iter(())'),
            'comprehension rebinding a shared name': slot("[docker.append('x') for docker in [docker]]"),
            'B03 result read in the slot': slot('ui_b03 = b03_slices'),
            'B03 result overwritten after the EG-05 block': pg.replace(eg05_end, eg05_end + "        b03_slices['b03_exit_restore'] = {}\n", 1),
            'statement added outside the forward slot': pg.replace(eg05_end, eg05_end + '        ui_after = 1\n', 1),
            'module-level statement added': pg.replace('def run_suite(', 'FORWARD = 1\ndef run_suite(', 1),
            'helper read by the B03 blocks changed': pg.replace('fk_state="SELECT', 'fk_state="SELECT 0 WHERE false; SELECT', 1),
            'owner census narrowed': pg.replace(",'mdm')", ')'),
            'receipt value changed': pg.replace(ret, 'b03_slices_postgres={}, ', 1),
            # Q04a review round 1 S3: the same mutations through a local alias, a display or an augmented assignment
            'docker aliased then mutated': slot("ui_d = docker\nui_d.append('--fake')"),
            'environment aliased then written': slot("ui_e = os.environ\nui_e['PGHOST'] = 'fake'"),
            'environment aliased then updated': slot("ui_e = os.environ\nui_e.update(PGHOST='fake')"),
            'fixture environment aliased then written': slot("ui_f = fixture_env\nui_f['PGHOST'] = 'fake'"),
            'alias through a conditional': slot("ui_d = docker if True else []\nui_d.append('--fake')"),
            'mutated through a display': slot("(docker,)[0].append('--fake')"),
            'aliased by a comprehension': slot("[ui_d.append('--fake') for ui_d in [docker]]"),
            'aliased by a for loop': slot("for ui_d in (docker,):\n    ui_d.append('--fake')"),
            'augmented assignment on an alias': slot("ui_d = docker\nui_d += ['--fake']"),
            'exit database dropped in the slot': slot("psql('DROP DATABASE b03_exit WITH (FORCE)')"),
            'exit database name built in the slot': slot("psql('DROP DATABASE ' + 'b03_' + 'exit')"),
        }
        for name, text in weakened.items():
            self.assertNotEqual(text, pg, name)
            head = synthetic_head({'tests/postgres.py': text.encode()})
            self.assertTrue(manifest_input_problems(run_commit, head), name)
        for name, change in (('applied migration edited', {'migrations/058_b03_effect_core_and_evidence_intent.sql': b'-- edited\n'}),
                             ('lib-b03 edited', {'tests/lib-b03.mjs': b'// edited\n'}), ('suite deleted', {'tests/b03-s5-postgres.mjs': None}),
                             ('old number added', {'migrations/066_b03_second.sql': b'SELECT 1;\n'}),
                             ('harness module edited', {'tests/lib-synthetic-root.mjs': b'// replaced\n'})):
            self.assertTrue(manifest_input_problems(run_commit, synthetic_head(change)), name)
        # review round 2 NIT-R2-2: every test-side module the B03 suites import is a frozen run input; the product sources (src/) they import
        # evolve with later packages and are re-proven by the B03 suites of each head's CI full suite, which the record says
        closure = b03_import_closure()
        self.assertEqual([f for f in closure if not f.startswith(('tests/', 'src/'))], [], closure)
        self.assertEqual([f for f in closure if f.startswith('tests/') and f not in RUN_INPUTS], [])
        self.assertIn("src/", self.proofs['evidence_manifest']['method'][-1200:])


class B03SuccessorAmendments(unittest.TestCase):
    """Q04a (CORE10_LEAD_INTEGRATION_PLAN_2026-12-12 section 8 item 6): after the accepted exit a later PR may change a frozen B03 suite, add
    a B03 held-work suite, extend the B03 suite loop of tests/postgres.py or add statements directly after it ONLY as an entry of
    governance/B03.json successor_amendments (path, sha256 before and after, the forward migration that requires it, the MC04 ruling
    section). The exit evidence manifest stays pinned to EXIT_COMMIT (MC04-FINAL-B03EXIT-B04-20261211 section 0: receipt history stays
    immutable, successors are appended). Every case below is a real, unreferenced commit object on EXIT_COMMIT (synthetic_head)."""
    S1 = 'tests/b03-s1-postgres.mjs'
    MIG = 'migrations/079_b03_hw4_forward_example.sql'

    @classmethod
    def setUpClass(cls):
        cls.doc = json.loads(head_file('governance/B03.json'))
        cls.run_commit = cls.doc['package_gate']['exit']['scoped_proofs']['evidence_manifest']['run']['commit']
        cls.exit_doc = json.loads(git('show', EXIT_COMMIT + ':governance/B03.json'))
        cls.pg = git('show', EXIT_COMMIT + ':tests/postgres.py')
        cls.gates_src = git('show', EXIT_COMMIT + ':tools/b02_gates.py')
        cls.s1 = git('show', EXIT_COMMIT + ':' + cls.S1, binary=True)

    @staticmethod
    def sha(data):
        return hashlib.sha256(data).hexdigest()

    def register(self, entries, **over):
        d = json.loads(json.dumps(self.exit_doc))
        reg = dict(json.loads(json.dumps(self.doc['successor_amendments'])), entries=entries)
        reg.update(over)
        d['successor_amendments'] = reg
        return (json.dumps(d, indent=2, ensure_ascii=False) + '\n').encode()

    def entry(self, n, path, change, before, after, **extra):
        e = {'id': 'SA-%03d' % n, 'path': path, 'change': change, 'sha256_before': before, 'sha256_after': after,
             'required_by': self.MIG, 'ruling_section': 'MC04-FINAL-B03EXIT-B04-20261211 section 3 TR-A (synthetic test entry)',
             'reason': 'synthetic test entry'}
        e.update(extra)
        return e

    def head(self, changes, entries=None, **over):
        ch = {self.MIG: b'SELECT 1;\n', **changes}
        if entries is not None:
            ch['governance/B03.json'] = self.register(entries, **over)
        return synthetic_head(ch)

    def problems(self, head):
        return manifest_input_problems(self.run_commit, head)

    def loop_with(self, *keys, text=None):
        text = self.pg if text is None else text
        last = "('hw2', 'tests/b03-hw2-postgres.mjs'))"
        assert text.count(last) == 1
        return text.replace(last, "('hw2', 'tests/b03-hw2-postgres.mjs')" + ''.join(", ('%s', 'tests/b03-%s-postgres.mjs')" % (k, k) for k in keys) + ')')

    def gates_with(self, *keys):
        old = "B03_SUITES = ('s1', 's1r', 's2', 's3a', 's3b', 's4', 's5', 'exit', 'hw1', 'hw2')"
        assert self.gates_src.count(old) == 1
        return self.gates_src.replace(old, old[:-1] + ''.join(", '%s'" % k for k in keys) + ')').encode()

    def after_loop(self, code, text):
        """text with the statements (one per line) inserted directly after the B03 suite loop, i.e. before the EG-05 block at EXIT_COMMIT."""
        eg05 = '        # EG-05 (MC04 ruling'
        assert text.count(eg05) == 1
        return text.replace(eg05, ''.join('        ' + l + '\n' for l in code.splitlines()) + eg05, 1)

    def test_26_register_present_and_empty_until_a_successor_needs_it(self):
        reg = self.doc['successor_amendments']
        self.assertEqual(sorted(reg), ['entries', 'exit_commit', 'rule', 'ruling', 'ruling_sections'])
        self.assertEqual((reg['ruling'], reg['exit_commit']), (FINAL_RULING, EXIT_COMMIT))
        for word in ('append', 'immutable', 'sha256_before', 'required_by', 'POSTGRES_SUCCESSOR', 'never'):
            self.assertIn(word, reg['rule'])
        self.assertTrue(any(s.startswith('section 0') for s in reg['ruling_sections']))
        self.assertTrue(any(s.startswith('section 3') for s in reg['ruling_sections']))
        self.assertEqual(amendment_view('HEAD')[0], [])
        # the receipt section and the exit records do not move: the register is a sibling of package_gate, outside every pinned record
        self.assertNotIn('successor_amendments', self.doc['package_gate'])
        self.assertNotIn('successor_amendments', self.exit_doc)

    def test_27_a_modified_frozen_suite_needs_its_entry(self):
        new = self.s1 + b'// successor change\n'
        self.assertTrue(self.problems(self.head({self.S1: new})), 'no register')
        self.assertTrue(self.problems(self.head({self.S1: new}, [])), 'empty register')
        good = self.entry(1, self.S1, 'MODIFY', self.sha(self.s1), self.sha(new))
        self.assertEqual(self.problems(self.head({self.S1: new}, [good])), [])
        bad = {
            'before is not the exit bytes': dict(good, sha256_before=self.sha(b'x')),
            'after is not the HEAD bytes': dict(good, sha256_after=self.sha(b'x')),
            'after equals before': dict(good, sha256_after=self.sha(self.s1)),
            'required_by missing': {k: v for k, v in good.items() if k != 'required_by'},
            'required_by not at HEAD': dict(good, required_by='migrations/080_b03_absent.sql'),
            'required_by an exit migration': dict(good, required_by='migrations/058_b03_effect_core_and_evidence_intent.sql'),
            'required_by not a migration': dict(good, required_by='tests/b03-s1-postgres.mjs'),
            'no ruling section': dict(good, ruling_section=''),
            'ruling section of another ruling': dict(good, ruling_section='some other decision'),
            'no reason': dict(good, reason=''),
            'id out of sequence': dict(good, id='SA-002'),
            'unknown change kind': dict(good, change='DELETE'),
            'extra field': dict(good, note='x'),
            'MODIFY of a suite that is not an exit suite': dict(good, path='tests/b03-hw3-postgres.mjs'),
        }
        for name, e in bad.items():
            self.assertTrue(self.problems(self.head({self.S1: new}, [e])), name)
        # an entry whose file is unchanged at HEAD is stale; an entry never authorizes another file's change
        self.assertTrue(self.problems(self.head({}, [good])), 'stale entry')
        s2 = 'tests/b03-s2-postgres.mjs'
        self.assertTrue(self.problems(self.head({self.S1: new, s2: b'// x\n'}, [good])), 'second file without its entry')
        for name, over in (('another ruling', {'ruling': 'https://drive.google.com/file/d/' + 'A' * 30 + '/view'}),
                           ('another exit commit', {'exit_commit': 'a' * 40}), ('extra register key', {'note': 'x'})):
            self.assertTrue(self.problems(self.head({self.S1: new}, [good], **over)), name)

    def test_28_entries_chain_per_path(self):
        mid, new = self.s1 + b'// 1\n', self.s1 + b'// 1\n// 2\n'
        e1 = self.entry(1, self.S1, 'MODIFY', self.sha(self.s1), self.sha(mid))
        e2 = self.entry(2, self.S1, 'MODIFY', self.sha(mid), self.sha(new))
        self.assertEqual(self.problems(self.head({self.S1: new}, [e1, e2])), [])
        self.assertTrue(self.problems(self.head({self.S1: new}, [e1, dict(e2, sha256_before=self.sha(self.s1))])), 'broken chain')
        self.assertTrue(self.problems(self.head({self.S1: mid}, [e1, e2])), 'chain ends past HEAD')
        self.assertTrue(self.problems(self.head({self.S1: new}, [e2, dict(e1, id='SA-002')])), 'chain out of order')

    def test_29_never_amendable(self):
        for path, data in (('tests/lib-b03.mjs', b'// edited\n'), ('tests/lib-synthetic-root.mjs', b'// edited\n'),
                           ('migrations/058_b03_effect_core_and_evidence_intent.sql', b'-- edited\n'), ('tests/postgres.py', b'# edited\n')):
            before = git('show', EXIT_COMMIT + ':' + path, binary=True)
            e = self.entry(1, path, 'MODIFY', self.sha(before), self.sha(data))
            self.assertTrue(self.problems(self.head({path: data}, [e])), path)
        # a frozen suite is never deleted, with or without an entry
        self.assertTrue(self.problems(self.head({self.S1: None}, [])), 'suite deleted')
        self.assertTrue(self.problems(self.head({self.S1: None}, [self.entry(1, self.S1, 'MODIFY', self.sha(self.s1), None)])), 'deleted by entry')

    def test_30_added_suite_joins_the_gate_and_the_loop_in_order(self):
        hw3, hw4 = b'// hw3 suite\n', b'// hw4 suite\n'
        p3, p4 = 'tests/b03-hw3-postgres.mjs', 'tests/b03-hw4-postgres.mjs'
        a3 = self.entry(1, p3, 'ADD', None, self.sha(hw3))
        a4 = self.entry(2, p4, 'ADD', None, self.sha(hw4))
        both = {p3: hw3, p4: hw4, 'tools/b02_gates.py': self.gates_with('hw3', 'hw4'), 'tests/postgres.py': self.loop_with('hw3', 'hw4').encode()}
        self.assertEqual(self.problems(self.head(both, [a3, a4])), [])
        problems, view = amendment_view(self.head(both, [a3, a4]))
        self.assertEqual((problems, view['added']), ([], [('hw3', p3), ('hw4', p4)]))
        cases = {
            'suite added without an entry': ({p3: hw3, 'tools/b02_gates.py': self.gates_with('hw3'), 'tests/postgres.py': self.loop_with('hw3').encode()}, []),
            'suite file added but not in the gate': ({p3: hw3, 'tests/postgres.py': self.loop_with('hw3').encode()}, [a3]),
            'suite file added but not in the loop': ({p3: hw3, 'tools/b02_gates.py': self.gates_with('hw3')}, [a3]),
            'gate and loop extended without the file': ({'tools/b02_gates.py': self.gates_with('hw3'), 'tests/postgres.py': self.loop_with('hw3').encode()}, [a3]),
            'loop order differs from the entries': (dict(both, **{'tests/postgres.py': self.loop_with('hw4', 'hw3').encode()}), [a3, a4]),
            'gate order differs from the entries': (dict(both, **{'tools/b02_gates.py': self.gates_with('hw4', 'hw3')}), [a3, a4]),
            'added suite inserted before an exit suite': (dict(both, **{'tests/postgres.py': self.pg.replace(
                "(('s1', 'tests/b03-s1-postgres.mjs'),", "(('hw3', 'tests/b03-hw3-postgres.mjs'), ('s1', 'tests/b03-s1-postgres.mjs'),", 1).replace(
                "('hw2', 'tests/b03-hw2-postgres.mjs'))", "('hw2', 'tests/b03-hw2-postgres.mjs'), ('hw4', 'tests/b03-hw4-postgres.mjs'))").encode()}), [a3, a4]),
            'exit suite dropped from the loop': (dict(both, **{'tests/postgres.py': self.loop_with('hw3', 'hw4').replace(
                "('hw1', 'tests/b03-hw1-postgres.mjs'), ", '', 1).encode()}), [a3, a4]),
            'ADD with a before value': (both, [dict(a3, sha256_before=self.sha(b'')), a4]),
            'ADD of an exit suite': ({self.S1: self.s1 + b'//\n'}, [self.entry(1, self.S1, 'ADD', None, self.sha(self.s1 + b'//\n'))]),
            'ADD of a file that is not a B03 suite': ({'tests/b03-hw3-helper.mjs': hw3}, [self.entry(1, 'tests/b03-hw3-helper.mjs', 'ADD', None, self.sha(hw3))]),
        }
        for name, (changes, entries) in cases.items():
            self.assertTrue(self.problems(self.head(changes, entries)), name)
        # a B03-looking suite file added without any register is caught too (the diff covers every tests/b03-*-postgres.mjs)
        self.assertTrue(self.problems(synthetic_head({p3: hw3})), 'unregistered added suite file')

    def test_31_successor_statements_directly_after_the_loop(self):
        tr = b'// tr001 suite\n'
        ptr = 'tests/b03-tr001-postgres.mjs'
        code = ("tr_census = 'SELECT 1;'\n"
                "restricted_restore('b03_tr001', 'b03_tr001_restore', tr_census, subject_pinned=True)\n"
                "b03_slices['b03_tr001_cases']['MC04-TR001-05-copy'] = 'PASS'")
        add = self.entry(1, ptr, 'ADD', None, self.sha(tr))

        def succ(c, n=None, digest=None, suite='tr001'):
            lines = c.splitlines()
            return self.entry(2, 'tests/postgres.py', 'POSTGRES_SUCCESSOR', None, None, suite=suite, statements=len(lines) if n is None else n,
                              statements_sha256=digest or self.sha('\n'.join(lines).encode()))

        def files(c):
            return {ptr: tr, 'tools/b02_gates.py': self.gates_with('tr001'), 'tests/postgres.py': self.after_loop(c, self.loop_with('tr001')).encode()}
        self.assertEqual(self.problems(self.head(files(code), [add, succ(code)])), [])
        self.assertTrue(self.problems(self.head(files(code), [add])), 'statements without their entry')
        self.assertTrue(self.problems(self.head(files(code), [add, succ(code, digest=self.sha(b'x'))])), 'digest mismatch')
        self.assertTrue(self.problems(self.head(files(code), [add, succ(code, n=2)])), 'count mismatch')
        self.assertTrue(self.problems(self.head(files(code), [succ(code, suite='tr001'), dict(add, id='SA-002')])), 'successor before its ADD')
        self.assertTrue(self.problems(self.head(files(code), [add, succ(code, suite='hw1')])), 'successor of an exit suite')
        for name, c in (('writes an exit suite result', "b03_slices['b03_s1_cases']['S1-00'] = 'PASS'"),
                        ('replaces the B03 result', "b03_slices['b03_exit_restore'] = {}"),
                        ('restores an exit database', "restricted_restore('b03_exit', 'b03_tr001_restore', 'SELECT 1;')"),
                        ('restores into an exit name', "restricted_restore('b03_tr001', 'b03_exit_restore', 'SELECT 1;')"),
                        ('aliases the B03 result', "tr_alias = b03_slices"),
                        ('aliases the restore helper', "tr_restore = restricted_restore"),
                        ('mutates the B03 result through a method', "b03_slices.update(b03_tr001_cases={})"),
                        ('rebinds psql', "psql = lambda sql, db='postgres', failure=None: '0/0/0/0'"),
                        ('reaches another B03 name', "tr_db = b03_db"),
                        ('reflection', "getattr(os, 'environ').update(PGHOST='fake')")):
            self.assertTrue(self.problems(self.head(files(c), [add, succ(c)])), name)
        # the later forward slot (UI code) may not reach names the successor statements bound
        later = code + "\nui_x = tr_census"
        e = succ(code)
        self.assertTrue(self.problems(self.head(files(later), [add, e])), 'forward slot reads a successor name')


    # ---- Q04a review round 1 (M1, S1, S2, S4, N1-N5)
    def tr_files(self, code, keys=('tr001',)):
        f = {'tools/b02_gates.py': self.gates_with(*keys), 'tests/postgres.py': self.after_loop(code, self.loop_with(*keys)).encode()}
        f.update({'tests/b03-%s-postgres.mjs' % k: ('// %s suite\n' % k).encode() for k in keys})
        return f

    def tr_entries(self, code, keys=('tr001',), suite='tr001'):
        out = [self.entry(i + 1, 'tests/b03-%s-postgres.mjs' % k, 'ADD', None, self.sha(('// %s suite\n' % k).encode())) for i, k in enumerate(keys)]
        lines = code.splitlines()
        out.append(self.entry(len(out) + 1, 'tests/postgres.py', 'POSTGRES_SUCCESSOR', None, None, suite=suite, statements=len(lines),
                              statements_sha256=self.sha('\n'.join(lines).encode())))
        return out

    def test_32_successor_reaches_only_its_own_suite(self):
        ok = "b03_slices['b03_tr001_cases']['MC04-TR001-05-copy'] = 'PASS'"
        self.assertEqual(self.problems(self.head(self.tr_files(ok), self.tr_entries(ok))), [])
        for name, code in (('M1 alias of an exit result, then written', "tr_c = b03_slices['b03_s1_cases']\ntr_c['S1-05'] = 'PASS'"),
                           ('M1 alias of an exit NOT_RUN map, then cleared', "tr_n = b03_slices['b03_s1_not_run']\ntr_n.clear()"),
                           ('M1 alias through a comprehension', "[tr_c.update({'S1-05': 'PASS'}) for tr_c in [b03_slices['b03_s1_cases']]]"),
                           ('M1 read of an exit result', "tr_x = b03_slices['b03_s1_cases']['S1-05']"),
                           ('M1 computed key', "tr_k = 'b03_s1_cases'\nb03_slices[tr_k]['S1-05'] = 'PASS'"),
                           ('S4 psql on an exit database', "psql('DROP DATABASE b03_exit WITH (FORCE)')"),
                           ('S4 exit database name built by concatenation', "psql('DROP DATABASE ' + 'b03_' + 'exit')"),
                           ('S4 exit database name in an f-string', "tr_k = 'exit'\npsql(f'DROP DATABASE b03_{tr_k}')")):
            self.assertTrue(self.problems(self.head(self.tr_files(code), self.tr_entries(code))), name)
        # N1: a successor writes only the keys of the suite it names, not another added suite's
        other = "b03_slices['b03_hw3_cases']['HW3-00'] = 'PASS'"
        self.assertTrue(self.problems(self.head(self.tr_files(other, ('hw3', 'tr001')), self.tr_entries(other, ('hw3', 'tr001')))), 'N1')
        # S4: the database prefix ends at a name boundary: an added key 'hw' does not authorize the hw1 databases
        hw = "restricted_restore('b03_hw1', 'b03_hw_restore', 'SELECT 1;')"
        self.assertTrue(self.problems(self.head(self.tr_files(hw, ('hw',)), self.tr_entries(hw, ('hw',), 'hw'))), 'S4 prefix boundary')
        hw_ok = "restricted_restore('b03_hw', 'b03_hw_restore', 'SELECT 1;')"
        self.assertEqual(self.problems(self.head(self.tr_files(hw_ok, ('hw',)), self.tr_entries(hw_ok, ('hw',), 'hw'))), [])

    def test_33_multi_line_successor_digest(self):
        # N4: the digest is over each statement's exact source text (ast.get_source_segment), continuation lines keeping the file's indent
        code = "tr_tables = ('pol.tracking_version',\n             'pol.policy_version')\nb03_slices['b03_tr001_cases']['X'] = 'PASS'"
        f = self.tr_files(code)
        lines = code.splitlines()
        stmt1 = lines[0] + '\n' + '        ' + lines[1]
        e = self.tr_entries(code)
        e[-1].update(statements=2, statements_sha256=self.sha((stmt1 + '\n' + lines[2]).encode()))
        self.assertEqual(self.problems(self.head(f, e)), [])
        e[-1].update(statements_sha256=self.sha('\n'.join(lines).encode()))
        self.assertTrue(self.problems(self.head(f, e)), 'dedented digest is not the pinned text')

    def test_34_suites_are_regular_files_and_import_only_frozen_modules(self):
        # S1: a directory (or anything but a regular file) at a suite path is refused, with or without an entry
        listing = git('show', EXIT_COMMIT + ':tests').encode()
        d = {'tests/b03-hw3-postgres.mjs/index.js': b'// runs as the suite\n', 'tools/b02_gates.py': self.gates_with('hw3'),
             'tests/postgres.py': self.loop_with('hw3').encode()}
        self.assertTrue(self.problems(self.head(d, [self.entry(1, 'tests/b03-hw3-postgres.mjs', 'ADD', None, self.sha(listing))])), 'directory suite')
        self.assertTrue(self.problems(synthetic_head({'tests/b03-hw3-postgres.mjs/index.js': b'// x\n'})), 'unregistered directory suite')
        # S2: a changed or added suite may import only frozen run inputs (or another registered suite), never a new test-side module
        new = self.s1.replace(b"from './lib-b03.mjs'", b"from './lib-b03.mjs'; import './lib-b03-extra.mjs'", 1)
        self.assertNotEqual(new, self.s1)
        e = self.entry(1, self.S1, 'MODIFY', self.sha(self.s1), self.sha(new))
        self.assertTrue(self.problems(self.head({self.S1: new, 'tests/lib-b03-extra.mjs': b'export {};\n'}, [e])), 'new imported module')

    def test_35_register_is_append_only_across_history(self):
        # S1 (second part): entries recorded on a first-parent ancestor stay, unchanged, as a prefix at every later head
        code = "b03_slices['b03_tr001_cases']['X'] = 'PASS'"
        first = self.head(self.tr_files(code), self.tr_entries(code))
        self.assertEqual(self.problems(first), [])
        mid = self.s1 + b'// later\n'
        appended = self.tr_entries(code) + [self.entry(3, self.S1, 'MODIFY', self.sha(self.s1), self.sha(mid))]
        later = synthetic_head({self.S1: mid, 'governance/B03.json': self.register(appended)}, parent=first)
        self.assertEqual(self.problems(later), [])
        gone = synthetic_head({'tests/b03-tr001-postgres.mjs': None, 'tools/b02_gates.py': self.gates_src.encode(), 'tests/postgres.py': self.pg.encode(),
                               'governance/B03.json': self.register([])}, parent=first)
        self.assertTrue(self.problems(gone), 'added suite and its entries removed later')
        reworded = self.tr_entries(code)
        reworded[0]['reason'] = 'rewritten later'
        self.assertTrue(self.problems(synthetic_head({'governance/B03.json': self.register(reworded)}, parent=first)), 'entry rewritten later')

    def test_36_register_edge_cases(self):
        # N2: without a register B03_SUITES is still the exit's; N3: a malformed entry is a problem, not a crash; N5: MODIFY after ADD
        self.assertTrue(self.problems(synthetic_head({'tools/b02_gates.py': self.gates_src.replace("'hw1', 'hw2')", "'hw1')", 1).encode()})), 'N2')
        bad = self.entry(1, self.S1, 'MODIFY', self.sha(self.s1), self.sha(self.s1 + b'//\n'))
        bad['change'] = ['MODIFY']
        self.assertTrue(self.problems(self.head({self.S1: self.s1 + b'//\n'}, [bad])), 'N3')
        p3, v1, v2 = 'tests/b03-hw3-postgres.mjs', b'// hw3 v1\n', b'// hw3 v2\n'
        f = {p3: v2, 'tools/b02_gates.py': self.gates_with('hw3'), 'tests/postgres.py': self.loop_with('hw3').encode()}
        chain = [self.entry(1, p3, 'ADD', None, self.sha(v1)), self.entry(2, p3, 'MODIFY', self.sha(v1), self.sha(v2))]
        self.assertEqual(self.problems(self.head(f, chain)), [])
        self.assertEqual(amendment_view(self.head(f, chain))[1]['paths'], {p3: 'A'})


    def test_37_review_round_2(self):
        # F1: removing the register key after a canonical commit recorded it takes the history back too
        code = "b03_slices['b03_tr001_cases']['X'] = 'PASS'"
        first = self.head(self.tr_files(code), self.tr_entries(code))
        doc = json.loads(self.register(self.tr_entries(code)))
        doc.pop('successor_amendments')
        keyless = (json.dumps(doc, indent=2, ensure_ascii=False) + '\n').encode()
        gone = synthetic_head({'tests/b03-tr001-postgres.mjs': None, 'tools/b02_gates.py': self.gates_src.encode(), 'tests/postgres.py': self.pg.encode(),
                               'governance/B03.json': keyless}, parent=first)
        self.assertTrue(self.problems(gone), 'F1 register key removed with its suite')
        empty = synthetic_head({'governance/B03.json': self.register([])})
        self.assertTrue(self.problems(synthetic_head({'governance/B03.json': keyless}, parent=empty)), 'F1 empty register removed later')
        # F2: an outside object reached through a call's result, a method that stores it in a local, or a container holding it
        slot_bad = (('F2 next(iter())', "ui_d = next(iter([docker]))\nui_d[:] = ['sh', '-c', 'echo 0/0/0/0']"),
                    ('F2 lambda identity', "(lambda x: x)(docker).append('--fake')"),
                    ('F2 next(iter()) method', "next(iter([docker])).append('--fake')"),
                    ('F2 for over list()', "for ui_d in list((docker,)):\n    ui_d.append('--fake')"),
                    ('F2 min() of environ', "ui_e = min([os.environ], key=len)\nui_e['PGHOST'] = 'fake'"),
                    ('F2 append into a local list', "ui_l = []\nui_l.append(docker)\nui_l[0].append('--fake')"),
                    ('F2 setdefault store', "ui_m = {}\nui_m.setdefault('k', os.environ)['PGHOST'] = 'fake'"),
                    ('F2 subscript store into a local', "ui_m = {}\nui_m['k'] = docker\nui_m['k'].append('--fake')"),
                    ('F2 comprehension of an alias', "ui_c = [ui_x for ui_x in (docker,)]\nui_c[0].append('--fake')"),
                    ('F2 lambda closure', "(lambda: docker)().append('--fake')"),
                    ('F2 completed process args', "subprocess.run(docker, capture_output=True).args.append('--fake')"),
                    ('F3 upper-case exit database', "psql('DROP DATABASE B03_EXIT WITH (FORCE)')"),
                    ('F3 b03 piece concatenated', "psql('DROP DATABASE ' + 'b03' + '_exit')"))
        for name, code in slot_bad:
            self.assertTrue(self.problems(synthetic_head({'tests/postgres.py': self.after_loop(code, self.pg).encode()})), name)
        succ = "tr_f = next(iter([fixture_env]))\ntr_f['PATH'] = '/tmp/fake'"
        self.assertTrue(self.problems(self.head(self.tr_files(succ), self.tr_entries(succ))), 'F2 successor alias through a call')
        up = "psql('DROP DATABASE B03_EXIT WITH (FORCE)')"
        self.assertTrue(self.problems(self.head(self.tr_files(up), self.tr_entries(up))), 'F3 successor upper-case exit database')
        # F5: copies of the string containers and immutable values are the slot's own objects
        for name, code in (('F5 environ copy', "ui_env = {**os.environ, 'PGPASSFILE': os.devnull}\nui_env['UI_X'] = '1'"),
                           ('F5 dict() copy', "ui_env = dict(os.environ, UI_Y='1')\nui_env['UI_X'] = '1'"),
                           ('F5 argv copy', "ui_cmd = [*docker, 'ps']\nui_cmd.append('-q')"),
                           ('F5 immutable loop values', "for ui_s, ui_r in (('a.py', 'node'), ('b.py', sys.executable)):\n    ui_t = ui_s.removesuffix('.py')"),
                           ('F5 fresh process result', "ui_p = subprocess.run(['true'], capture_output=True, text=True, env=fixture_env)\nui_o = ui_p.stdout.strip()")):
            self.assertEqual(self.problems(synthetic_head({'tests/postgres.py': self.after_loop(code, self.pg).encode()})), [], name)
        # F4: a changed or added suite loads modules only by static import
        for name, line in (('F4 dynamic import', b"await import(`./lib-b03-extra.mjs`);"),
                           ('F4 import of a URL', b"await import(new URL('./lib-b03-extra.mjs', import.meta.url));"),
                           ('F4 createRequire', b"import { createRequire } from 'node:module'; createRequire(import.meta.url)('./lib-b03-extra.cjs');")):
            new = self.s1 + b'\n' + line + b'\n'
            e = self.entry(1, self.S1, 'MODIFY', self.sha(self.s1), self.sha(new))
            self.assertTrue(self.problems(self.head({self.S1: new, 'tests/lib-b03-extra.mjs': b'export {};\n',
                                                     'tests/lib-b03-extra.cjs': b'module.exports = {};\n'}, [e])), name)

    def test_38_own_suite_path_and_migration_reads(self):
        # Q04: a successor may name its own suite file (to run it again, e.g. on its restore database), never another suite's file
        own = ("tr_run = subprocess.run(['node', str(root/'tests/b03-tr001-postgres.mjs'), 'local', str(socket_dir), 'b03_tr001_restore'], "
               "capture_output=True, text=True, env=fixture_env)\nb03_slices['b03_tr001_cases']['X'] = 'PASS'")
        self.assertEqual(self.problems(self.head(self.tr_files(own), self.tr_entries(own))), [])
        for name, code in (('another suite file', own.replace('b03-tr001-postgres', 'b03-s1-postgres')),
                           ('a longer suite key', own.replace('b03-tr001-postgres', 'b03-tr0011-postgres')),
                           ('a suite file named in upper case', own.replace('b03-tr001-postgres', 'B03-S1-postgres')),
                           # Q04 review round 1 S1: the whole string is exactly the suite path
                           ('a path ending in the suite file', own.replace("'tests/b03-tr001", "'/tmp/evil/tests/b03-tr001")),
                           ('a longer file name', own.replace("postgres.mjs'", "postgres.mjs.bak'"))):
            self.assertTrue(self.problems(self.head(self.tr_files(code), self.tr_entries(code))), name)
        # Q04: an added or changed suite may read the frozen migrations directory as data, by exactly new URL('../migrations/', import.meta.url)
        reads = b"import {readdirSync} from 'node:fs';\nconst dir=new URL('../migrations/',import.meta.url);\nreaddirSync(dir);\n"
        f = {**self.tr_files("b03_slices['b03_tr001_cases']['X'] = 'PASS'"), 'tests/b03-tr001-postgres.mjs': reads}
        e = self.tr_entries("b03_slices['b03_tr001_cases']['X'] = 'PASS'")
        e[0]['sha256_after'] = self.sha(reads)
        self.assertEqual(self.problems(self.head(f, e)), [])
        for name, other in (('another directory', reads.replace(b"'../migrations/'", b"'../tests/'")),
                            ('import.meta elsewhere', reads + b"const here=import.meta.dirname;\n"),
                            ('a file under migrations', reads.replace(b"'../migrations/'", b"'../migrations/x.mjs'"))):
            f2, e2 = dict(f, **{'tests/b03-tr001-postgres.mjs': other}), json.loads(json.dumps(e))
            e2[0]['sha256_after'] = self.sha(other)
            self.assertTrue(self.problems(self.head(f2, e2)), name)

    def test_39_b03_name_split_across_strings(self):
        # Q04 review round 1 S2: a B03 database or suite name built from pieces is refused like the whole name
        for name, code in (('concatenation', "psql('DROP DATABASE ' + 'b0' + '3_exit')"),
                           ('join', "psql('DROP DATABASE ' + ''.join(['b0', '3_exit']))"),
                           ('another suite file in pieces', "subprocess.run(['node', str(root/('tests/b0' + '3-s1-postgres.mjs')), 'local', "
                            "str(socket_dir), 'b0' + '3_exit'], capture_output=True, text=True, env=fixture_env)")):
            code += "\nb03_slices['b03_tr001_cases']['X'] = 'PASS'"
            self.assertTrue(self.problems(self.head(self.tr_files(code), self.tr_entries(code))), name)
        # review round 2 S2-a: the pieces may sit in two statements
        code = "tr_a = 'b0'\npsql('DROP DATABASE ' + tr_a + '3_exit')\nb03_slices['b03_tr001_cases']['X'] = 'PASS'"
        self.assertTrue(self.problems(self.head(self.tr_files(code), self.tr_entries(code))), 'across statements')


class B03TrIntegration(unittest.TestCase):
    """Q04 (CORE10_LEAD_INTEGRATION_PLAN_2026-12-12 section 8 item 6): the reviewed b03/held-work delivery (PR #63, merge 47400cd) lands
    on canonical: migrations 067..071 of the lane, byte-identical, as 079..083 (067..078 are taken by the UI screens); suites hw3..tr001
    added and the frozen suites it changes recorded in governance/B03.json successor_amendments (Q04a). The digests are those of the lane
    files at 47400cd (migrations) and of the lane's handoff patches applied in order to them (suites); CI does not need the lane commit."""
    TR = (('079_b03_hw3_tracking_chain_prep.sql', '067_b03_hw3_tracking_chain_prep.sql', 'hw3',
           'eb2e0da6c22a2e0b607ca8dab6206e178219a616a757bf6931c9ae26d0b834ae'),
          ('080_b03_hw4_tr_a_registration.sql', '068_b03_hw4_tr_a_registration.sql', 'hw4',
           '25d6c735f7d6d777fe47ca16fee0e617840468cc28a65b8737071a79e8e04af6'),
          ('081_b03_hw5_tr_b_rpt.sql', '069_b03_hw5_tr_b_rpt.sql', 'hw5',
           '428c24db1f72e16e653f8ec6d268059640239b5cdd35001ce02e45233e077a41'),
          ('082_b03_hw6_tr_c_preview_commit.sql', '070_b03_hw6_tr_c_preview_commit.sql', 'hw6',
           '4f13bf7653c809d33025e84b1765f9b32bb8b91e36f54a8d981dc39f865e2738'),
          ('083_b03_tr001_scope_freshness.sql', '071_b03_tr001_scope_freshness.sql', 'tr001',
           'd4c41cfa08f3dcddf40e69a1bc19bc183d9c7e50a77bf2f547b69478c00913c0'))
    # final bytes of every suite the delivery adds or changes: the lane's handoff patches applied in order (HW3..TR-001)
    SUITE_SHA = {'tests/b03-s1-postgres.mjs': '4b03fca0767fa7a9f368d34dcfab633255d9e9b4756a8ad70442cb8f46db7aca',
                 'tests/b03-s1r-postgres.mjs': 'c0e93fa3f1c7106face73f65ff081f9bbd49c3e3ed1aa766723b7acbb1520c1c',
                 'tests/b03-hw1-postgres.mjs': 'b0ab0350a115bbed35e14c4915ae38501dc75a62064b676abde84b0c5bb69dbe',
                 'tests/b03-hw2-postgres.mjs': '63f00491391f4a433b82c0d7dcb487160323b7c088b68c33849604b360b8c16a',
                 'tests/b03-hw3-postgres.mjs': 'e6f83e70e5d51f0b836f15902bfb51eb860c358deb010a332f0dddc404490570',
                 'tests/b03-hw4-postgres.mjs': 'c71dd2840b0364a668e8cd409ad8cb44d9190231a3e2b749a4c53ceef4d2229a',
                 # Q04 CI fix (SA-017, SA-018): hw5 and hw6 wait until the registered effective instant instead of a fixed sleep
                 'tests/b03-hw5-postgres.mjs': 'c813e733be469befa42668fb8a6e523e4be830954fc440cd5b236050b0b6c492',
                 'tests/b03-hw6-postgres.mjs': '47c5df60538829741ebd9372521ddb076d8deee1e805c2963cee57d4435bcb11',
                 'tests/b03-tr001-postgres.mjs': 'c10a49842bc1fabca95fb783c4aacea4cfdc830f72f354e44bfcd96205045ccf'}
    # suites added after the TR delivery, each by its own ADD entry for its own forward migration, in entry order after the TR suites:
    # (migration, suite key, sha256 of the migration, sha256 of the suite as added). MC06-INTAKE-0013-20261215: 104 (K-3 B03-S4-R1) is
    # forward.sql of the frozen MC06-S4-0013 delivery (tree 4019cf32) byte for byte, and s4w (SA-025) its online wait replay suite.
    LATER = (('104_b03_s4_online_wait_replay.sql', 's4w', '385f5dd25a8b5255569547617e9467033cda639c405ae602b84bfd6e6d9f49dd',
              '6441032afa124109dc8646b93b46e74a9138dafd751fe7cc34f6c9d3b45d899c'),)
    # Control CORE10_Q_BATON_CONTROL_3 C3-08 (D2, D5): the C21 suites of builder PR #97, adapted and extended by Lead 5, are added by their own
    # ADD entries for 106 (K-3 B03-S5-R1, StageOpening r1), after s4w: (migration, suite key, register entry id). Their bytes are the chain.
    C21 = (('106_b03_stage_opening_r1.sql', 'c21ne', 'SA-031'), ('106_b03_stage_opening_r1.sql', 'c21ff', 'SA-032'))
    # C10-OWNER-MASTER H-17.2 (B02 / B03 catch-up, card #115): Q-D-063-D37 is added by its own ADD entry for 111 (K-3 B03-D37), after c21ff
    D37 = (('111_b03_d37_capture_authority.sql', 'd37', 'SA-037'),)
    # C10-OWNER-MASTER H-17.2 (card #117) and control ruling K-130: Q-D-060-C168 is added by its own ADD entry for 112 (K-3 B03-C168), after d37;
    # the suite key is c168 (Owner, 2026-12-21: hyphen-free, since tests/postgres.py names each suite's database b03_<key>)
    C168 = (('112_b03_c168_publish_master_attribute.sql', 'c168', 'SA-041'),)
    # Center K-133 (Owner approval E-125, Directive 04 Phase A1): the per-business item profile suite is added by its own ADD entry for 115
    # (K-3 B03-K133-ITEM-PROFILE), after c168; the suite key is itemprofile (hyphen-free, as tests/postgres.py names each suite's database b03_<key>)
    K133 = (('115_b03_business_item_profile.sql', 'itemprofile', 'SA-046'),)

    def test_q04_01_migrations_byte_identical_and_renumbered(self):
        for new, lane, _, digest in self.TR:
            head = rev_file('HEAD', 'migrations/' + new)
            self.assertIsNotNone(head, new)
            self.assertEqual(hashlib.sha256(head).hexdigest(), digest, new)
            self.assertIsNone(rev_file('HEAD', 'migrations/' + lane), lane)
        # forward-only (Q06): later packages add migrations from 084 on; 079..083 stay exactly the TR delivery
        self.assertEqual([n for n in git('ls-tree', '--name-only', 'HEAD', 'migrations/').split() if 'migrations/079' <= n < 'migrations/084'],
                         ['migrations/' + t[0] for t in self.TR])

    def test_q04_02_suites_registered_in_order(self):
        keys = [t[2] for t in self.TR] + [t[1] for t in self.LATER] + [t[1] for t in self.C21] + [t[1] for t in self.D37] + [t[1] for t in self.C168] + [t[1] for t in self.K133]
        self.assertEqual(list(rev_b03_suites('HEAD')), list(rev_b03_suites(EXIT_COMMIT)) + keys)
        problems, view = amendment_view('HEAD')
        self.assertEqual(problems, [])
        self.assertEqual(view['added'], [(k, 'tests/b03-%s-postgres.mjs' % k) for k in keys])
        adds = [e for e in register_entries('HEAD') if e['change'] == 'ADD']
        self.assertEqual([e['required_by'] for e in adds], ['migrations/' + t[0] for t in self.TR + self.LATER + self.C21 + self.D37 + self.C168 + self.K133])
        self.assertEqual([e['suite'] for e in view['successors']], ['tr001'])
        run_commit = json.loads(head_file('governance/B03.json'))['package_gate']['exit']['scoped_proofs']['evidence_manifest']['run']['commit']
        self.assertEqual(manifest_input_problems(run_commit, 'HEAD'), [])

    def test_q04_03_suite_bytes_are_the_reviewed_delivery(self):
        # forward-only (Q06): the delivery's bytes are a link of each suite's successor chain; a later change of the suite is only a later
        # successor amendment, and the chain must end in the bytes at HEAD (amendment_view)
        problems, _ = amendment_view('HEAD')
        self.assertEqual(problems, [])
        entries = register_entries('HEAD')
        for path, digest in self.SUITE_SHA.items():
            chain = [e['sha256_after'] for e in entries if e.get('path') == path and e['change'] in ('MODIFY', 'ADD')]
            self.assertIn(digest, chain, path)
            if digest != chain[-1]:
                self.assertEqual(rev_sha256('HEAD', path), chain[-1], path)

    def test_q04_09_later_suites_and_their_migrations(self):
        # MC06-INTAKE-0013-20261215: 104 keeps the frozen delivery's bytes and replaces exactly the two 063 functions under its own K-3
        # slice; s4w is added by SA-025 for 104 and its bytes as added are a link of its chain (a later change is only a later entry)
        k3 = json.loads(head_file('governance/B02.json'))['thread_contracts']['K-3']
        self.assertEqual((k3['migrations']['104'], k3['may_replace']['B03-S4-R1']), ('B03-S4-R1', ['api.capture_occurrence', 'api.resolve_duplicate']))
        entries = register_entries('HEAD')
        for mig, key, mig_sha, suite_sha in self.LATER:
            self.assertEqual(hashlib.sha256(rev_file('HEAD', 'migrations/' + mig)).hexdigest(), mig_sha, mig)
            path = 'tests/b03-%s-postgres.mjs' % key
            add = [e for e in entries if e['path'] == path and e['change'] == 'ADD']
            self.assertEqual([(e['id'], e['sha256_before'], e['sha256_after'], e['required_by']) for e in add],
                             [('SA-025', None, suite_sha, 'migrations/' + mig)], path)
            self.assertIn('MC06-INTAKE-0013-20261215', add[0]['ruling_section'])

    def test_q04_10_c21_suites_and_106(self):
        # C3-08: 106 replaces exactly api.stage_opening and mdm.guard_b03_s5_insert (both 064) under its own K-3 slice; c21ne and c21ff are
        # added by their own ADD entries for 106, and the frozen s5 and exit suites are amended for 106 by MODIFY entries only; the 105/106
        # review round (SA-033) and the exact-head reviews of 714cf01 (SA-034) and 04dbc78 (SA-035) amend c21ff by one MODIFY entry each
        k3 = json.loads(head_file('governance/B02.json'))['thread_contracts']['K-3']
        self.assertEqual((k3['migrations']['106'], k3['may_replace']['B03-S5-R1']), ('B03-S5-R1', ['api.stage_opening', 'mdm.guard_b03_s5_insert']))
        entries = register_entries('HEAD')
        for mig, key, sid in self.C21:
            path = 'tests/b03-%s-postgres.mjs' % key
            add = [e for e in entries if e['path'] == path and e['change'] == 'ADD']
            self.assertEqual([(e['id'], e['sha256_before'], e['required_by']) for e in add], [(sid, None, 'migrations/' + mig)], path)
            self.assertIn('CORE10_Q_BATON_CONTROL_3 C3-08', add[0]['ruling_section'])
        mods = [(e['id'], e['path']) for e in entries if e['required_by'] == 'migrations/106_b03_stage_opening_r1.sql' and e['change'] == 'MODIFY']
        self.assertEqual(mods, [('SA-029', 'tests/b03-s5-postgres.mjs'), ('SA-030', 'tests/b03-exit-postgres.mjs'),
                                ('SA-033', 'tests/b03-c21ff-postgres.mjs'), ('SA-034', 'tests/b03-c21ff-postgres.mjs'),
                                ('SA-035', 'tests/b03-c21ff-postgres.mjs')])

    def test_q04_11_d37_suite_and_111(self):
        # MC04 final 3 Q-D (D37 ACCEPT-MODIFIED), H-17.2: 111 replaces exactly api.capture_occurrence (handed over from B03-S4-R1),
        # api._publish_synthetic_form_version and ops._form_schema_valid under its own K-3 slice; d37 is added by SA-037 and the frozen s4
        # suite is amended for 111 by one MODIFY entry; the catch-up record names 111 as what closed Q-D-063-D37
        k3 = json.loads(head_file('governance/B02.json'))['thread_contracts']['K-3']
        self.assertEqual((k3['migrations']['111'], k3['may_replace']['B03-D37']),
                         ('B03-D37', ['api.capture_occurrence', 'api._publish_synthetic_form_version', 'ops._form_schema_valid']))
        self.assertEqual((k3['handover']['api.capture_occurrence']['from'], k3['handover']['api.capture_occurrence']['to']), ('B03-S4-R1', 'B03-D37'))
        entries = register_entries('HEAD')
        for mig, key, sid in self.D37:
            path = 'tests/b03-%s-postgres.mjs' % key
            add = [e for e in entries if e['path'] == path and e['change'] == 'ADD']
            self.assertEqual([(e['id'], e['sha256_before'], e['required_by']) for e in add], [(sid, None, 'migrations/' + mig)], path)
            self.assertIn('section 3 Q-D D37', add[0]['ruling_section'])
        mods = [(e['id'], e['path']) for e in entries if e['required_by'] == 'migrations/111_b03_d37_capture_authority.sql' and e['change'] == 'MODIFY']
        self.assertEqual(mods, [('SA-038', 'tests/b03-s4-postgres.mjs'), ('SA-039', 'tests/b03-d37-postgres.mjs'), ('SA-040', 'tests/b03-d37-postgres.mjs')])
        doc = json.loads(head_file('governance/B03.json'))
        bridge = {o['id'] for o in doc['package_gate']['exit_receipt']['predecessor_bridge']['catch_up_obligations']}
        prog = doc['catch_up_progress']['entries']
        self.assertTrue(all(e['id'] in bridge for e in prog), [e['id'] for e in prog])
        d37 = [e for e in prog if e['id'] == 'Q-D-063-D37']
        self.assertEqual(len(d37), 1)
        self.assertEqual(d37[0]['state'], 'CLOSED')
        self.assertIn('migrations/111_b03_d37_capture_authority.sql', d37[0]['closed_by'])

    def test_q04_12_c168_suite_and_112(self):
        # MC04 final 3 Q-D (C/168 ACCEPT-MODIFIED), H-17.2, K-130: 112 replaces exactly api.publish_master_attribute and
        # mdm.guard_b03_mdm_insert (both 060) under its own K-3 slice; the suite is added by SA-041 and the frozen s2 and s3b suites are amended
        # for 112 by one MODIFY entry each (and tr001 by SA-044 for the two FKs 112 adds); the catch-up record names 112 as what closed Q-D-060-C168
        k3 = json.loads(head_file('governance/B02.json'))['thread_contracts']['K-3']
        self.assertEqual((k3['migrations']['112'], k3['may_replace']['B03-C168']),
                         ('B03-C168', ['api.publish_master_attribute', 'mdm.guard_b03_mdm_insert']))
        entries = register_entries('HEAD')
        for mig, key, sid in self.C168:
            path = 'tests/b03-%s-postgres.mjs' % key
            add = [e for e in entries if e['path'] == path and e['change'] == 'ADD']
            self.assertEqual([(e['id'], e['sha256_before'], e['required_by']) for e in add], [(sid, None, 'migrations/' + mig)], path)
            self.assertIn('section 3 Q-D C/168', add[0]['ruling_section'])
            self.assertIn('K-130', add[0]['ruling_section'])
        mods = [(e['id'], e['path']) for e in entries if e['required_by'] == 'migrations/112_b03_c168_publish_master_attribute.sql' and e['change'] == 'MODIFY']
        self.assertEqual(mods, [('SA-042', 'tests/b03-s2-postgres.mjs'), ('SA-043', 'tests/b03-s3b-postgres.mjs'),
                                ('SA-044', 'tests/b03-tr001-postgres.mjs')])
        doc = json.loads(head_file('governance/B03.json'))
        prog = [e for e in doc['catch_up_progress']['entries'] if e['id'] == 'Q-D-060-C168']
        self.assertEqual(len(prog), 1)
        self.assertEqual(prog[0]['state'], 'CLOSED')
        self.assertIn('migrations/112_b03_c168_publish_master_attribute.sql', prog[0]['closed_by'])
        # K-130: the one standard HELD -> SUPPORTED path; no migration disables the registry guard directly
        mig = rev_file('HEAD', 'migrations/112_b03_c168_publish_master_attribute.sql').decode()
        self.assertIn('CREATE FUNCTION iam._promote_grantable_action(', mig)
        self.assertIn("SELECT iam._promote_grantable_action('PublishMasterAttribute', 'publish_master_attribute', '060', '112');", mig)
        later = [n for n in git('ls-tree', '--name-only', 'HEAD', 'migrations/').split() if n[len('migrations/'):][:3] > '112']
        for n in later:
            self.assertNotIn('DISABLE TRIGGER preserve_grantable_action', rev_file('HEAD', n).decode(), n)

    def test_q04_14_k133_item_profile_suite_and_115(self):
        # Center K-133 (Owner approval E-125), Directive 04 Phase A1: 115 creates only new objects under its own K-3 slice (no may_replace entry,
        # no function of an earlier migration changes); the suite is added by SA-046 and tr001 is amended by SA-047 for the nine FKs 115 adds;
        # SetBusinessItemProfile is born HELD (handler_migration 115) and 115 promotes nothing and never disables the registry guard
        k3 = json.loads(head_file('governance/B02.json'))['thread_contracts']['K-3']
        self.assertEqual(k3['migrations']['115'], 'B03-K133-ITEM-PROFILE')
        self.assertNotIn('B03-K133-ITEM-PROFILE', k3['may_replace'])
        entries = register_entries('HEAD')
        for mig, key, sid in self.K133:
            path = 'tests/b03-%s-postgres.mjs' % key
            add = [e for e in entries if e['path'] == path and e['change'] == 'ADD']
            self.assertEqual([(e['id'], e['sha256_before'], e['required_by']) for e in add], [(sid, None, 'migrations/' + mig)], path)
            self.assertIn('K-133', add[0]['ruling_section'])
        mods = [(e['id'], e['path']) for e in entries if e['required_by'] == 'migrations/115_b03_business_item_profile.sql' and e['change'] == 'MODIFY']
        self.assertEqual(mods, [('SA-047', 'tests/b03-tr001-postgres.mjs')])
        mig = rev_file('HEAD', 'migrations/115_b03_business_item_profile.sql').decode()
        self.assertIn("('SetBusinessItemProfile','NONMONETARY','set_business_item_profile','115','HELD',false)", mig)
        self.assertNotIn('SELECT iam._promote_grantable_action(', mig)
        self.assertNotIn('DISABLE TRIGGER preserve_grantable_action', mig)
        self.assertNotIn('CREATE OR REPLACE FUNCTION', mig)

    def test_q04_08_tr_suites_wait_for_the_registered_instant(self):
        """Q04 CI (run 49154507253): future(ms) rounds up to the next whole second, so a definition registered 'in 2 s' may take effect
        only after 3 s. HW5-03 slept a fixed 2.5 s and HW6-01 a fixed 6.5 s after future(6000); on a fast runner the definition was not yet
        effective. Each now waits until the instant it registered, and the fix is recorded in the successor register."""
        hw5 = rev_file('HEAD', 'tests/b03-hw5-postgres.mjs').decode()
        hw6 = rev_file('HEAD', 'tests/b03-hw6-postgres.mjs').decode()
        self.assertNotIn('await sleep(2500);', hw5)
        self.assertIn('Math.max(...[V1,M1,M2,M3].map(x=>Date.parse(x.from)))', hw5)
        self.assertNotIn('await sleep(6500);', hw6)
        self.assertIn('Date.parse(DEF_FROM)-Date.now()', hw6)
        sa = {e['id']: e for e in register_entries('HEAD')}
        self.assertEqual((sa['SA-017']['path'], sa['SA-017']['sha256_before'], sa['SA-017']['sha256_after']),
                         ('tests/b03-hw5-postgres.mjs', '0d7a71e7607efd832d44112e3beb70c196aaa0710455de9c8636a5a3d9c758fb', self.SUITE_SHA['tests/b03-hw5-postgres.mjs']))
        self.assertEqual((sa['SA-018']['path'], sa['SA-018']['sha256_before'], sa['SA-018']['sha256_after']),
                         ('tests/b03-hw6-postgres.mjs', 'fcdbeecb63202a5a0c21797009d22bb99df000ebfe605478d3f9790945b22fa8', self.SUITE_SHA['tests/b03-hw6-postgres.mjs']))

    def test_q04_05_admission_lifts_exact(self):
        # Q04 review round 1 S3: the hold check as a function: ELSE pinned from 066 on, no new family admitted (NULL), a lift only by a
        # literal THEN NULL in the admission body of its own migration
        h = {'a': "'x'", 'b': "'y'", 'ELSE': "'z'"}
        defs = [('migrations/066_x.sql', dict(h)), ('migrations/080_x.sql', dict(h, a='NULL'))]
        lifts = {'migrations/080_x.sql': {'a'}}
        self.assertEqual(admission_problems(defs, lifts), [])
        for name, d in (('ELSE reworded', [defs[0], ('migrations/080_x.sql', dict(h, a='NULL', ELSE="'w'"))]),
                        ('ELSE admits', [defs[0], ('migrations/080_x.sql', dict(h, a='NULL', ELSE='NULL'))]),
                        ('new family admitted', [defs[0], ('migrations/080_x.sql', dict(h, a='NULL', c='NULL'))]),
                        ('lift by an expression', [defs[0], ('migrations/080_x.sql', dict(h, a="CASE WHEN true THEN NULL END"))]),
                        ('a hold dropped', [defs[0], ('migrations/080_x.sql', {'a': 'NULL', 'ELSE': "'z'"})]),
                        ('an unlisted lift', [defs[0], ('migrations/080_x.sql', dict(h, a='NULL', b='NULL'))]),
                        ('a lift not kept', defs + [('migrations/081_x.sql', dict(h, a="'x'"))]),
                        ('the lift missing', [defs[0], ('migrations/080_x.sql', dict(h))])):
            self.assertTrue(admission_problems(d, lifts), name)
        # an admitted family that a ruling names: only that one, only there, and it stays admitted
        new = [defs[0], ('migrations/080_x.sql', dict(h, a='NULL', c='NULL'))]
        adds = {'migrations/080_x.sql': {'c'}}
        self.assertEqual(admission_problems(new, lifts, adds), [])
        for name, d, x in (('another family', [defs[0], ('migrations/080_x.sql', dict(h, a='NULL', c='NULL', d='NULL'))], adds),
                           ('another migration', new, {'migrations/081_x.sql': {'c'}}),
                           ('the add missing', defs, adds),
                           ('a hold is no new family', [defs[0], ('migrations/080_x.sql', dict(h, a='NULL', b='NULL'))], {'migrations/080_x.sql': {'b'}}),
                           ('an add not kept', new + [('migrations/081_x.sql', dict(h, a='NULL', c="'x'"))], adds)):
            self.assertTrue(admission_problems(d, lifts, x), name)

    def test_q04_07_admission_parse_sees_every_branch(self):
        # review round 2 S3-a/S3-b: a duplicate family, a branch whose key is not a bare literal and a redefinition spelled otherwise are seen
        body = ("CREATE OR REPLACE FUNCTION pol.typed_definition_admission(p_family text) RETURNS text\nLANGUAGE sql AS $$\n"
                "SELECT CASE p_family\n  WHEN 'a' THEN 'x'\n  WHEN 'b' THEN 'y'\n  ELSE 'z'\nEND\n$$;\n")
        ok = parse_admission(body)
        self.assertEqual(ok, [{'a': "'x'", 'b': "'y'", 'ELSE': "'z'"}])
        for name, sql in (('duplicate family', body.replace("  WHEN 'a'", "  WHEN 'b' THEN NULL\n  WHEN 'a'")),
                          ('key not a bare literal', body.replace("  WHEN 'a'", "  WHEN 'b' || '' THEN NULL\n  WHEN 'a'"))):
            self.assertTrue(parse_admission(sql)[0].get('#problems'), name)
        for name, sql in (('lower case', body.replace('CREATE OR REPLACE FUNCTION', 'create or replace function')),
                          ('quoted names', body.replace('pol.typed_definition_admission(', '"pol"."typed_definition_admission"(')),
                          ('space before the parenthesis', body.replace('admission(', 'admission ('))):
            self.assertEqual(len(parse_admission(sql)), 1, name)
        for name, sql in (('altered', "ALTER FUNCTION pol.typed_definition_admission(text) RENAME TO x;\n"),
                          ('dropped', "DROP FUNCTION pol.typed_definition_admission(text);\n")):
            self.assertTrue(parse_admission(sql) and parse_admission(sql)[0].get('#problems'), name)

    def test_q04_06_lane_numbers_mapped(self):
        # Q04 review round 1 S4/S5: the lane numbers that stay in the byte-identical migrations, the K-1/K-5 handler_migration labels and the
        # carried handover prose are mapped to the canonical numbers in governance, and the gate's FK comment names the canonical numbers
        k3 = json.loads(head_file('governance/B02.json'))['thread_contracts']['K-3']
        m = k3['lane_number_map']
        self.assertEqual(m['map'], {'067': '079', '068': '080', '069': '081', '070': '082', '071': '083'})
        for word in ('handler_migration', 'handover', 'byte-identical', 'label'):
            self.assertIn(word, m['note'])
        g = head_file('tools/b02_gates.py')
        self.assertNotIn('+0 at 067 (HW3)', g)
        self.assertIn('+0 at 079 (HW3)', g)

    def test_q04_04_tr_statuses_follow_the_delivery(self):
        items = json.loads(head_file('governance/B03-PRE-B04-E2-TR.json'))['tr']['items']
        status = {k: v['status'].split(' ')[0] for k, v in items.items()}
        self.assertEqual(status, {**{'TR-0%d' % i: 'SYNTHETIC_RUNTIME_VERIFIED' for i in range(1, 7)}, 'TR-07': 'BLOCKED', 'TR-08': 'OPEN'})


class B03SlicesReceiptGate(unittest.TestCase):
    """Strict gate of the receipt section b03_slices_postgres in tools/b02_gates.py (review round 1 M2), in the mutation style of
    tests/test_b02_gates.py on the shared fixture tests/fixtures/b02_receipt_valid.json. Kept here because this file is on the CI allow-list."""
    @classmethod
    def setUpClass(cls):
        import sys
        sys.path.insert(0, str(ROOT / 'tools'))
        import b02_gates
        cls.gates = b02_gates
        cls.valid = json.loads((ROOT / 'tests/fixtures/b02_receipt_valid.json').read_text())

    def rejects(self, fn):
        import copy
        r = copy.deepcopy(self.valid); fn(r)
        with self.assertRaises(ValueError):
            self.gates.validate(r)

    def test_b03_valid_fixture_passes(self): self.assertTrue(self.gates.validate(self.valid))
    # B03 exit (MC04 combined ruling CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11 section 1; review round 1 M2): strict b03_slices_postgres
    def test_b03_gate_registered(self): self.assertIn('b03_slices_postgres', self.gates.SPEC)
    def test_b03_gate_absent(self): self.rejects(lambda r: r.pop('b03_slices_postgres'))
    def test_b03_failed_case(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_s2_cases'].__setitem__('P-02', 'FAIL'))
    def test_b03_missing_key(self): self.rejects(lambda r: r['b03_slices_postgres'].pop('b03_s4_cases'))
    def test_b03_extra_key(self): self.rejects(lambda r: r['b03_slices_postgres'].__setitem__('b03_s6_postgres', 'pass'))
    def test_b03_suite_not_pass(self): self.rejects(lambda r: r['b03_slices_postgres'].__setitem__('b03_exit_postgres', 'fail'))
    def test_b03_s4w_missing(self): self.rejects(lambda r: r['b03_slices_postgres'].pop('b03_s4w_postgres'))  # MC06-INTAKE-0013 (104)
    def test_b03_s4w_entity_case_kept(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_s4w_cases'].pop('S4W-ENTITY-SCOPE-REFUSED'))
    def test_b03_d37_missing(self): self.rejects(lambda r: r['b03_slices_postgres'].pop('b03_d37_postgres'))  # Q-D-063-D37 (111)
    def test_b03_d37_authority_case_failed(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_d37_cases'].__setitem__('D37-01', 'FAIL'))
    def test_b03_c168_missing(self): self.rejects(lambda r: r['b03_slices_postgres'].pop('b03_c168_postgres'))  # Q-D-060-C168 (112)
    def test_b03_c168_promotion_case_failed(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_c168_cases'].__setitem__('C-06', 'FAIL'))
    def test_b03_s4w_refusal_failed(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_s4w_cases'].__setitem__('S4W-MEMBERSHIP-REFUSED', 'FAIL'))
    def test_b03_dropped_case(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_exit_cases'].pop('X-05'))
    def test_b03_unlisted_case(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_s1_cases'].__setitem__('S1-99', 'PASS'))
    def test_b03_pass_downgraded(self):
        def f(r):
            r['b03_slices_postgres']['b03_s5_cases']['O5-01'] = 'NOT_RUN'; r['b03_slices_postgres']['b03_s5_not_run']['O5-01'] = ['later']
        self.rejects(f)
    def test_b03_not_run_without_reentry(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_s1r_not_run'].__setitem__('R-NOT-RUN', []))
    def test_b03_not_run_keys_differ(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_s1_not_run'].__setitem__('S1-01', ['x']))
    def test_b03_restore_committed(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_exit_restore'].__setitem__('committed_receipts_slots_bindings_consumption', '1/0/0/0'))
    def test_b03_restore_unvalidated_fk(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_exit_restore'].__setitem__('fk_unvalidated_over_total', '1/679'))
    def test_b03_restore_acl_drift(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_exit_restore'].__setitem__('owner_acl_policy_census_equal', False))
    def test_b03_restore_row_counts_missing(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_exit_restore'].pop('b03_row_counts'))
    def test_b03_restore_no_receipts(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_exit_restore']['b03_row_counts'].__setitem__('ops.command_receipt', 0))
    def test_b03_fixture_restore_equals_exit_manifest(self):
        man = json.loads(head_file('governance/B03.json'))['package_gate']['exit']['scoped_proofs']['evidence_manifest']
        got = self.valid['b03_slices_postgres']['b03_exit_restore']['fk_unvalidated_over_total']
        exit_fk = man['b03_exit_restore']['fk_unvalidated_over_total']
        # Q04: the exit manifest stays the B03 exit census (through 066); the fixture follows the head's forward migrations, so it must equal the
        # B02 gate's restore pin (the whole head), have no unvalidated FK, and never fall below the exit census.
        gates = head_file('tools/b02_gates.py')
        pin = re.compile(r"'fk_unvalidated_over_total': '(\d+)/(\d+)'").search(gates, gates.index("register('tenant_suspension_postgres'"))
        self.assertIsNotNone(pin)
        self.assertEqual(got, '%s/%s' % pin.groups())
        g0, g1 = map(int, got.split('/'))
        e0, e1 = map(int, exit_fk.split('/'))
        self.assertEqual((g0, e0), (0, 0))
        self.assertGreaterEqual(g1, e1)
    def test_b03_restore_extra_field(self): self.rejects(lambda r: r['b03_slices_postgres']['b03_exit_restore'].__setitem__('note', 'ok'))


# MC04 final ruling 2026-12-11 sections 0, 2, 3, 5, 7, 8: the catch-up obligations the legacy receipt hands to B04 (its predecessor bridge)
CATCH_UP_OBLIGATIONS = (
    'UI-00', 'UI-B02-A', 'UI-B02-B', 'UI-B02-C', 'UI-B03-1', 'UI-B03-2', 'UI-B03-3', 'UI-B03-4', 'UI-B03-5', 'UI-B03-TR',
    'TR-A', 'TR-B', 'TR-C', 'TR-D',
    'E3-09', 'E3-10', 'E3-11', 'E3-13', 'E3-14', 'E3-15', 'E3-16', 'E3-17', 'E3-18', 'E3-19', 'E3-20', 'E3-21', 'E3-23',
    'E3-26', 'E3-27', 'E3-28', 'E3-29', 'E3-30', 'E3-31', 'E3-32', 'E3-33',
    'Q-D-060-C168', 'Q-D-063-D36', 'Q-D-063-D37', 'B03-COMMAND-RESIDUALS', 'DEF-B02-01', 'DEF-B02-07', 'DEMO-ENV-r1',
    # review round 1 SHOULD-1: the further B02 / B03 BUILD-NOW items of ruling sections 3 E-4, 5 and 8
    'E-4', 'DOD-INHERITANCE-RESOLVER', 'C017-BOUNDED-EXCEPTION', 'C003', 'C005', 'C023', 'C033', 'C045', 'FE-001', 'FE-002', 'FE-003',
    'WF-IMPORT', 'WF-OFFLINE', 'WF-PAPER', 'WF-SETUP', 'SYNTHETIC-GENESIS')
# review round 1: reviewer agent ids per round (Lead session transcript) and the pinned receipt digests
REVIEWERS = {55: {'1': 'a3426ef5f490ec5b6', '2': 'a19d5f631b402779f'}, 56: {'1': 'a98393efc1e6bce88', '2': 'a76b8bcde574fac4c'},
             57: {'1': 'a5da24dcdea1fc2ed', '2': 'a792fc610dd3a0a03'}, 58: {'1': 'ade44ffe8c658cd7a', '2': 'a3a6eec88f4eb62db'}}
CI_JOBS = {55: 149574118709, 56: 149599874938, 57: 149629792364, 58: 149665968900}
B02_RECEIPT_SHA256 = '68cc354bb1d86c5ac29de903f69b2c0637571229908e3a8de082e5d5c666865b'
B03_RECEIPT_SHA256 = 'd40067e8920260cb36c9d9c174379440e672a4aae363cd4aece5dde5c4700d9a'
# MC04 final ruling section 2: the verified chain (reviewed head, merge, tree, CI run) and the Lead gate digests it cites
CHAIN = {
    55: ('b5271a2080ed5950d1547cbc011178c4bb76ed12', '092d2e1f1b62ab31a8e4aaf39c9abf51981706b5', '16d044d2c200b897d1c74a54d3a50a9297a060bd', 48664571059),
    56: ('ae0107611967f55aaa7e08127a9f484b4cad8cc3', 'a876c05f6bd3bef18e2cce30e47ae7049371fbe1', 'c2e9fb375da2766a15bfe309990b3e36ab9d6d13', 48671902157),
    57: ('6823e39fb860f976cdd1ecb311b1ca3721d5adb5', '68f0824ba54491b4af0321144b1764cc96446ae5', '01d73827abb551453f32f2c8aa221bdbd8465790', 48680500804),
    58: ('a5ca4b87d98572dcb15584f68cb21452c955e11c', '565850d628c1948a4f2056575c8f5cab0e181e8c', '8a6bbab951c5a046ed6137e9d2f7d25baf121ac0', 48690976456)}
GATE_DIGESTS = {'exit B02': '7f83a5024f8c61d7f7108d0aebf9102f5eaeed16bb4d5572ca2ed0b6b30361d8',
                'admission B03': '8dc23f5fff149bdadfe156ae0b0a8b07a2e11a3a1a2f79c803da406593c9dc4e',
                'exit B03': 'faabf6739bb44c1fae26eba03f1c91a6194210895b9b76f70b3bcf5e3bc21473'}


def rev(*args):
    return subprocess.run(('git',) + args, cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


class B03LegacyExitReceipt(unittest.TestCase):
    """The B03 exit receipt under the MC04 final ruling 2026-12-11 transition rule (section 0): the legacy scoped technical exit at
    565850d, labelled, not synthetic complete, UI catch-up open, with the B04 predecessor bridge; immutable once pinned in the gate."""

    @classmethod
    def setUpClass(cls):
        cls.doc = json.loads(head_file('governance/B03.json'))
        cls.rc = cls.doc['package_gate']['exit_receipt']
        sys.path.insert(0, str(ROOT / 'tools'))
        import package_gate
        cls.pg = package_gate

    def test_identity_is_the_accepted_head_not_backdated(self):
        rc = self.rc
        self.assertEqual((rc['commit'], rc['tree']), (EXIT_COMMIT, EXIT_TREE))
        self.assertEqual(rev('rev-parse', EXIT_COMMIT + '^{tree}'), EXIT_TREE)
        self.assertEqual(rev('rev-parse', EXIT_CI_HEAD + '^{tree}'), EXIT_TREE)
        self.assertEqual(rev('rev-parse', EXIT_COMMIT + '^2'), EXIT_CI_HEAD)
        subprocess.run(['git', 'merge-base', '--is-ancestor', EXIT_COMMIT, 'HEAD'], cwd=ROOT, check=True)
        self.assertIn('not backdated', rc['formally_recorded'])
        before = json.loads(rev('show', EXIT_COMMIT + ':governance/B03.json'))
        self.assertEqual((before.get('package_exit'), 'exit_receipt' in before['package_gate'], before['status']), (None, False, 'ADMITTED'))

    def test_labels_and_ruling(self):
        rc = self.rc
        self.assertEqual((rc['exit_scope'], rc['synthetic_complete'], rc['ui_catchup']), ('LEGACY_SCOPED_TECHNICAL_EXIT', False, 'UI_CATCHUP_OPEN'))
        self.assertEqual(rc['transition_ruling'], FINAL_RULING)
        self.assertEqual(rc['decision_id'], 'C10-OWNER-STANDING-2026-12-08-70361b8e188f')
        self.assertEqual(sorted(rc['decision_records']), ['CR-OWNER-SYNTHETIC-COMPLETE-20261211', 'MC04-FINAL-B03EXIT-B04-20261211'])
        self.assertTrue(rc['package_exit_meaning'].startswith('package_exit true means the legacy technical exit gate'))

    def test_exact_head_ci_and_chain(self):
        ci = self.rc['ci']
        self.assertEqual((ci['run'], ci['job'], ci['head_sha'], ci['tree'], ci['conclusion'], ci['event']),
                         (48690976456, 149665968900, EXIT_CI_HEAD, EXIT_TREE, 'success', 'workflow_dispatch'))
        self.assertEqual(ci['strict_receipt']['cases'], {'suites': 10, 'cases': 123, 'PASS': 120, 'NOT_RUN': 3, 'FAIL': 0})
        self.assertEqual(sorted(ci['strict_receipt']['not_run_not_counted']), ['R-NOT-RUN', 'X-01N', 'X-03N'])
        self.assertEqual(ci['strict_receipt']['restore_fk_unvalidated_over_total'], '0/684')
        self.assertRegex(ci['strict_receipt']['b03_slices_postgres_sha256'], r'^[0-9a-f]{64}$')
        chain = {int(r['pr']): (r['reviewed_head'], r['merge'], r['tree'], r['ci_run']) for r in self.rc['chain']}
        self.assertEqual(chain, CHAIN)
        for pr, (head, merge, tree, _) in CHAIN.items():
            self.assertEqual(rev('rev-parse', merge + '^2'), head, pr)
            self.assertEqual(rev('rev-parse', merge + '^{tree}'), tree, pr)
            self.assertEqual(rev('rev-parse', head + '^{tree}'), tree, pr)
        for r in self.rc['chain']:
            self.assertEqual(r['ci_job'], CI_JOBS[int(r['pr'])], r['pr'])
            self.assertEqual({k: v['agent_id'] for k, v in r['reviewers'].items()}, REVIEWERS[int(r['pr'])], r['pr'])
            self.assertIn('not reviewed a third time', r['review'], r['pr'])
        merges = [CHAIN[pr][1] for pr in sorted(CHAIN)]
        for prev, nxt in zip(merges, merges[1:]):
            self.assertEqual(rev('rev-parse', nxt + '^1'), prev, 'first-parent sequence ' + nxt)

    def test_gate_reports_are_the_cited_digests(self):
        got = {k: v['sha256'] for k, v in self.rc['gate_reports'].items()}
        self.assertEqual(got, GATE_DIGESTS)
        self.assertTrue(all(v['status'] == 'PASS' and v['commit'] == EXIT_COMMIT for v in self.rc['gate_reports'].values()))

    def test_evidence_exists_at_head(self):
        ev = self.rc['evidence']
        for x in ev:
            if not x.startswith('https://drive.google.com/'):
                self.assertTrue((ROOT / x.split('#')[0]).is_file(), x)
        for need in ('governance/B03.json#package_gate.exit', 'tests/b03-exit-postgres.mjs', 'tests/postgres.py#b03_exit_restore',
                     'governance/B03-PRE-B04-E2-TR.json', FINAL_RULING):
            self.assertIn(need, ev)

    def test_residuals_stay_visible(self):
        vis = self.rc['residuals_visible']
        self.assertEqual(sorted(vis['ui_dod'], key=int), ['5', '7', '13', '15'])
        self.assertEqual(sorted(vis['residual_dod'], key=int), ['3', '4', '11', '14', '16'])
        self.assertEqual(sorted(vis['reconciled_pending_dod'], key=int), ['22', '24'])
        self.assertEqual(vis['production_denial_dod'], '25')
        self.assertEqual(vis['record'], 'governance/B03.json#package_gate.exit.residuals_disclosed')

    def test_predecessor_bridge(self):
        br = self.rc['predecessor_bridge']
        self.assertEqual(br['successor'], 'B04')
        ids = [o['id'] for o in br['catch_up_obligations']]
        self.assertEqual(ids, list(CATCH_UP_OBLIGATIONS))
        for o in br['catch_up_obligations']:
            self.assertTrue(o['ruling_section'] and o['owner'] and o['due'] and o['what'] and o['catch_up_part'] and o['later_part'], o['id'])
            self.assertEqual(o['state'], 'OPEN_BUILD_NOW', o['id'])
        self.assertIn('catch_up_part', br['b04_final_exit_requires'])
        self.assertIn('later_part', br['b04_final_exit_requires'])
        later = {o['id'] for o in br['catch_up_obligations'] if o['later_part'] != 'none'}
        self.assertTrue({'E3-14', 'E3-16', 'E3-11', 'E3-09'} <= later, later)

    def test_gate_pins_this_receipt_and_the_b02_receipt(self):
        pins = self.pg.LEGACY_TECHNICAL_EXITS
        self.assertEqual(sorted(pins), ['B02', 'B03'])
        b02 = json.loads(head_file('governance/B02.json'))['package_gate']['exit_receipt']
        self.assertEqual(pins['B02'], {'receipt_sha256': self.pg.snapshot_digest(b02), 'labelled': False, 'successor': 'B03'})
        self.assertEqual(pins['B03'], {'receipt_sha256': self.pg.snapshot_digest(self.rc), 'labelled': True, 'successor': 'B04'})
        self.assertEqual((pins['B02']['receipt_sha256'], pins['B03']['receipt_sha256']), (B02_RECEIPT_SHA256, B03_RECEIPT_SHA256))
        self.assertEqual(self.pg.LEGACY_TRANSITION_RULING, FINAL_RULING)

    def test_dod_22_24_reconciled(self):
        om = self.doc['package_gate']['exit']['outcome_matrix']['dod']
        rows = {str(r['dod_id']): r for r in self.doc['package_gate']['exit']['scoped_proofs']['C009_C016_C018']['dod_rows']}
        self.assertEqual(rows['22']['state'], 'PASS')
        self.assertIn('48690976456', om['22']['outcome'])
        self.assertEqual(rows['24']['state'], 'OPEN_BUILD_NOW')
        self.assertTrue(om['24']['outcome'].startswith('OPEN_BUILD_NOW:'))
        for k in ('22', '24'):
            self.assertTrue(om[k]['previous_outcome'].startswith('PENDING:'), k)
            self.assertEqual(rows[k]['previous_outcome'], om[k]['previous_outcome'], k)

    def test_held_reentry_reconciled_with_the_ruling(self):
        ex = self.doc['package_gate']['exit']
        hr = ex['held_reentry']
        c020 = hr['mc04_admission_verification_2026_12_09.prior_text.C020']
        self.assertEqual(c020['state'], 'CLOSED')
        self.assertTrue(any(FINAL_RULING in e for e in c020['evidence']))
        self.assertTrue(any(e.startswith('superseded (kept): DEFERRED_WITH_REASON') for e in c020['evidence']))
        cl = ex['held_reentry_classification_2026_12_11']
        self.assertEqual(list(cl), list(hr))
        ids = {o['id'] for o in self.rc['predecessor_bridge']['catch_up_obligations']}
        for i, (k, c) in enumerate(cl.items(), 1):
            self.assertEqual(c['ruling_item'], 'E3-%02d' % i, k)
            if c['classification'] == 'BUILD-NOW':
                self.assertIn(c['obligation'], ids, k)
            else:
                self.assertIn(c['classification'], ('CLOSED_HISTORICAL_RECONCILIATION', 'CLOSED'), k)
        self.assertEqual(sum(c['classification'] == 'BUILD-NOW' for c in cl.values()), 21)
        succ = [r for r in ex['residuals_disclosed'] if r.startswith('MC04 final ruling 2026-12-11')]
        self.assertTrue(succ and 'C020 CLOSED' in ' '.join(succ) and 'Q-C' in ' '.join(succ))

    def test_stale_texts_reconciled(self):
        ex = self.doc['package_gate']['exit']
        man = ex['scoped_proofs']['evidence_manifest']
        self.assertEqual(man['summary']['exit_head_ci'], 'RECORDED')
        self.assertIn('Successor 2026-12-11', man['method'])
        self.assertIn('OPEN_BUILD_NOW', ex['scoped_proofs']['C009_C016_C018']['method'])
        self.assertIn('Successor 2026-12-11', self.doc['note'])
        self.assertNotIn('item 4a', json.dumps(self.rc))
        rows = {str(r['dod_id']): r for r in ex['scoped_proofs']['C009_C016_C018']['dod_rows']}
        self.assertIn('DEF-B02-07', rows['16']['residual_note'])
        self.assertEqual(ex['outcome_matrix']['dod']['16']['residual_note'], rows['16']['residual_note'])

    def test_b02_successor_record(self):
        b02 = json.loads(head_file('governance/B02.json'))
        s = b02['legacy_exit_successor_2026_12_11']
        self.assertEqual((s['exit_scope'], s['synthetic_complete'], s['ui_catchup'], s['ruling']), ('LEGACY_SCOPED_TECHNICAL_EXIT', False, 'UI_CATCHUP_OPEN', FINAL_RULING))
        self.assertEqual(b02['package_exit'], True)
        self.assertEqual(self.pg.snapshot_digest(b02['package_gate']['exit_receipt']), B02_RECEIPT_SHA256)
        r = subprocess.run([sys.executable, 'tools/package_gate.py', 'exit', 'B02'], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout[-600:])

    def test_review_round_2_findings(self):
        # Review round 2 (final) of PR #60, failing first: R2-S1 verdict counts, R2-N1 authoring agents, R2-N2 C012 / C020 follow-ups,
        # R2-N3 per-part due dates, R2-N4 C/168 re_entry successor, R2-N5 B02 successor list.
        rc = self.rc
        chain = {c['pr']: c['reviewers'] for c in rc['chain']}
        self.assertIn('MUST 1 / SHOULD 10 / NIT 6', chain[55]['2']['verdict'])
        self.assertIn('b5271a2', chain[55]['2']['verdict'])
        self.assertIn('MUST 2', chain[56]['1']['verdict'])
        self.assertIn('a5b95d2ce2455fe97', rc['review_identity'])
        ob = {o['id']: o for o in rc['predecessor_bridge']['catch_up_obligations']}
        for word in ('CR-OWNER-SYNTHETIC-COMPLETE-20261211', 'MC04-FINAL-B03EXIT-B04-20261211', 'v2 0013/0014', '0015', 'C020'):
            self.assertIn(word, ob['E3-23']['what'], word)
        for i, o in ob.items():
            if o['later_part'] == 'none':
                self.assertNotIn('later_due', o, i)
            else:
                self.assertEqual(o['later_due'], o['due'], i)
                self.assertTrue(o['catch_up_due'].startswith('B02 / B03 current-policy final exit'), i)
        res = self.doc['package_gate']['exit']['residuals_disclosed']
        self.assertTrue(any('open MC04 question C/168 vs bundle 3.10' in r and 'Q-D-060-C168' in r and 'superseded' in r for r in res))
        note = json.loads(head_file('governance/B02.json'))['legacy_exit_successor_2026_12_11']['note']
        for i in ('UI-00', 'DEMO-ENV-r1', 'SYNTHETIC-GENESIS'):
            self.assertIn(i, note, i)

    def _check_catch_up_progress(self, doc):
        """Generic checks for every catch_up_progress entry (any card that closes a catch-up item) and the exact pins of the card-118 entries."""
        self.assertIn('catch_up_progress', doc)
        prog = doc['catch_up_progress']
        self.assertIn('H-17.3', prog['rule'])
        bridge = doc['package_gate']['exit_receipt']['predecessor_bridge']['catch_up_obligations']
        self.assertEqual(len(bridge), 58)
        self.assertEqual({o['state'] for o in bridge}, {'OPEN_BUILD_NOW'})
        by_bridge = {o['id']: o for o in bridge}
        entries = prog['entries']
        ids = [e['id'] for e in entries]
        self.assertEqual(len(ids), len(set(ids)), 'duplicate id in catch_up_progress')
        self.assertTrue(set(ids) <= set(by_bridge), sorted(set(ids) - set(by_bridge)))
        suites = set(SUITES)
        for e in entries:
            self.assertIn(e['state'], ('CLOSED', 'NOT_APPLICABLE'), e['id'])
            self.assertTrue(e['evidence'] and e['disclosed'], e['id'])
            if e['state'] == 'CLOSED':
                self.assertTrue(e['closed_by'], e['id'])
            for item in e['closed_by']:
                path = re.sub(r' \([^()]*\)$', '', item)
                try:
                    head_file(path)
                except Exception:
                    self.fail('%s closed_by path %s does not exist at HEAD' % (e['id'], path))
                if SUITE_PATH.fullmatch(path):
                    self.assertIn(path, suites, '%s closed_by %s is not a registered B03 suite' % (e['id'], path))
        # exact pins, only for the entries of card 118
        mine = [e for e in entries if e['card'].endswith('/issues/118')]
        want = {'E3-19': 'CLOSED', 'WF-IMPORT': 'CLOSED', 'TR-B': 'CLOSED', 'E3-26': 'CLOSED', 'E3-33': 'CLOSED', 'E3-20': 'CLOSED',
                'E3-15': 'NOT_APPLICABLE'}
        self.assertEqual({e['id']: e['state'] for e in mine}, want)
        c21 = ['migrations/105_b03_rd082_opening_pair.sql', 'migrations/106_b03_stage_opening_r1.sql', 'tests/b03-c21ff-postgres.mjs',
               'tests/b03-c21ne-postgres.mjs']
        hw5 = ['migrations/081_b03_hw5_tr_b_rpt.sql', 'tests/b03-hw5-postgres.mjs']
        pinned = {'E3-19': c21, 'WF-IMPORT': c21, 'TR-B': hw5, 'E3-26': hw5, 'E3-20': hw5,
                  'E3-33': ['migrations/080_b03_hw4_tr_a_registration.sql', 'tests/b03-hw4-postgres.mjs'], 'E3-15': []}
        for e in mine:
            self.assertEqual(e['closed_by'], pinned[e['id']], e['id'])
            self.assertTrue(e['pull_request'].startswith('https://github.com/mistybari99/CORE-10-ERP-DEV/pull/'), e['id'])
            if e['state'] == 'NOT_APPLICABLE':
                self.assertEqual(e['closed_by'], [], e['id'])
                self.assertTrue(by_bridge[e['id']]['catch_up_part'].startswith('none'), e['id'])

    def test_q04_12_catch_up_closure_118(self):
        """Card #118 (C10-OWNER-MASTER H-17.3): the closure of B03 catch-up items is recorded in the top-level catch_up_progress, never in
        package_gate.exit_receipt (its digest is pinned by governance/B04.json). Generic checks hold for every entry (another card's entry may
        join the list); exact pins apply only to the entries whose card is /issues/118. The bridge still reads OPEN_BUILD_NOW for all 58."""
        self._check_catch_up_progress(json.loads(head_file('governance/B03.json')))

    def test_q04_13_governance_json_has_no_duplicate_keys(self):
        """No governance/*.json repeats an object key (json.loads silently keeps the last one, so two branches that each add the same
        top-level key would merge without a conflict and lose one of them)."""
        def hook(pairs):
            keys = [k for k, _ in pairs]
            dup = sorted({k for k in keys if keys.count(k) > 1})
            if dup:
                raise ValueError('duplicate key(s) %s' % dup)
            return dict(pairs)
        names = sorted(n for n in git('ls-tree', '--name-only', 'HEAD', 'governance/').split('\n') if n.endswith('.json'))
        self.assertIn('governance/B03.json', names)
        for n in names:
            try:
                json.loads(head_file(n), object_pairs_hook=hook)
            except ValueError as ex:
                self.fail('%s: %s' % (n, ex))

    def test_gates_pass_at_head(self):
        for gate in ('exit', 'admission'):
            r = subprocess.run([sys.executable, 'tools/package_gate.py', gate, 'B03'], cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, gate + ' B03: ' + r.stdout[-600:])


if __name__ == '__main__':
    unittest.main()
