"""Run one part of tests/postgres.py for the CI sharding pilot (evidence only; not a release gate).

tests/postgres.py stays byte-identical. The B03 exit record (tests/test_b03_exit_record.py) pins it to the accepted exit commit outside its
forward slot, so a part cannot be a flag inside it. Instead this driver parses the file and composes a run_suite for one part out of the
file's own statement and keyword nodes:

  core  run_suite without the UI block and the B04 block, and without their two receipt keywords (ui_slices, b04_slices_postgres)
  ui    run_suite's setup up to and including the first ledger proof (assert psql(ledger)==expected), the UI block, and a receipt made of
        the original keywords ui_slices, postgres, image and migrations
  b04   the same setup and ledger proof, the fixture_env statement, the B04 block, and a receipt made of the original keywords
        b04_slices_postgres, postgres, image and migrations

A block is the empty-dict assignment of its result name directly followed by the for loop over its suites. Each block, fixture_env and
every receipt keyword must be found exactly once; the ledger proof is the first `assert psql(ledger) == expected`. No kept statement, kept
nested function or receipt keyword may read a name that a dropped statement binds where the full run would see it, and every name the
composed run_suite reads must resolve, scope by scope, to its own bindings, the module's or a builtin. Any other shape raises SelectionError
before anything runs. The 'all' part is tests/postgres.py itself, run unchanged, as b01.yml runs it.

The check covers name bindings only, not mutation of a shared object (a dropped `x[k] = v` or `x.append(v)` is not seen); run_suite
may not use global, nonlocal, match, an assignment expression, a class or async code. What the pilot proves is receipt-level equivalence: the joined part receipts equal the full run's receipt. A suite that takes another path
inside a part but still reports the same cases and results would not show; the ui and b04 suites set up their own roles and databases."""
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


SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)


def _scope_walk(node):
    """ast.walk that yields a nested function, lambda, class or comprehension but does not enter it: its bindings are its own."""
    todo = [node]
    while todo:
        n = todo.pop()
        yield n
        if n is node and isinstance(n, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)) or not isinstance(n, SCOPES):
            todo.extend(ast.iter_child_nodes(n))


def _defined(nodes):
    """Names the statements bind in their own scope (assignment, loop, with and except targets, def, class, import)."""
    found = set()
    for x in nodes:
        for n in _scope_walk(x):
            if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
                found.add(n.id)
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                found.add(n.name)
            elif isinstance(n, (ast.Import, ast.ImportFrom)):
                found.update((a.asname or a.name).split('.')[0] for a in n.names)
            elif isinstance(n, ast.ExceptHandler) and n.name:
                found.add(n.name)
    return found


def _scope_locals(node):
    """The names a nested scope binds for itself: its parameters, its comprehension targets and what its body binds."""
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
        a = node.args
        params = {x.arg for x in [*a.posonlyargs, *a.args, *a.kwonlyargs, *([a.vararg] if a.vararg else []), *([a.kwarg] if a.kwarg else [])]}
        body = node.body if isinstance(node.body, list) else [node.body]
        return params | _defined(body)
    if isinstance(node, ast.ClassDef):
        return _defined(node.body)
    return _defined([g.target for g in node.generators]) | _defined([node])


COMPREHENSIONS = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
# Constructs the part check does not model; none occurs in tests/postgres.py's run_suite, so meeting one refuses (driver review round 2, S2).
UNMODELLED = (ast.Global, ast.Nonlocal, ast.Match, ast.NamedExpr, ast.ClassDef, ast.AsyncFunctionDef, ast.Await)


def _free_reads(nodes, bound):
    """Every name read in nodes that no enclosing scope up to `bound` binds: each nested scope resolves against its own bindings.
    A function's or lambda's defaults and decorators, and a comprehension's first iterator, are read in the enclosing scope."""
    found = set()
    for n in nodes:
        if isinstance(n, ast.Name):
            if isinstance(n.ctx, ast.Load) and n.id not in bound:
                found.add(n.id)
        elif isinstance(n, (ast.FunctionDef, ast.Lambda)):
            a = n.args
            found |= _free_reads([*a.defaults, *(d for d in a.kw_defaults if d), *getattr(n, 'decorator_list', [])], bound)
            found |= _free_reads(n.body if isinstance(n.body, list) else [n.body], bound | _scope_locals(n))
        elif isinstance(n, COMPREHENSIONS):
            inner = bound | _scope_locals(n)
            first, *rest = n.generators
            found |= _free_reads([first.iter], bound)
            elts = [n.key, n.value] if isinstance(n, ast.DictComp) else [n.elt]
            found |= _free_reads([*elts, *first.ifs, *(x for g in rest for x in (g.iter, *g.ifs))], inner)
        else:
            found |= _free_reads(list(ast.iter_child_nodes(n)), bound)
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
    odd = sorted({type(n).__name__ for n in ast.walk(rs) if isinstance(n, UNMODELLED)})
    if odd:
        raise SelectionError(f'run_suite uses {odd}, which the part check does not model')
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
    if not proof < env < min(blocks.values()):
        raise SelectionError('the ledger proof, fixture_env and the blocks are not in that order')
    return tree, rs, try_, kw, proof, env, blocks


def _check_part(part, tree, rs, body, kept, keywords):
    """A part may only read what the same statements see in the full run (review round 1 of the driver, S1-S3).
    - No kept statement, receipt keyword or kept nested function may read a name that a dropped statement binds where the full run would
      see that binding: before the kept statement, or anywhere for a function, lambda or the receipt (they run or are read later).
      This covers a dropped rebinding of a name the part still binds earlier or takes from the module, and a block's names read after it.
    - Every name the composed run_suite reads must resolve, scope by scope, to its own bindings, the module's or a builtin."""
    kept_set = set(kept)
    dropped = [j for j in range(len(body) - 1) if j not in kept_set]
    late = _free_reads(rs.body[:-1], set()) | _free_reads([k.value for k in keywords], set())
    for k in kept:
        stmt = body[k]
        reads = _free_reads([stmt], set())
        deferred = _free_reads([n for n in ast.walk(stmt) if isinstance(n, (ast.FunctionDef, ast.Lambda, ast.GeneratorExp))], set())
        for d in dropped:
            hit = _defined([body[d]]) & (reads if d < k else deferred)
            if hit:
                raise SelectionError(f'part {part}: line {stmt.lineno} reads {sorted(hit)}, which the dropped line {body[d].lineno} binds')
    for d in dropped:
        hit = _defined([body[d]]) & late
        if hit:
            raise SelectionError(f'part {part}: the receipt or a nested function reads {sorted(hit)}, which the dropped line {body[d].lineno} binds')
    stmts = [body[j] for j in kept]
    a = rs.args
    function = {x.arg for x in [*a.posonlyargs, *a.args, *a.kwonlyargs]} | _defined(rs.body[:-1]) | _defined(stmts)
    module = _defined(tree.body[:-1]) | set(dir(builtins))
    missing = _free_reads([*rs.body[:-1], *stmts, *(k.value for k in keywords)], function) - module
    if missing:
        raise SelectionError(f'part {part} reads names its statements do not define: {sorted(missing)}')


def build(part, source):
    """The module tests/postgres.py would be if its run_suite were the given part, without its __main__ block."""
    if part not in PARTS:
        raise SelectionError(f'unknown part {part!r}')
    tree, rs, try_, kw, proof, env, blocks = select(source)
    body = try_.body
    block_ids = {j for i in blocks.values() for j in (i, i + 1)}
    if part == 'core':
        kept = [j for j in range(len(body) - 1) if j not in block_ids]
        keywords = [k for k in body[-1].value.keywords if k.arg not in OWN.values()]
    else:
        i = blocks[part]
        kept = [*range(proof + 1), *([env] if part == 'b04' else []), i, i + 1]
        keywords = [kw[OWN[part]], *(kw[c] for c in CHAIN)]
    stmts = [body[j] for j in kept]
    _check_part(part, tree, rs, body, kept, keywords)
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


def prepare(part):
    """Load the composed module as `python3 tests/postgres.py` would load the file: tests/ first on the path, __file__ the file itself.
    Nothing runs a database here; the module's top level only imports and defines."""
    source = SOURCE.read_text()
    code = compile(build(part, source), str(SOURCE), 'exec')
    namespace = {'__name__': 'ci_part_postgres', '__file__': str(SOURCE)}
    sys.path[0] = str(SOURCE.parent)  # what `python3 tests/postgres.py` puts first on the path; not this driver's own folder
    exec(code, namespace)  # the file's own statements, recomposed; see the module docstring
    return namespace


def run(part):
    namespace = prepare(part)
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
