"""Run one part of tests/postgres.py for the CI sharding pilot (evidence only; not a release gate).

tests/postgres.py stays byte-identical. The B03 exit record (tests/test_b03_exit_record.py) pins it to the accepted exit commit outside its
forward slot, so a part cannot be a flag inside it. Instead this driver parses the file and composes a run_suite for one part out of the
file's own statement and keyword nodes:

  core  run_suite without the UI block and the B04 block, and without their two receipt keywords (ui_slices, b04_slices_postgres)
  ui    run_suite's setup up to and including the first ledger proof (assert psql(ledger)==expected), the UI block, and a receipt made of
        the original keywords ui_slices, postgres, image and migrations
  b04   the same setup and ledger proof, the fixture_env statement, the B04 block, and a receipt made of the original keywords
        b04_slices_postgres, postgres, image and migrations

A block is the empty-dict assignment of its result name directly followed by the for loop over its suites. Each block, the ledger proof,
fixture_env and every receipt keyword must be found exactly once; a part's statements may read only names that its own selected statements,
run_suite or the module define; and after the blocks are removed nothing may still read them. Any other shape raises SelectionError before
anything runs. The 'all' part is tests/postgres.py itself, run unchanged, as b01.yml runs it."""
import ast, builtins, copy, hashlib, json, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'tests' / 'postgres.py'
PARTS = ('core', 'ui', 'b04')
CHAIN = ('postgres', 'image', 'migrations')
BLOCKS = {'ui': ('ui_slices', 'ui_slice'), 'b04': ('b04_slices', 'b04_slice')}
OWN = {'ui': 'ui_slices', 'b04': 'b04_slices_postgres'}


class SelectionError(ValueError):
    pass


def _one(items, what):
    if len(items) != 1:
        raise SelectionError(f'expected exactly one {what}, found {len(items)}')
    return items[0]


def _names(nodes, ctx):
    return {n.id for x in nodes for n in ast.walk(x) if isinstance(n, ast.Name) and isinstance(n.ctx, ctx)}


def _scope_walk(node):
    """ast.walk that does not enter a nested function, lambda or class: their bindings are not the enclosing scope's."""
    todo = [node]
    while todo:
        n = todo.pop()
        yield n
        if not isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            todo.extend(ast.iter_child_nodes(n))


def _defined(nodes):
    """Names the statements bind in their own scope (assignment targets, loop and with targets, def, class, import)."""
    found = set()
    for x in nodes:
        for n in _scope_walk(x):
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                found.add(n.id)
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                found.add(n.name)
            elif isinstance(n, (ast.Import, ast.ImportFrom)):
                found.update((a.asname or a.name).split('.')[0] for a in n.names)
    return found


def _first_name(target):
    if isinstance(target, ast.Tuple) and target.elts:
        target = target.elts[0]
    return target.id if isinstance(target, ast.Name) else None


def _block(body, result, loop_var):
    """The index of `result = {}` directly followed by `for loop_var, ... in ...:`, exactly once."""
    hits = [i for i in range(len(body) - 1)
            if isinstance(body[i], ast.Assign) and len(body[i].targets) == 1 and isinstance(body[i].targets[0], ast.Name)
            and body[i].targets[0].id == result and isinstance(body[i].value, ast.Dict) and not body[i].value.keys
            and isinstance(body[i + 1], ast.For) and _first_name(body[i + 1].target) == loop_var]
    i = _one(hits, f'{result} block')
    if sum(1 for s in body if result in _names([s], ast.Store)) != 1 or _first_name(body[i + 1].target) in _defined(body[:i]):
        raise SelectionError(f'{result} or its loop variable is bound outside its block')
    return i


def select(source):
    """Parse tests/postgres.py source and return what the parts are made of."""
    tree = ast.parse(source)
    rs = _one([n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'run_suite'], 'run_suite')
    main = tree.body[-1]
    if not (isinstance(main, ast.If) and ast.unparse(main.test) == "__name__ == '__main__'"):
        raise SelectionError('tests/postgres.py does not end with its __main__ block')
    try_ = _one([n for n in rs.body if isinstance(n, ast.Try)], 'try statement in run_suite')
    if rs.body[-1] is not try_:
        raise SelectionError('run_suite does not end with its try statement')
    body = try_.body
    ret = body[-1]
    if not (isinstance(ret, ast.Return) and isinstance(ret.value, ast.Call) and isinstance(ret.value.func, ast.Name)
            and ret.value.func.id == 'dict' and not ret.value.args and all(k.arg for k in ret.value.keywords)):
        raise SelectionError('run_suite does not end with return dict(keyword=...)')
    kw = {}
    for k in ret.value.keywords:
        if k.arg in kw:
            raise SelectionError(f'receipt keyword {k.arg} twice')
        kw[k.arg] = k
    for name in (*CHAIN, *OWN.values()):
        if name not in kw:
            raise SelectionError(f'receipt keyword {name} missing')
    proof = _one([i for i, s in enumerate(body) if isinstance(s, ast.Assert) and ast.unparse(s.test) == 'psql(ledger) == expected'][:1],
                 'ledger proof')
    env = _one([i for i, s in enumerate(body) if isinstance(s, ast.Assign) and [ast.unparse(t) for t in s.targets] == ['fixture_env']],
               'fixture_env statement')
    blocks = {part: _block(body, *BLOCKS[part]) for part in BLOCKS}
    if not proof < env < min(blocks.values()) or abs(blocks['ui'] - blocks['b04']) < 2:
        raise SelectionError('the ledger proof, fixture_env and the blocks are not in that order')
    return tree, rs, try_, kw, proof, env, blocks


def build(part, source):
    """The module tests/postgres.py would be if its run_suite were the given part, without its __main__ block."""
    if part not in PARTS:
        raise SelectionError(f'unknown part {part!r}')
    tree, rs, try_, kw, proof, env, blocks = select(source)
    body = try_.body
    block_ids = {j for i in blocks.values() for j in (i, i + 1)}
    if part == 'core':
        stmts = [s for j, s in enumerate(body[:-1]) if j not in block_ids]
        keywords = [k for k in body[-1].value.keywords if k.arg not in OWN.values()]
        leftover = _names(stmts, ast.Load) | {n.id for k in keywords for n in ast.walk(k.value) if isinstance(n, ast.Name)}
        hit = leftover & {name for pair in BLOCKS.values() for name in pair}
        if hit:
            raise SelectionError(f'core still reads {sorted(hit)} after the blocks are removed')
    else:
        i = blocks[part]
        stmts = body[:proof + 1] + ([body[env]] if part == 'b04' else []) + body[i:i + 2]
        keywords = [kw[OWN[part]], *(kw[c] for c in CHAIN)]
        # names local to a nested function, lambda or comprehension inside the selected statements count as their own
        nested = _names(stmts, ast.Store) | {a.arg for x in stmts for n in ast.walk(x) if isinstance(n, ast.arg) for a in [n]}
        available = (_defined(tree.body[:-1]) | _defined(rs.body[:-1]) | _defined(stmts) | nested | {a.arg for a in rs.args.args}
                     | set(dir(builtins)))
        missing = (_names(stmts, ast.Load) | {n.id for k in keywords for n in ast.walk(k.value) if isinstance(n, ast.Name)}) - available
        if missing:
            raise SelectionError(f'part {part} reads names its statements do not define: {sorted(missing)}')
    ret = ast.Return(value=ast.Call(func=ast.Name(id='dict', ctx=ast.Load()), args=[], keywords=keywords))
    new_try = ast.Try(body=[*stmts, ret], handlers=try_.handlers, orelse=try_.orelse, finalbody=try_.finalbody)
    new_rs = copy.copy(rs)
    new_rs.body = [*rs.body[:-1], new_try]
    module = ast.Module(body=[new_rs if s is rs else s for s in tree.body[:-1]], type_ignores=[])
    return ast.fix_missing_locations(copy.deepcopy(module))


def plan(part, source):
    """Line ranges of the statements a part runs from run_suite's try body, for the log and for review."""
    tree, rs, try_, kw, proof, env, blocks = select(source)
    run = build(part, source)
    rs_new = _one([n for n in run.body if isinstance(n, ast.FunctionDef) and n.name == 'run_suite'], 'run_suite')
    stmts = rs_new.body[-1].body[:-1]
    return {'part': part, 'source_sha256': hashlib.sha256(source.encode()).hexdigest(), 'statements': len(stmts),
            'lines': [[s.lineno, s.end_lineno] for s in stmts], 'receipt': [k.arg for k in rs_new.body[-1].body[-1].value.keywords]}


def run(part):
    source = SOURCE.read_text()
    code = compile(build(part, source), str(SOURCE), 'exec')
    namespace = {'__name__': 'ci_part_postgres', '__file__': str(SOURCE)}
    sys.path[0] = str(SOURCE.parent)  # what `python3 tests/postgres.py` puts first on the path; not this driver's own folder
    exec(code, namespace)  # the file's own statements, recomposed; see the module docstring
    try:
        print(json.dumps(namespace['suite'](), indent=2))
    except subprocess.CalledProcessError as failure:  # as tests/postgres.py's own __main__ block does
        err = failure.stderr or ''
        print(err if len(err) <= 8000 else err[:6000] + '\n...\n' + err[-2000:], file=sys.stderr)
        raise


def main(argv):
    if len(argv) == 2 and argv[0] == 'plan':
        print(json.dumps(plan(argv[1], SOURCE.read_text()), indent=2))
    elif len(argv) == 2 and argv[0] == 'run':
        run(argv[1])
    else:
        print('usage: ci_part.py plan|run core|ui|b04', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
