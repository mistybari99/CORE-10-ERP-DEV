"""Negative equivalence tests for the CI sharding pilot aggregator (tools/ci_shards.py; MC06 fast-pipeline ruling item 3).
A part that is missing, duplicated, stale, foreign, failed, misplaced or on another chain, and a case that is omitted or not passing,
must each fail the join. A correct split joins back to exactly the receipt it came from."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'tools'))
import ci_shards  # noqa: E402
import ci_part  # noqa: E402
import ast  # noqa: E402

# The strict-gate fixture plus the chain facts every real receipt carries (server version, image, migration ledger; synthetic values).
FULL = dict(json.loads((root / 'tests/fixtures/b02_receipt_valid.json').read_text()), postgres='17.0',
            image='postgres@sha256:' + '0' * 64, migrations=['1:001_x.sql:' + '0' * 64, '2:002_y.sql:' + '1' * 64])
SHA, TREE, RUN, ATTEMPT = 'a' * 40, 'b' * 40, '123', '1'


def split(full):
    core = {k: v for k, v in full.items() if k not in ('ui_slices', 'b04_slices_postgres')}
    chain = {k: full[k] for k in ci_shards.CHAIN}
    return {'core': core, 'ui': dict(chain, ui_slices=full['ui_slices']), 'b04': dict(chain, b04_slices_postgres=full['b04_slices_postgres'])}


class Shards(unittest.TestCase):
    def write(self, parts, metas=None, extra=()):
        d = Path(self.tmp.name) / 'parts'
        for name, receipt in parts.items():
            sub = d / name
            sub.mkdir(parents=True, exist_ok=True)
            meta = {'part': name, 'exit': 0, 'sha': SHA, 'tree': TREE, 'run_id': RUN, 'run_attempt': ATTEMPT, 'manifest': ci_shards.manifest_digest()}
            meta.update((metas or {}).get(name, {}))
            (sub / f'meta-{name}.json').write_text(json.dumps(meta))
            if receipt is not None:
                (sub / f'receipt-{name}.json').write_text(json.dumps(receipt))
        for sub, meta in extra:
            (d / sub).mkdir(parents=True, exist_ok=True)
            (d / sub / f"meta-{meta['part']}.json").write_text(json.dumps(meta))
        return d

    def join(self, d):
        return ci_shards.join(d, SHA, TREE, RUN, ATTEMPT)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.parts = split(copy.deepcopy(FULL))

    def tearDown(self):
        self.tmp.cleanup()

    def refused(self, d, text):
        with self.assertRaises(ValueError) as caught:
            self.join(d)
        self.assertIn(text, str(caught.exception))

    def test_split_joins_back_to_the_full_receipt(self):
        joined = self.join(self.write(self.parts))
        self.assertEqual(joined, FULL)
        self.assertEqual(ci_shards.compare(joined, FULL), {'different': [], 'run_variant': []})

    def test_missing_part(self):
        for name in ci_shards.PARTS:
            parts = dict(self.parts)
            del parts[name]
            with self.subTest(name):
                self.refused(self.write(parts), 'missing part')
            self.tmp.cleanup(); self.tmp = tempfile.TemporaryDirectory()

    def test_duplicate_part(self):
        meta = {'part': 'ui', 'exit': 0, 'sha': SHA, 'tree': TREE, 'run_id': RUN, 'run_attempt': ATTEMPT, 'manifest': ci_shards.manifest_digest()}
        self.refused(self.write(self.parts, extra=[('ui-again', meta)]), 'duplicate part')

    def test_unknown_part(self):
        self.refused(self.write(self.parts, extra=[('x', {'part': 'b05'})]), 'unknown or malformed part')

    def test_failed_or_skipped_part(self):
        for exit_code in (1, None, 'skipped', False, 0.0, '0'):
            with self.subTest(exit_code):
                self.refused(self.write(self.parts, {'b04': {'exit': exit_code}}), 'did not pass')
            self.tmp.cleanup(); self.tmp = tempfile.TemporaryDirectory()

    def test_failed_part_without_receipt(self):
        parts = dict(self.parts, ui=None)
        self.refused(self.write(parts), 'no receipt object')

    def test_stale_or_foreign_part(self):
        for field, value in (('sha', 'c' * 40), ('tree', 'd' * 40), ('run_id', '124'), ('run_attempt', '2'), ('manifest', '0' * 64)):
            with self.subTest(field):
                self.refused(self.write(self.parts, {'ui': {field: value}}), f'{field} ')
            self.tmp.cleanup(); self.tmp = tempfile.TemporaryDirectory()

    def test_misplaced_keys(self):
        ui = dict(self.parts['ui'], b04_slices_postgres=self.parts['b04']['b04_slices_postgres'])
        self.refused(self.write(dict(self.parts, ui=ui)), 'receipt keys')
        self.tmp.cleanup(); self.tmp = tempfile.TemporaryDirectory()
        core = dict(self.parts['core'], ui_slices=self.parts['ui']['ui_slices'])
        self.refused(self.write(dict(self.parts, core=core)), 'core also produced ui keys')

    def test_different_chain(self):
        b04 = dict(self.parts['b04'], migrations=self.parts['b04']['migrations'][:-1])
        self.refused(self.write(dict(self.parts, b04=b04)), 'migrations differs from core')

    def test_omitted_or_failed_case_fails_the_strict_gate(self):
        ui = copy.deepcopy(self.parts['ui'])
        suite = next(iter(ui['ui_slices']))
        case = next(iter(ui['ui_slices'][suite]))
        del ui['ui_slices'][suite][case]
        self.refused(self.write(dict(self.parts, ui=ui)), f"('{case}', 'PASS')")
        self.tmp.cleanup(); self.tmp = tempfile.TemporaryDirectory()
        b04 = copy.deepcopy(self.parts['b04'])
        cases = next(k for k in b04['b04_slices_postgres'] if k.endswith('_cases'))
        first = next(iter(b04['b04_slices_postgres'][cases]))
        b04['b04_slices_postgres'][cases][first] = 'FAIL'
        self.refused(self.write(dict(self.parts, b04=b04)), f"every case must be PASS or NOT_RUN, got {{'{first}': 'FAIL'")

    def write_all(self, receipt, **meta):
        d = Path(self.tmp.name) / 'full' / 'shard-all'
        d.mkdir(parents=True, exist_ok=True)
        base = {'part': 'all', 'exit': 0, 'sha': SHA, 'tree': TREE, 'run_id': RUN, 'run_attempt': ATTEMPT, 'manifest': ci_shards.manifest_digest()}
        (d / 'meta-all.json').write_text(json.dumps(dict(base, **meta)))
        (d / 'receipt-all.json').write_text(json.dumps(receipt))
        return d.parent

    def test_benchmark_holds_the_full_suite_to_the_same_identity(self):
        self.assertEqual(ci_shards.benchmark(FULL, self.write_all(FULL), SHA, TREE, RUN, ATTEMPT), {'different': [], 'run_variant': []})
        for meta, text in (({'run_attempt': '2'}, 'run_attempt'), ({'sha': 'c' * 40}, 'sha'), ({'manifest': '0' * 64}, 'manifest'),
                           ({'exit': 1}, 'did not pass'), ({'exit': False}, 'did not pass')):
            self.tmp.cleanup(); self.tmp = tempfile.TemporaryDirectory()
            with self.subTest(meta), self.assertRaises(ValueError) as caught:
                ci_shards.benchmark(FULL, self.write_all(FULL, **meta), SHA, TREE, RUN, ATTEMPT)
            self.assertIn(text, str(caught.exception))
        self.tmp.cleanup(); self.tmp = tempfile.TemporaryDirectory()
        with self.assertRaises(ValueError) as caught:
            ci_shards.benchmark(FULL, Path(self.tmp.name), SHA, TREE, RUN, ATTEMPT)
        self.assertIn('exactly one full-suite part', str(caught.exception))

    def test_compare_lists_every_difference(self):
        changed = copy.deepcopy(FULL)
        suite = next(iter(changed['ui_slices']))
        case = next(iter(changed['ui_slices'][suite]))
        changed['ui_slices'][suite][case] = 'NOT_RUN'
        del changed['image']
        self.assertEqual(ci_shards.compare(changed, FULL), {'different': ['image', f'ui_slices.{suite}.{case}'], 'run_variant': []})

    def test_run_variant_leaves_need_the_same_shape(self):
        a = {'root_contention': [{'holder_pid': 3962, 'mode': 'x'}], 'authority_chain': {'restore_sha256': 'e' * 64},
             'configuration_engine_postgres': {'tests': {'F06': {'observed': {'after': {'origin_scope_ref': '6cc62da2-3d9b-408d-8f0b-cfd911596b6f',
                                                                                             'valid_until': '2026-12-16T07:23:56.000000Z'}}}}}}
        b = copy.deepcopy(a)
        b['root_contention'][0]['holder_pid'] = 3864
        b['authority_chain']['restore_sha256'] = 'c' * 64
        b['configuration_engine_postgres']['tests']['F06']['observed']['after'].update(
            origin_scope_ref='c5a54e3a-d23c-4d81-a9d1-52dce78e4a83', valid_until='2026-12-16T12:00:11.000000Z')
        self.assertEqual(ci_shards.compare(a, b)['different'], [])
        self.assertEqual(len(ci_shards.compare(a, b)['run_variant']), 4)
        b['root_contention'][0]['holder_pid'] = 'held'                     # another shape is a real difference
        b['root_contention'][0]['mode'] = 'y'                              # an unlisted leaf is a real difference
        b['authority_chain']['restore_sha256'] = None
        self.assertEqual(ci_shards.compare(a, b)['different'],
                         ['authority_chain.restore_sha256', 'root_contention[0].holder_pid', 'root_contention[0].mode'])

    def test_run_variant_patterns_are_exact(self):
        # precision values are fixed configuration, not run-made: only the two hashes may vary
        a = {'configuration_engine_postgres': {'tests': {'A09': {'observed': {'precision_hash': {'h1': 'a' * 64, 'h2': 'b' * 64, 'p1': 2, 'p2': 3}}}}}}
        b = copy.deepcopy(a)
        b['configuration_engine_postgres']['tests']['A09']['observed']['precision_hash'].update(h1='c' * 64, h2='d' * 64, p1=3, p2=2)
        self.assertEqual(ci_shards.compare(a, b)['different'], ['configuration_engine_postgres.tests.A09.observed.precision_hash.p1',
                                                                'configuration_engine_postgres.tests.A09.observed.precision_hash.p2'])
        # '*' is one segment and '[*]' one index: deeper or renamed paths are not waived
        self.assertTrue(ci_shards._variant('configuration_engine_postgres.tests.F06.observed.after.valid_until'))
        self.assertFalse(ci_shards._variant('configuration_engine_postgres.tests.F06.observed.a.b.valid_until'))
        self.assertTrue(ci_shards._variant('root_contention[12].waiter_pid'))
        self.assertFalse(ci_shards._variant('root_contention[0].x.holder_pid'))
        self.assertFalse(ci_shards._variant('root_contentionX.holder_pid'))


SOURCE = (root / 'tests/postgres.py').read_text()


def try_body(module):
    rs = [n for n in module.body if isinstance(n, ast.FunctionDef) and n.name == 'run_suite'][0]
    return rs.body[-1].body


def mutate(change):
    """tests/postgres.py with run_suite's try body changed by change(body), as source."""
    tree = ast.parse(SOURCE)
    change(try_body(tree))
    return ast.unparse(ast.fix_missing_locations(tree))


class Parts(unittest.TestCase):
    """tools/ci_part.py: each part is made of tests/postgres.py's own nodes, the parts cover the suite, and any other shape is refused."""

    def setUp(self):
        self.orig = try_body(ast.parse(SOURCE))
        _, _, _, _, self.proof, self.env, self.blocks = ci_part.select(SOURCE)

    def dumps(self, stmts):
        return [ast.dump(s) for s in stmts]

    def test_parts_are_the_files_own_statements(self):
        ui, b04 = self.blocks['ui'], self.blocks['b04']
        block = {ui, ui + 1, b04, b04 + 1}
        want = {'core': [s for i, s in enumerate(self.orig[:-1]) if i not in block],
                'ui': self.orig[:self.proof + 1] + self.orig[ui:ui + 2],
                'b04': self.orig[:self.proof + 1] + [self.orig[self.env]] + self.orig[b04:b04 + 2]}
        for part, stmts in want.items():
            got = try_body(ci_part.build(part, SOURCE))
            self.assertEqual(self.dumps(got[:-1]), self.dumps(stmts), part)
        # the blocks are the UI and B04 suite loops, after the ledger proof and fixture_env
        self.assertEqual([ast.unparse(self.orig[i].targets[0]) for i in (ui, b04)], ['ui_slices', 'b04_slices'])
        self.assertTrue(self.proof < self.env < min(ui, b04))

    def test_parts_cover_the_receipt(self):
        keywords = {p: [k.arg for k in try_body(ci_part.build(p, SOURCE))[-1].value.keywords] for p in ci_part.PARTS}
        full = [k.arg for k in self.orig[-1].value.keywords]
        self.assertEqual(keywords['core'], [k for k in full if k not in ('ui_slices', 'b04_slices_postgres')])
        self.assertEqual(keywords['ui'], ['ui_slices', *ci_shards.CHAIN])
        self.assertEqual(keywords['b04'], ['b04_slices_postgres', *ci_shards.CHAIN])
        self.assertEqual(ci_part.CHAIN, ci_shards.CHAIN)
        self.assertEqual(set(ci_part.OWN.values()), {k for v in ci_shards.OWN.values() for k in v})
        # each part's keywords are the file's own keyword nodes
        orig = {k.arg: ast.dump(k) for k in self.orig[-1].value.keywords}
        for p in ci_part.PARTS:
            for k in try_body(ci_part.build(p, SOURCE))[-1].value.keywords:
                self.assertEqual(ast.dump(k), orig[k.arg])

    def test_module_outside_run_suite_is_unchanged(self):
        tree = ast.parse(SOURCE)
        keep = [ast.dump(n) for n in tree.body[:-1] if getattr(n, 'name', None) != 'run_suite']
        for p in ci_part.PARTS:
            built = ci_part.build(p, SOURCE)
            self.assertEqual([ast.dump(n) for n in built.body if getattr(n, 'name', None) != 'run_suite'], keep)
            rs = [n for n in built.body if getattr(n, 'name', None) == 'run_suite'][0]
            orig_rs = [n for n in tree.body if getattr(n, 'name', None) == 'run_suite'][0]
            self.assertEqual(self.dumps(rs.body[:-1]), self.dumps(orig_rs.body[:-1]))
            self.assertEqual(self.dumps(rs.body[-1].finalbody), self.dumps(orig_rs.body[-1].finalbody))
            compile(built, 'tests/postgres.py', 'exec')

    def refuse(self, source, parts, message):
        for p in parts:
            with self.assertRaises(ci_part.SelectionError, msg=p) as caught:
                ci_part.build(p, source)
            self.assertIn(message, str(caught.exception))

    def test_unknown_part_is_refused(self):
        self.refuse(SOURCE, ['all', 'UI', ''], 'unknown part')

    def test_duplicate_block_is_refused(self):
        def dup(body):
            i = self.blocks['ui']
            body[i + 2:i + 2] = copy.deepcopy(body[i:i + 2])
        self.refuse(mutate(dup), ci_part.PARTS, 'expected exactly one ui_slices block, found 2')

    def test_missing_block_is_refused(self):
        def rename(body):
            body[self.blocks['b04']].targets[0].id = 'b04_other'
        self.refuse(mutate(rename), ci_part.PARTS, 'expected exactly one b04_slices block, found 0')

    def test_block_bound_elsewhere_is_refused(self):
        def rebind(body):
            body.insert(len(body) - 1, ast.parse('ui_slices = dict(ui_slices)').body[0])
        self.refuse(mutate(rebind), ci_part.PARTS, 'is bound outside its block')

    def test_core_reading_a_removed_block_is_refused(self):
        def read(body):
            body.insert(len(body) - 1, ast.parse('assert b04_slices').body[0])
        self.refuse(mutate(read), ['core'], "reads ['b04_slices'], which the dropped line")

    def test_part_reading_an_undefined_name_is_refused(self):
        def reach(body):
            body[self.blocks['ui'] + 1].body.insert(0, ast.parse('grants').body[0])
        self.refuse(mutate(reach), ['ui'], "reads ['grants'], which the dropped line")
        ci_part.build('core', mutate(reach))  # the full run defines grants, so core keeps the statement

        def nowhere(body):
            body[self.blocks['b04'] + 1].body.insert(0, ast.parse('defined_nowhere').body[0])
        self.refuse(mutate(nowhere), ['b04'], "reads names its statements do not define: ['defined_nowhere']")
        ci_part.build('core', mutate(nowhere))  # core and ui do not run the B04 block

    def test_missing_receipt_keyword_is_refused(self):
        def drop(body):
            body[-1].value.keywords = [k for k in body[-1].value.keywords if k.arg != 'image']
        self.refuse(mutate(drop), ci_part.PARTS, 'receipt keyword image missing')

    def test_blocks_before_the_ledger_proof_are_refused(self):
        def move(body):
            i = self.blocks['ui']
            block = body[i:i + 2]
            del body[i:i + 2]
            body[self.proof:self.proof] = block
        self.refuse(mutate(move), ci_part.PARTS, 'are not in that order')

    def test_selection_is_pinned_to_the_frozen_file(self):
        # tests/postgres.py is frozen by the B03 exit record, so the selection is pinned by line, not only by select's own indices
        body = self.orig
        self.assertEqual([body[i].lineno for i in (self.proof, self.env, self.blocks['ui'], self.blocks['b04'])], [88, 103, 634, 666])
        self.assertEqual(ast.unparse(body[self.proof]), 'assert psql(ledger) == expected')

    def test_review_probes_are_refused(self):
        # S1: a dropped statement rebinds a module name (root) or a closure name (env) that the part still reads
        def rebind_root(body):
            body.insert(self.proof + 1, ast.parse("root = root / 'ui-fixture-root'").body[0])
        self.refuse(mutate(rebind_root), ['ui', 'b04'], "reads ['root'], which the dropped line")

        def rebind_env(body):
            body.insert(self.proof + 1, ast.parse("env = dict(env, X='1')").body[0])
        self.refuse(mutate(rebind_env), ['ui', 'b04'], "the receipt or a nested function reads ['env'], which the dropped line")

        # S2: a lambda parameter of the same name does not make an outer read resolve
        def shadow(body):
            loop = body[self.blocks['ui'] + 1]
            loop.body.insert(0, ast.parse('(lambda ui_extra: ui_extra)(1)').body[0])
            loop.body.insert(1, ast.parse('ui_extra').body[0])
        self.refuse(mutate(shadow), ['ui'], "reads names its statements do not define: ['ui_extra']")

        # S3: a name only the block binds, read after it, is refused for core
        def late(body):
            body.insert(len(body) - 1, ast.parse('assert ui_suite').body[0])
        self.refuse(mutate(late), ['core'], "reads ['ui_suite'], which the dropped line")

    def around_ui(self, before, inside, after):
        """tests/postgres.py with statements before the blocks, at the top of the UI loop and before the receipt."""
        def change(body):
            body.insert(len(body) - 1, ast.parse(after).body[0]) if after else None
            loop = body[self.blocks['ui'] + 1]
            loop.body[0:0] = ast.parse(inside).body if inside else []
            body[self.proof + 1:self.proof + 1] = ast.parse(before).body if before else []
        return mutate(change)

    def test_round2_probes_are_refused(self):
        # S1: a comprehension's first iterator is read in the enclosing scope
        self.refuse(self.around_ui("tag = 'a'", "tag = 'b'", 'assert [tag for tag in tag]'), ['core'], "reads ['tag'], which the dropped line")
        def nowhere(body):
            body[self.blocks['b04'] + 1].body.insert(0, ast.parse('[nowhere for nowhere in nowhere]').body[0])
        self.refuse(mutate(nowhere), ['b04'], "reads names its statements do not define: ['nowhere']")
        # S2: constructs the check does not model are refused outright
        for code in ("[(expected := 'X') for _ in [1]]", "match 'X':\n    case expected:\n        pass",
                     'def bump():\n    nonlocal expected\n    expected = 1', 'def bump():\n    global env\n    env = 1', 'class K:\n    zz = 1'):
            self.refuse(self.around_ui(None, code, None), ci_part.PARTS, 'which the part check does not model')
        # S3: a lazy generator made before the blocks reads its names when consumed after them
        self.refuse(self.around_ui("tag2 = 'a'\ng2 = (tag2 for _ in [1])", "tag2 = 'X'", 'assert list(g2)'), ['core'],
                    "reads ['tag2'], which the dropped line")

    def test_round2_mutants_are_refused(self):
        # S4: each of these is caught by one rule only, so removing that rule fails here
        # a kept nested function reads a name only the UI loop rebinds (deferred reads)
        self.refuse(self.around_ui('tag9 = 1\ndef peek():\n    return tag9', 'tag9 = 2', 'assert peek()'), ['core'],
                    "reads ['tag9'], which the dropped line")
        # an except-handler name bound in the dropped loop
        self.refuse(self.around_ui('tag8 = 1', 'try:\n    pass\nexcept Exception as tag8:\n    pass', 'assert tag8'), ['core'],
                    "reads ['tag8'], which the dropped line")
        # a del in the dropped loop
        self.refuse(self.around_ui('tag7 = 1', 'del tag7', 'assert tag7'), ['core'], "reads ['tag7'], which the dropped line")
        # a default argument is read in the enclosing scope, even when it shares the parameter's name
        self.refuse(self.around_ui('tag6 = 1', 'tag6 = 2', 'f6 = lambda tag6=tag6: tag6'), ['core'], "reads ['tag6'], which the dropped line")

    def test_other_shapes_are_refused(self):
        def overlap(body):
            # a copy of the B04 pair inserted between the UI pair's two statements breaks the UI pair: it is no longer a block
            i = self.blocks['ui']
            body[i + 1:i + 1] = [body[self.blocks['b04']], body[self.blocks['b04'] + 1]]
        self.refuse(mutate(overlap), ci_part.PARTS, 'expected exactly one ui_slices block, found 0')
        tree = ast.parse(SOURCE)
        rs = [n for n in tree.body if getattr(n, 'name', None) == 'run_suite'][0]
        rs.body.append(ast.parse('pass').body[0])
        self.refuse(ast.unparse(tree), ci_part.PARTS, 'run_suite does not end with its try statement')
        self.refuse(SOURCE.replace("if __name__=='__main__':", "if __name__=='__other__':", 1), ci_part.PARTS, 'does not end with its __main__ block')

    def test_prepare_loads_the_module_as_the_file_would(self):
        saved = list(sys.path)
        try:
            for part in ci_part.PARTS:
                ns = ci_part.prepare(part)
                self.assertEqual(ns['root'], root)
                # as for `python3 tests/postgres.py`: tests/ first, then the file's own insert of tools/ ahead of it
                self.assertEqual(sys.path[:2], [str(root / 'tools'), str(root / 'tests')])
                self.assertEqual(ns['image'], ns['image'].strip())
                self.assertTrue(callable(ns['suite']) and callable(ns['run_suite']))
                self.assertNotIn('__main__', ns['__name__'])
        finally:
            sys.path[:] = saved

    def test_compare_types_differ(self):
        self.assertEqual(ci_shards.compare({'a': 1, 'b': True, 'c': 1.0}, {'a': True, 'b': 1, 'c': 1})['different'], ['a', 'b', 'c'])

    def test_plan_lists_the_statements(self):
        plan = ci_part.plan('ui', SOURCE)
        self.assertEqual(plan['statements'], self.proof + 1 + 2)
        self.assertEqual(plan['receipt'], ['ui_slices', *ci_shards.CHAIN])


if __name__ == '__main__':
    unittest.main()
