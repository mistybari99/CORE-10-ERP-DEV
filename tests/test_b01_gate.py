"""b01.yml release gate as parallel parts (H-4.1, H-10.3; Owner yes 2026-12-18 10:21, REPO-READY).

The full PostgreSQL suite runs as the parts of tools/ci_part.py (the #93 pilot design) next to one job, 'rest',
that runs everything else b01 checks. One final job, 'gate', joins the parts with tools/ci_shards.py (strict b02_gates validator).
E-131 (Owner yes 2026-12-24): 'gate' replaces the former single job 'verify', which ran the same checks a second time, and a short job
'preflight' repeats the quick checks first. These tests prove that no check is lost: every step of the former 'verify' is written out
below and must stand in 'rest' whole and in order, tools/verify.py is expanded command by command, and the required path cannot pass
with a part, 'rest' or 'preflight' missing.
Stdlib plus PyYAML, installed by hash from tools/ci_requirements.txt.
"""
from pathlib import Path
import re
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / '.github' / 'workflows' / 'b01.yml'


# The steps of the former job 'verify' after the candidate tree check, except 'Verify B02 (tools/verify.py)', exactly as canonical 24fd01f ran
# them. A deliberate change of such a step changes this list in the same commit, in plain sight.
FORMER_VERIFY_STEPS = [
    {'name': 'Lane rules for pattern-admitted files (card U4',
     'run': (
         'python3 -m unittest tests.test_ci_lanes\n'
         'python3 tools/ci_lanes.py "$PRODUCT_SHA"\n')},
    {'name': 'Install pinned CI toolchain',
     'run': 'bash .github/ci/b01-tools.sh'},
    {'name': 'Preload immutable test images on this VM',
     'run': (
         'for image in \\\n'
         '  postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7 \\\n'
         '  supabase/gotrue@sha256:85c8323c05854ba911a8b2968c513e7e1b4cf7ebf75a30124ae923e7127cf01f \\\n'
         '  node@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 \\\n'
         '  ghcr.io/gitleaks/gitleaks@sha256:b5918eb91b8d2473cec722f066abb4352e4ffdc4ec9f4283ec143aba9ec9ebc4 \\\n'
         '  supabase/postgres@sha256:1fe65f6411963e7aee04b9bbf4dbec784879cf179e447ca54b040454bb01e6a7\n'
         'do\n'
         '  docker --host=unix:///var/run/docker.sock pull "$image"\n'
         '  docker --host=unix:///var/run/docker.sock image inspect --format \'{{json .RepoDigests}}\' "$image"\n'
         'done\n'
         'docker --host=unix:///var/run/docker.sock version\n')},
    {'name': 'Install pinned development tools',
     'run': 'npm ci --ignore-scripts --no-audit --no-fund'},
    {'name': 'Package gate self-test and B02 exit / B03 admission / B03 exit report (tools/package_gate.py; a check only, admits nothing)',
     'run': (
         'python3 tools/package_gate.py self-test\n'
         'python3 tools/package_gate.py show B02:exit B03:admission B03:exit B04:admission\n')},
    {'name': 'B03 exit record gate (Owner instruction 2026-12-11 step 1; fails while package_gate.exit of governance/B03.json is incomplete; records only, admits nothing)',
     'run': 'python3 tools/package_gate.py exit B03 > /dev/null'},
    {'name': 'B03 exit scoped proofs (MC04 ruling CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11 section 1; records only, admits nothing)',
     'run': 'python3 -m unittest tests.test_b03_exit_record'},
    {'name': 'B04 admission gate and record proofs (MC04 final ruling CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11 section 4; records only, admits nothing)',
     'run': (
         'python3 tools/package_gate.py admission B04 > /dev/null\n'
         'python3 -m unittest tests.test_b04_admission_record\n')},
    {'name': 'Build and typecheck the Worker adapter (no credentials; dry run only)',
     'working-directory': 'deploy/worker',
     'run': (
         'npm ci --ignore-scripts --no-audit --no-fund\n'
         'chmod +x node_modules/@cloudflare/workerd-linux-64/bin/workerd\n'
         'node build-assets.mjs\n'
         '../../node_modules/.bin/tsc -p tsconfig.json\n'
         'npx wrangler deploy --dry-run --outdir dist\n')},
    {'name': 'Release tooling self-test (batch renderer, Protected DEV deploy and database workflows; no credentials)',
     'run': 'python3 -m unittest deploy/release_tooling_test.py'},
    {'name': 'Supabase release rehearsal and Worker equivalence (deploy/release-check.py)',
     'run': 'python3 deploy/release-check.py'},
]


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
        self.assertEqual(set(self.jobs), {'preflight', 'part', 'rest', 'gate'})

    def test_preflight_only_repeats_checks_of_rest(self):
        # E-131: it may stop a run early; it may not be the only place of a check.
        pre, rest = steps(self.jobs['preflight']), steps(self.jobs['rest'])
        for step in pre[:-1]:
            self.assertIn(step, rest, step['name'])
        have = '\n'.join(runs(self.jobs['rest'])).splitlines()
        for line in pre[-1]['run'].splitlines():
            self.assertIn(line, have, line)
        self.assertEqual(set(pre[-1]), {'name', 'run'})
        self.assertNotIn('needs', self.jobs['preflight'])
        self.assertNotIn('if', self.jobs['preflight'])
        for name in ('part', 'rest'):
            self.assertEqual(self.jobs[name]['needs'], 'preflight')
            self.assertNotIn('if', self.jobs[name])

    def test_a_dispatch_run_is_never_cancelled(self):
        self.assertEqual(self.wf['concurrency'], {'group': 'b01-${{ github.event.pull_request.number || github.run_id }}',
                                                  'cancel-in-progress': "${{ github.event_name == 'pull_request' }}"})
        for name, job in self.jobs.items():
            self.assertNotIn('concurrency', job, name)

    def test_shard_pilot_runs_by_hand_only(self):
        pilot = yaml.safe_load((WORKFLOW.parent / 'b01-shard-pilot.yml').read_text())
        self.assertEqual(set(pilot.get(True, pilot.get('on'))), {'workflow_dispatch'})

    def test_required_path_has_no_escape(self):
        for name in ('preflight', 'part', 'rest', 'gate'):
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
        self.assertEqual(sorted(gate['needs']), ['part', 'preflight', 'rest'])
        self.assertEqual(gate.get('if'), 'always()')
        body = '\n'.join(runs(gate))
        self.assertIn('python3 tools/ci_shards.py join parts', body)
        self.assertIn('test "$REST_RESULT" = success', body)
        self.assertIn('test "$PART_RESULT" = success', body)
        self.assertIn('test "$PREFLIGHT_RESULT" = success', body)
        self.assertIn('python3 -m unittest tests.test_ci_shards', body)
        env = {}
        for step in steps(gate):
            env.update(step.get('env', {}))
        self.assertEqual(env.get('PART_RESULT'), '${{ needs.part.result }}')
        self.assertEqual(env.get('REST_RESULT'), '${{ needs.rest.result }}')
        self.assertEqual(env.get('PREFLIGHT_RESULT'), '${{ needs.preflight.result }}')

    def test_safety_time_limits(self):
        for name, job in self.jobs.items():
            limit = job.get('timeout-minutes')
            self.assertIsInstance(limit, int, name)
            self.assertLessEqual(limit, 75 if name == 'rest' else 45, name)
        # Each part has headroom: the largest part took 925 s in the pilot (PR #93) and 992 s with every suite through migration 112
        # (part core, run 50755148137); 45 minutes is the safety limit.
        self.assertEqual(self.jobs['part']['timeout-minutes'], 45)
        # 'rest' alone has 75 (Owner's yes E-142, K-216): of 22 jobs from 2026-12-26 19:51Z to 2026-12-27 03:20Z six were cut off at 45
        # minutes by the time alone, on slower runners. Only the time changed: the steps of 'rest' are pinned below as before.
        self.assertEqual(self.jobs['rest']['timeout-minutes'], 75)

    def test_every_verify_check_is_on_the_required_path(self):
        joined = '\n'.join(runs(self.jobs['part']) + runs(self.jobs['rest']) + runs(self.jobs['gate']))
        self.assertNotIn('python3 tools/verify.py\n', joined + '\n')   # expanded here, command by command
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
        # review of PR #98 (SHOULD 3): not only the run text. Every former verify step except the tools/verify.py one is in 'rest' as the
        # identical whole step (name, env, working-directory, shell, run), in the same order.
        names = {s['name'] for s in FORMER_VERIFY_STEPS}
        self.assertEqual(len(names), 11)
        self.assertEqual([s for s in steps(self.jobs['rest']) if s.get('name') in names], FORMER_VERIFY_STEPS)

    def test_candidate_tree_check_is_identical_in_preflight_and_rest(self):
        def find(job):
            found = [s for s in steps(job) if s.get('name') == 'Confirm independently tested candidate tree']
            self.assertEqual(len(found), 1)
            return found[0]
        self.assertEqual(find(self.jobs['preflight']), find(self.jobs['rest']))

    def test_the_candidate_tree_check_sees_its_job_environment(self):
        # PR #98 run 50229785327: 'rest' copied verify's steps but not its job-level env, so the candidate-tree step read an empty
        # PRODUCT_SHA and failed. Both jobs that run it carry the same job environment.
        for name in ('preflight', 'rest'):
            self.assertEqual(self.jobs[name].get('env'), {'PRODUCT_SHA': '8ab15779081a588b05016a25bb5cc4ee775e15d6'}, name)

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
        first = find(self.jobs['preflight'])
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
        for name in ('preflight', 'part', 'rest', 'gate'):
            names = [s.get('name') for s in steps(self.jobs[name])]
            self.assertIn('Check out the commit under test', names, name)
            self.assertTrue(any(n in ('Confirm independently tested candidate tree', 'Test the head itself (for a pull request, the merge commit must carry the head\'s tree)') for n in names), name)


if __name__ == '__main__':
    unittest.main()
