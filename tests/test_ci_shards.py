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


if __name__ == '__main__':
    unittest.main()
