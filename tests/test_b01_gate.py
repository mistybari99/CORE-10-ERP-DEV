"""b01.yml release gate as parallel parts (H-4.1, H-10.3; Owner yes 2026-12-18 10:21, REPO-READY).

The full PostgreSQL suite runs as the parts of tools/ci_part.py (the #93 pilot design) next to one job that runs everything else
b01 checks. One final job, 'gate', joins the parts with tools/ci_shards.py (strict b02_gates validator) and must pass too;
the old single job 'verify' keeps running beside it, unchanged and still required (control N-078 M1): its
failure fails the run, and its time limit (60 minutes since Train A #195) still cancels the run (run 50236795257, at the earlier 45). These tests prove that no check is lost:
every step of 'verify' is present, byte for byte, on the required path, and the required path cannot pass with a part missing.
Stdlib plus PyYAML, installed by hash from tools/ci_requirements.txt.
"""
from pathlib import Path
import re
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / '.github' / 'workflows' / 'b01.yml'


def load():
    text = WORKFLOW.read_text()
    data = yaml.safe_load(text)
    return text, data


def steps(job):
    return [s for s in job.get('steps', [])]


def runs(job):
    return [s.get('run', '') for s in steps(job) if 'run' in s]


class B01GateTest(unittest.TestCase):
    def setUp(self):
        self.text, self.wf = load()
        self.jobs = self.wf['jobs']

    def test_jobs_present(self):
        self.assertEqual(set(self.jobs), {'verify', 'part', 'rest', 'gate'})

    def test_old_verify_runs_and_stays_required(self):
        # Control N-078 M1: no continue-on-error, so a failed or timed-out verify can never conclude the run as success.
        verify = self.jobs['verify']
        self.assertNotIn('continue-on-error', verify)
        for step in steps(verify):
            self.assertNotIn('continue-on-error', step, step.get('name'))
        self.assertNotIn('needs', verify)
        self.assertNotIn('if', verify)
        # It still runs the full suite exactly as before.
        self.assertIn('python3 tools/verify.py', runs(verify))

    def test_required_path_has_no_escape(self):
        for name in ('part', 'rest', 'gate'):
            job = self.jobs[name]
            self.assertNotIn('continue-on-error', job, name)
            for step in steps(job):
                self.assertNotIn('continue-on-error', step, f'{name}: {step.get("name")}')
        part = self.jobs['part']
        self.assertIs(part['strategy']['fail-fast'], False)
        self.assertNotIn('continue-on-error', part['strategy'])

    def test_parts_are_exactly_the_shard_parts(self):
        import sys
        sys.path.insert(0, str(ROOT / 'tools'))
        import ci_shards
        import ci_part
        self.assertEqual(tuple(self.jobs['part']['strategy']['matrix']['part']), ci_shards.PARTS)
        self.assertEqual(ci_part.PARTS, ci_shards.PARTS)

    def test_gate_joins_every_part_and_requires_success(self):
        gate = self.jobs['gate']
        self.assertEqual(sorted(gate['needs']), ['part', 'rest'])
        self.assertEqual(gate.get('if'), 'always()')
        body = '\n'.join(runs(gate))
        self.assertIn('python3 tools/ci_shards.py join parts', body)
        self.assertIn('test "$REST_RESULT" = success', body)
        self.assertIn('test "$PART_RESULT" = success', body)
        self.assertIn('python3 -m unittest tests.test_ci_shards', body)
        env = {}
        for step in steps(gate):
            env.update(step.get('env', {}))
        self.assertEqual(env.get('PART_RESULT'), '${{ needs.part.result }}')
        self.assertEqual(env.get('REST_RESULT'), '${{ needs.rest.result }}')

    def test_safety_time_limits(self):
        for name, job in self.jobs.items():
            limit = job.get('timeout-minutes')
            self.assertIsInstance(limit, int, name)
            # verify keeps canonical's own limit, pinned exactly (Train A #195: 45 -> 60, a time bound only); every new job stays at 45 or less
            self.assertLessEqual(limit, 60 if name == 'verify' else 45, name)
        self.assertEqual(self.jobs['verify']['timeout-minutes'], 60)
        # Each part has headroom: the largest part took 925 s in the pilot (PR #93) and 992 s with every suite through migration 112
        # (part core, run 50755148137); 45 minutes is the safety limit.
        self.assertEqual(self.jobs['part']['timeout-minutes'], 45)

    def test_every_verify_check_is_on_the_required_path(self):
        verify = self.jobs['verify']
        required = runs(self.jobs['part']) + runs(self.jobs['rest']) + runs(self.jobs['gate'])
        joined = '\n'.join(required)
        for step in steps(verify):
            run = step.get('run')
            if run is None:
                continue
            if run.strip() == 'python3 tools/verify.py':
                continue  # expanded below, command by command
            self.assertIn(run, required, f'verify step missing from the required path: {step.get("name")}')
        # tools/verify.py, command by command: the PostgreSQL suite runs in the parts (joined and validated by the gate); every
        # other command runs in 'rest' together with verify.py's pinned toolchain check.
        source = (ROOT / 'tools' / 'verify.py').read_text()
        commands = re.findall(r"\[(?:'[^']*'|sys\.executable)(?:,\s*'[^']*')*\]", source.split('for command in [', 1)[1].split(']]:', 1)[0] + ']')
        self.assertEqual(len(commands), 6, commands)
        rest = '\n'.join(runs(self.jobs['rest']))
        for command in commands:
            words = [w.strip("'") for w in re.findall(r"'[^']*'|sys\.executable", command)]
            words = ['python3' if w == 'sys.executable' else w for w in words]
            line = ' '.join(words)
            if line == 'python3 tests/postgres.py':
                self.assertIn('python3 tools/ci_part.py run "$PART"', joined)
                continue
            self.assertIn(line, rest, line)
        self.assertIn('test "$(node --version)" = v24.22.3', rest)
        self.assertIn('test "$(npm --version)" = 11.19.1', rest)
        self.assertIn('python3 -m unittest tests.test_b02_gates', rest)

    def test_rest_holds_every_other_verify_step_whole(self):
        # review of PR #98 (SHOULD 3): not only the run text. Every verify step except the tools/verify.py one is in 'rest' as the
        # identical whole step (name, env, working-directory, shell, run), in the same order.
        verify = [s for s in steps(self.jobs['verify']) if s.get('run') != 'python3 tools/verify.py']
        names = {s['name'] for s in verify}
        rest = [s for s in steps(self.jobs['rest']) if s.get('name') in names]
        self.assertEqual(rest, verify)

    def test_candidate_tree_check_is_identical_in_rest(self):
        def find(job):
            found = [s for s in steps(job) if s.get('name') == 'Confirm independently tested candidate tree']
            self.assertEqual(len(found), 1)
            return found[0]
        self.assertEqual(find(self.jobs['verify']), find(self.jobs['rest']))

    def test_rest_has_the_job_environment_of_verify(self):
        # PR #98 run 50229785327: 'rest' copied verify's steps but not its job-level env, so the candidate-tree step read an empty
        # PRODUCT_SHA and failed. The copied steps must see the same job environment.
        self.assertEqual(self.jobs['rest'].get('env'), self.jobs['verify'].get('env'))
        self.assertTrue(self.jobs['verify'].get('env', {}).get('PRODUCT_SHA'))

    def test_gate_shape_runs_with_a_hash_pinned_parser(self):
        # PR #98 run 50230344116: the runner's Python has no PyYAML, so this module could not even be imported there. 'rest'
        # installs exactly one hash-pinned wheel into a throwaway directory and runs this module with it.
        found = [s for s in steps(self.jobs['rest']) if s.get('name') == 'b01 gate shape (tests/test_b01_gate.py)']
        self.assertEqual(len(found), 1)
        run = found[0]['run']
        self.assertIn('python3 -m pip --isolated install', run)
        self.assertIn('--index-url https://pypi.org/simple', run)
        self.assertIn('--require-hashes', run)
        self.assertIn('--only-binary=:all:', run)
        self.assertIn('--no-deps', run)
        self.assertIn('--target "$RUNNER_TEMP/ci-pylib" -r tools/ci_requirements.txt', run)
        self.assertIn('PYTHONPATH="$RUNNER_TEMP/ci-pylib" python3 -m unittest tests.test_b01_gate', run)
        reqs = [line for line in (ROOT / 'tools' / 'ci_requirements.txt').read_text().splitlines()
                if line.strip() and not line.startswith('#')]
        self.assertEqual(len(reqs), 1)
        self.assertRegex(reqs[0], r'^PyYAML==6\.0\.2 --hash=sha256:[0-9a-f]{64}$')

    def test_identity_checks_identical(self):
        def find(job):
            found = [s for s in steps(job) if s.get('name') == 'Check trigger and runner identity']
            self.assertEqual(len(found), 1)
            return found[0]
        first = find(self.jobs['verify'])
        for name in ('part', 'rest', 'gate'):
            self.assertEqual(find(self.jobs[name]), first, name)

    def test_triggers_and_permissions_unchanged(self):
        on = self.wf.get(True, self.wf.get('on'))
        self.assertEqual(set(on), {'workflow_dispatch', 'pull_request'})
        self.assertEqual(on['pull_request'], {'branches': ['ccr-8b686ba2-vitt45']})
        self.assertEqual(self.wf['permissions'], {'contents': 'read'})
        for job in self.jobs.values():
            self.assertNotIn('permissions', job)
            self.assertNotIn('environment', job)
            self.assertNotIn('secrets', yaml.safe_dump(job))

    def test_every_job_checks_out_and_tests_the_head_itself(self):
        for name in ('part', 'rest', 'gate'):
            names = [s.get('name') for s in steps(self.jobs[name])]
            self.assertIn('Check out the commit under test', names, name)
            self.assertTrue(any(n in ('Confirm independently tested candidate tree', 'Test the head itself (for a pull request, the merge commit must carry the head\'s tree)') for n in names), name)


if __name__ == '__main__':
    unittest.main()
