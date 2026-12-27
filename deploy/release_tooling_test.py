"""Self-test of the Protected DEV release tooling (no network, no database, no credentials).
Run: python3 -m unittest deploy/release_tooling_test.py   (from the repository root; also run by .github/workflows/b01.yml).
1. render_increment.py: a single increment renders byte-identically to the pinned units handed to MC04 on 2026-12-09, and a range
   N-M renders ONE unit that asserts the exact 001..N-1 ledger once, carries the exact migration bytes N..M in order with their ledger
   rows, holds the temporary c10_definer grant once and revokes it before the final 'exactly M' ledger check.
   The range unit must equal an exact reconstruction (nothing else between the grant and the revoke: no transaction control), and the
   two release batches handed to the connector are pinned.
2. protected-dev-worker-deploy.yml: manual dispatch only, the one Worker, the GitHub Environment protected-dev-worker, the exact gate
   (canonical head with exact-head b01 CI success) before any build or token, no failure tolerance, the token only in the last step of
   each job, the rollback point printed before deploying, a rollback without force to a recorded version id.
   MC04 2026-12-10: version previews stay off - every deploy and the settings-only preview-off action set the subdomain to
   enabled=true, previews_enabled=false, read it back, and prove it from outside (preview host 404, main host to the Access login).
3. protected-dev-db-apply.yml (Owner 2026-12-10: the batches are too large for one connector call, so they run from GitHub with the
   database password as the environment secret SUPABASE_DB_PASSWORD): manual dispatch only, the same environment and exact gate, the
   batch rendered from the dispatched commit and refused unless it is byte-identical to the pinned unit, applied as one simple-query
   message (the rehearsed method) to the one project over TLS, the password only in the last step and only through the environment.
4. .github/workflows/b01.yml (Q00, Owner approval CORE10_OWNER_APPROVAL_CI_ON_PR_2026-12-12): the CI also runs on pull requests whose base
   is the canonical branch ccr-8b686ba2-vitt45, test-only: contents: read, no secret or token in any form, no environment, no deploy,
   no write, no pull_request_target, no schedule, no wildcard, no conditional or failure-tolerant step, and every verification step pinned
   by name and order. A pull-request run checks out GitHub's test merge commit, refuses it unless the exact PR head is one of its parents
   and its tree equals the head's tree (so the workflow that ran and the tree that merges are the head's own) and the payload base is in
   the head, then tests the exact PR head commit. The run is valid only for the base it printed: a later move of the canonical branch is
   not re-tested by a re-run (same payload), so the Lead's merge rule re-checks the current canonical head against the printed base.
   A fork head fails the unmodified workflow red; fork safety itself rests on GitHub's read-only, secret-less fork runs.
   The manual dispatch path and its identity checks are unchanged.
5. Q-REL-FF (Owner 2026-12-14 08:17; MC06 reviews 6323957893, 6342026201): the two release gates still accept an exact-head
   workflow_dispatch success first; without one, they accept a same-repository pull-request run only when canonical was
   fast-forwarded to exactly its head and one compare response from its tested base, judged whole, lists only product paths
   (ReleaseGateBehaviour runs each workflow's real gate step against a fake GitHub API).
6. H-21.7 (Owner yes, E-118; card U5): the generic batch 'next' (GenericBatch) reads the hosted ledger back first, renders N+1..M from it
   byte-identically to the range N+1-M, refuses a gap, an edited applied migration, a ledger ahead of the commit and an empty batch, reads
   the ledger back after the commit and refuses a digest mismatch; the apply step refuses any host or user but the DEV project's."""
import re, subprocess, sys, tempfile, unittest
from hashlib import sha256
from pathlib import Path
root = Path(__file__).resolve().parents[1]
RENDER = root/'deploy/supabase/render_increment.py'
WORKFLOW = root/'.github/workflows/protected-dev-worker-deploy.yml'
DB_WORKFLOW = root/'.github/workflows/protected-dev-db-apply.yml'
APPLY = root/'deploy/supabase/apply-simple.mjs'
REMOTE = root/'deploy/supabase/remote-apply.mjs'
# the two release batches (Owner 2026-12-09 22:08), rehearsed locally and in deploy/release-check.py: range -> (sha256, bytes)
BATCHES = {'039-048': ('39-48', '19b9b89499e29c07db794126a423bb914bbd159f0609439ffe24625c52246220', 561989),
           '049-057': ('49-57', 'dcaa3427638766b6c8f35eccecd10c1ec15b8ea12ecd700135a82a3d489387c3', 700840),
           # Q03 (CORE10_LEAD_INTEGRATION_PLAN): the milestone M1 batch, rendered from canonical 68f739b and rehearsed in deploy/release-check.py
           '058-078': ('58-78', '18a88361254d6b0fb58bdfa8b3c1e9a14231837a8533b4f19b6675ff686e4523', 420039),
           # Q04b (CORE10_LEAD_INTEGRATION_PLAN milestone M2): the TR batch 079-083 (HW3..TR-001, Q04), rehearsed in deploy/release-check.py
           '079-083': ('79-83', '52abc41004b118c71c332f67d983ddd2d0705b809b1996fe743e3b46e808263a', 303879),
           # M3 (MC06 PLAN_C_RULINGS, CRITICAL DEPENDENCY CLOSURE): the contiguous B04 batch 084-102 (Q06 084-087, Q07 088-100,
           # Q08 101-102), one atomic unit onto the 083 ledger, rehearsed in deploy/release-check.py
           '084-102': ('84-102', 'b0addce86d8d59996b316120e07cba1d8a80905a7600cbc9100291ba27ab11d8', 796327),
           # M4 (MC06 ruling MC06-FIN02-103-C014-20261215-01 item 7): G-FIN-02 (103, B04-S7-MD1) as its own forward batch after the
           # released 084-102, one atomic unit onto the 102 ledger, rendered from canonical 8cf13e8 and rehearsed in deploy/release-check.py
           '103-103': ('103-103', '5a9b5169df609db1c4d710e76247e0109bdb853732dbced86a74980f06746d8c', 56943),
           # MC06-INTAKE-0013-20261215: the B03 S4 online wait replay correction (104, B03-S4-R1) as its own forward batch after 103-103,
           # one atomic unit onto the 103 ledger, rendered from the candidate's migration 104 and rehearsed in deploy/release-check.py
           '104-104': ('104-104', 'd9d0378d7e1e7626a39a47ad00588c660cb2aec847087830a8253ff1337551f9', 53479)}
PROJECT = 'oveezwznpqmdehufupbf'
POOLER_HOST = 'aws-0-ap-southeast-1.pooler.supabase.com'   # Supabase session pooler (IPv4; GitHub runners have no IPv6)
MIGRATIONS = sorted((root/'migrations').glob('*.sql'))

def render(arg):
    with tempfile.TemporaryDirectory() as d:
        out = Path(d)/'unit.sql'
        printed = subprocess.run([sys.executable, str(RENDER), arg, str(out)], check=True, capture_output=True, text=True).stdout.split()
        data = out.read_bytes()
    assert printed == [sha256(data).hexdigest(), str(len(data))], printed
    return data

class RenderIncrement(unittest.TestCase):
    def test_single_increment_unchanged(self):
        # pinned 2026-12-09 at c4cda21 (handover to MC04, Drive 1TKMOp-hS_LmzEG5ktkw0BSw_MloDG52y)
        for n, digest in ((39, '09985e46c1812ee5ef618379abafdee5d14e27916c6acde2db2460ecfff5304e'),
                          (48, 'b99a32f08034a26d865756e585deed0155ccd02c5ff16dfab457273aa73d5f18'),
                          (57, 'bc3200d8606bd6d8e10e9820a5687014b87440025a776cacc94f75937b82573a')):
            self.assertEqual(sha256(render(str(n))).hexdigest(), digest, n)

    def check_range(self, first, last):
        unit = render(f'{first}-{last}').decode()
        lines = unit.splitlines()
        self.assertFalse(any(l.lstrip().startswith('\\') for l in lines))
        self.assertEqual(sum(l == 'SELECT pg_advisory_xact_lock(63010, 1);' for l in lines), 1)
        self.assertIn(f"<> {first-1} OR (SELECT max(sequence) FROM foundation.migration) <> {first-1} THEN RAISE EXCEPTION 'expected exactly {first-1} migrations'", unit)
        for i, f in enumerate(MIGRATIONS[:first-1], 1):   # the prior ledger is asserted exactly once, by name and checksum
            self.assertEqual(unit.count(f"sequence={i} AND name='{f.name}' AND sha256='{sha256(f.read_bytes()).hexdigest()}'"), 1, f.name)
        grant = unit.index('GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;')
        revoke = unit.index('REVOKE c10_definer FROM CURRENT_USER;')
        self.assertEqual((unit.count('GRANT c10_definer TO CURRENT_USER'), unit.count('REVOKE c10_definer FROM CURRENT_USER;')), (1, 1))
        pos = grant
        for f in MIGRATIONS[first-1:last]:   # exact bytes in order, each followed by its own ledger row
            n = int(f.name[:3]); text = f.read_text('utf-8')
            self.assertEqual(unit.count(text), 1, f.name)
            body = unit.index(f'-- ===== {f.name}\n' + text, pos)
            row = unit.index(f"INSERT INTO foundation.migration(sequence,name,sha256) VALUES ({n},'{f.name}','{sha256(f.read_bytes()).hexdigest()}');", body)
            self.assertGreater(body, pos); pos = row
        self.assertLess(pos, revoke)
        self.assertEqual(unit.count('INSERT INTO foundation.migration('), last-first+1)
        post = unit.index('DO $post$', revoke)
        self.assertIn(f"<> {last} OR (SELECT max(sequence) FROM foundation.migration) <> {last} THEN RAISE EXCEPTION 'unknown migration in database'", unit[post:])
        self.assertIn('temporary c10_definer grant not revoked', unit[post:])
        return unit

    def test_release_batches_2026_12_09(self):
        # Owner 2026-12-09 22:08: two atomic batches, each under the connector's ~1 MB limit
        for first, last in ((39, 48), (49, 57), (58, 78), (79, 83), (84, 102), (103, 103), (104, 104)):
            self.assertLess(len(self.check_range(first, last).encode()), 1_000_000)

    def test_range_is_exact_reconstruction(self):
        # review 2026-12-09 S4: a range unit is the single-N header, then only the migrations with their ledger rows, then the single-M tail
        for first, last in ((39, 48), (49, 57), (37, 57), (58, 78), (79, 83), (84, 102), (103, 103), (104, 104)):
            single_first, single_last = render(str(first)).decode(), render(str(last)).decode()
            targets = MIGRATIONS[first-1:last]
            # M4: a one-migration range (103-103) carries the single-N title, as render_increment.py writes it (test_range_of_one_equals_single)
            title = targets[0].name if first == last else f'{targets[0].name} .. {targets[-1].name}'
            expected = (f"-- CORE 10 Protected DEV increment: {title} onto the verified 001-{first-1:03d} ledger (render_increment.py).\n"
                        + single_first[single_first.index('\n')+1:single_first.index('-- ===== ')]
                        + ''.join(f"-- ===== {f.name}\n{f.read_text('utf-8')}\nINSERT INTO foundation.migration(sequence,name,sha256) VALUES "
                                  f"({int(f.name[:3])},'{f.name}','{sha256(f.read_bytes()).hexdigest()}');\n" for f in targets)
                        + single_last[single_last.index('REVOKE c10_definer FROM CURRENT_USER;'):])
            self.assertEqual(render(f'{first}-{last}').decode(), expected, (first, last))

    def test_release_batch_digests_pinned(self):
        # the exact units for the Protected DEV release of 2026-12-09 (Owner 22:08), rehearsed locally and in deploy/release-check.py
        for arg, digest, size in BATCHES.values():
            data = render(arg)
            self.assertEqual((sha256(data).hexdigest(), len(data)), (digest, size), arg)

    def test_range_of_one_equals_single(self):
        self.assertEqual(render('45-45'), render('45'))

    def test_bad_ranges_refused(self):
        # past-the-end is derived from the tree (it was the literal '39-99' until Q07 added 088..100 and made 39-99 a real range)
        past = len(list((root/'migrations').glob('[0-9][0-9][0-9]_*.sql'))) + 1
        for arg in ('36', '48-39', f'39-{past}', f'{past}', 'x', '39-', '0-3'):
            with tempfile.TemporaryDirectory() as d:
                r = subprocess.run([sys.executable, str(RENDER), arg, str(Path(d)/'u.sql')], capture_output=True, text=True)
                self.assertNotEqual(r.returncode, 0, arg); self.assertFalse((Path(d)/'u.sql').exists(), arg)

GATE = """      - name: Check dispatch, canonical head and exact-head CI
        env:
          COMMIT: ${{ inputs.commit }}
          GH_TOKEN: ${{ github.token }}
        run: |
          set -euo pipefail
          test "$GITHUB_REPOSITORY_ID" = 1482333914
          test "$GITHUB_REF" = refs/heads/ccr-8b686ba2-vitt45
          [[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]]
          test "$GITHUB_SHA" = "$COMMIT"
          test "$RUNNER_ENVIRONMENT" = github-hosted
          head="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/ccr-8b686ba2-vitt45" --jq .object.sha)"
          test "$head" = "$COMMIT"
          runs="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/b01.yml/runs?head_sha=$COMMIT&status=success&per_page=100" \\
            --jq '[.workflow_runs[] | select(.head_sha == env.COMMIT and .conclusion == "success" and .event == "workflow_dispatch") | .id] | join(" ")')"
          if test -z "$runs"; then
            read -r pr prref prbase <<< "$(gh api "repos/$GITHUB_REPOSITORY/commits/$COMMIT/pulls?per_page=100" \\
              --jq 'if length >= 100 then "" else [.[] | select(.head.sha == env.COMMIT and .base.ref == "ccr-8b686ba2-vitt45" and .base.repo.id == 1482333914 and .head.repo.id == 1482333914) | "\\(.number) \\(.head.ref) \\(.base.sha)"] | unique | if length == 1 then .[0] else "" end end')"
            [[ "$pr" =~ ^[0-9]+$ && -n "$prref" && "$prbase" =~ ^[0-9a-f]{40}$ ]] || exit 1
            run="$(PRREF="$prref" gh api "repos/$GITHUB_REPOSITORY/actions/workflows/b01.yml/runs?head_sha=$COMMIT&status=success&event=pull_request&per_page=100" \\
              --jq 'if .total_count >= 100 then "" else [.workflow_runs[] | select(.head_sha == env.COMMIT and .event == "pull_request" and .status == "completed" and .conclusion == "success" and .repository.id == 1482333914 and .head_repository.id == 1482333914 and .head_branch == env.PRREF) | .id] | unique | if length == 1 then .[0] else "" end end')"
            [[ "$run" =~ ^[0-9]+$ ]] || exit 1
            job="$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/jobs?per_page=100" \\
              --jq 'if .total_count >= 100 then "" else [.jobs[] | select(.name == "gate" or .name == "rest")] | if (map(.name) | sort) == ["gate", "rest"] and all(.[]; .status == "completed" and .conclusion == "success") then (.[] | select(.name == "rest") | .id) else "" end end')"
            [[ "$job" =~ ^[0-9]+$ ]] || exit 1
            base="$(gh api --allow-escape-sequences "repos/$GITHUB_REPOSITORY/actions/jobs/$job/logs" \\
              | sed -nE 's/^[0-9TZ:.-]+ Merge commit and parents: [0-9a-f]{40}( [0-9a-f]{40}){1,2}; payload base ([0-9a-f]{40})\\r?$/\\2/p' | sort -u)"
            [[ "$base" =~ ^[0-9a-f]{40}$ && "$base" == "$prbase" ]] || exit 1
            listing="$(gh api "repos/$GITHUB_REPOSITORY/compare/$base...$COMMIT" --jq '
              def path: type == "string" and length > 0 and all(explode[]; . > 32 and . < 127);
              def moved: .status == "renamed" or .status == "copied";
              def entry: type == "object" and (.filename | path) and (.status | type) == "string" and if moved
                then (.previous_filename | path) and .previous_filename != .filename
                else (.status | IN("added", "removed", "modified", "changed", "unchanged")) and (has("previous_filename") | not) end;
              if type == "object" and .status == "ahead" and (.ahead_by | type) == "number" and (.behind_by | type) == "number"
                and (.files | type) == "array" and all(.files[]; entry) and (.files | map(.filename) | unique | length) == (.files | length)
              then [.files[] | .filename, (select(moved) | .previous_filename)] as $paths
                | "\\(.status) \\(.ahead_by) \\(.behind_by) \\(.files | length) \\($paths | length)", $paths[]
              else "" end')"
            { read -r status ahead behind files count; mapfile -t paths; } <<< "$listing"
            test "$status" = ahead || exit 1
            [[ "$ahead" =~ ^[1-9][0-9]*$ ]] || exit 1
            test "$behind" = 0 || exit 1
            [[ "$files" =~ ^[1-9][0-9]*$ ]] || exit 1
            test "$files" -lt 300 || exit 1
            [[ "$count" =~ ^[1-9][0-9]*$ ]] && (( count >= files && count <= 2 * files && ${#paths[@]} == count )) || exit 1
            for p in "${paths[@]}"; do
              [[ ! "${p,,}" =~ ^\\.github(/|$) ]] || exit 1
            done
            runs="pull_request run $run (PR #$pr, tested base $base, fast-forwarded)"
          fi
          test -n "$runs"
          printf 'Canonical head %s; exact-head b01.yml success run(s): %s\\n' "$COMMIT" "$runs"
"""
ROLLBACK_GATE = """      - name: Check dispatch and version id
        env:
          VERSION_ID: ${{ inputs.rollback_version_id }}
        run: |
          set -euo pipefail
          test "$GITHUB_REPOSITORY_ID" = 1482333914
          test "$GITHUB_REF" = refs/heads/ccr-8b686ba2-vitt45
          test "$RUNNER_ENVIRONMENT" = github-hosted
          [[ "$VERSION_ID" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]
"""
PREVIEW_OFF_GATE = """      - name: Check dispatch
        run: |
          set -euo pipefail
          test "$GITHUB_REPOSITORY_ID" = 1482333914
          test "$GITHUB_REF" = refs/heads/ccr-8b686ba2-vitt45
          test "$RUNNER_ENVIRONMENT" = github-hosted
"""
PREVIEW_GUARD = r"""          # Version previews off (MC04 2026-12-10): set it, read it back, then prove it from outside with no credentials.
          # A failure after a deploy leaves the new version live; a rollback does not change previews, preview-off does.
          subdomain="$(curl --fail-with-body -sS -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' \
            -H 'Cloudflare-Workers-Script-Api-Date: 2025-08-01' --data '{"enabled":true,"previews_enabled":false}' "$api/subdomain" | jq -c '.result')"
          printf 'Subdomain set, response: %s\n' "$subdomain"
          subdomain="$(curl --fail-with-body -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$api/subdomain" | jq -c '.result | {enabled, previews_enabled}')"
          printf 'Subdomain read back: %s\n' "$subdomain"
          test "$subdomain" = '{"enabled":true,"previews_enabled":false}'
          active="$(curl --fail-with-body -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$api/deployments" \
            | jq -r '.result.deployments[0] | if (.versions | length) == 1 and .versions[0].percentage == 100 then .versions[0].version_id else error("not one version at 100%") end')"
          metadata="$(curl --fail-with-body -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$api/versions/$active" | jq -c '.result.metadata | {has_preview, created_on}')"
          printf 'Active version %s; its metadata: %s\n' "$active" "$metadata"
          preview="https://${active:0:8}-core10-erp-dev-owner-preview.mistybari99.workers.dev/"
          for attempt in $(seq 1 24); do
            if code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 "$preview")" && [[ "$code" == 404 ]]; then break; fi
            sleep 5
          done
          printf 'Anonymous GET %s -> %s (attempt %s)\n' "$preview" "$code" "$attempt"
          test "$code" = 404
          for path in / /api/approval-settings /assets/; do
            got="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 20 "https://core10-erp-dev-owner-preview.mistybari99.workers.dev$path")"
            printf 'Anonymous GET main host %s -> %s\n' "$path" "$got"
            [[ "$got" == '302 https://weathered-sound-05dd.cloudflareaccess.com/cdn-cgi/access/login/core10-erp-dev-owner-preview.mistybari99.workers.dev?'* ]]
          done
"""
API = 'api=https://api.cloudflare.com/client/v4/accounts/382a468cf1bde26b7b3c480acc409732/workers/scripts/core10-erp-dev-owner-preview'

class DeployWorkflow(unittest.TestCase):
    WORKFLOW = WORKFLOW
    def setUp(self):
        self.text = self.WORKFLOW.read_text()
        self.code = '\n'.join(l for l in self.text.splitlines() if not l.lstrip().startswith('#')) + '\n'
        jobs = self.code.split('\njobs:\n', 1)[1]
        self.jobs = dict(re.findall(r'^  ([\w-]+):\n((?:    .*\n|\n)*)', jobs, re.M))

    def steps(self, job):
        body = self.jobs[job].split('    steps:\n', 1)[1]
        return ['      - name: ' + b for b in body.split('      - name: ')[1:]]

    def test_manual_dispatch_only(self):
        on = re.search(r'^on:\n((?:  .*\n|\n)+?)(?=^\S)', self.code, re.M).group(1)
        self.assertEqual(re.findall(r'^  (\w+):', on, re.M), ['workflow_dispatch'])
        for word in ('push', 'pull_request', 'pull_request_target', 'schedule', 'workflow_run', 'workflow_call',
                     'repository_dispatch', 'cron'):
            self.assertNotRegex(self.code, rf'\b{word}\b\s*:', word)   # no trigger key anywhere
        self.assertNotRegex(self.code, r'\bcron\b', 'cron')

    def test_jobs_and_environment(self):
        # review 2026-12-09 M1: both jobs run in the GitHub Environment whose secret only the canonical branch can read
        self.assertEqual(sorted(self.jobs), ['deploy', 'preview-off', 'rollback'])
        for job, cond in (('deploy', "inputs.action == 'deploy'"), ('rollback', "inputs.action == 'rollback'"),
                          ('preview-off', "inputs.action == 'preview-off'")):
            self.assertEqual(re.findall(r'^    (\w[\w-]*):', self.jobs[job], re.M), ['if', 'runs-on', 'environment', 'timeout-minutes', 'steps'], job)
            self.assertIn(f'    if: {cond}\n    runs-on: ubuntu-24.04\n    environment: protected-dev-worker\n', self.jobs[job])
        self.assertEqual(self.code.count('environment:'), 3)

    def test_no_failure_tolerance(self):
        for word in ('continue-on-error', 'always()', 'failure()', 'cancelled()', '|| true', 'set +e', '|| :'):
            self.assertNotIn(word, self.code, word)
        for job in self.jobs:
            for step in self.steps(job):
                if 'run: |' in step:
                    self.assertIn('run: |\n', step); self.assertRegex(step, r'run: \|\n\s+(set -euo pipefail|test |bash |npm ci)', step[:60])

    def test_gate_first_and_exact(self):
        # review 2026-12-09 S3: the gate is pinned verbatim and runs first, before checkout, build and any token
        deploy, rollback = self.steps('deploy'), self.steps('rollback')
        self.assertEqual(deploy[0], GATE)
        self.assertEqual([s.split('\n')[0][14:] for s in deploy], ['Check dispatch, canonical head and exact-head CI', 'Check out the canonical head',
                         'Install pinned CI toolchain', 'Build exactly as the b01.yml dry run (no credentials)', 'Deploy core10-erp-dev-owner-preview'])
        self.assertEqual(rollback[0], ROLLBACK_GATE)
        self.assertEqual([s.split('\n')[0][14:] for s in rollback], ['Check dispatch and version id', 'Roll back core10-erp-dev-owner-preview'])
        self.assertEqual(self.steps('preview-off')[0], PREVIEW_OFF_GATE)
        self.assertEqual([s.split('\n')[0][14:] for s in self.steps('preview-off')],
                         ['Check dispatch', 'Turn version previews off for core10-erp-dev-owner-preview (settings only; the active version is kept)'])
        self.assertIn('        with:\n          ref: ${{ inputs.commit }}\n          persist-credentials: false\n', deploy[1])
        self.assertIn('uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683\n', deploy[1])
        self.assertEqual(len(re.findall(r'uses:', self.code)), 1)

    def test_one_worker_one_account(self):
        self.assertEqual(set(re.findall(r'core10-[a-z0-9-]+', self.code)), {'core10-erp-dev-owner-preview'})
        self.assertEqual(set(re.findall(r'accounts/([0-9a-f]+)', self.code)), {'382a468cf1bde26b7b3c480acc409732'})
        # review 2026-12-09 S3: every wrangler invocation, in any spelling, is one of exactly these two lines
        self.assertEqual([l.strip() for l in self.code.splitlines() if re.search(r'\bwrangler\b', l)],
                         ['npx wrangler deploy --dry-run --outdir dist', 'npx wrangler deploy --name core10-erp-dev-owner-preview --outdir deployed'])
        self.assertEqual([l.strip() for l in self.code.splitlines() if l.strip().startswith('api=')], [API, API, API])
        curls = [l for l in re.sub(r'\\\n\s*', ' ', self.code).splitlines() if re.search(r'\bcurl\b', l)]
        # MC04 2026-12-10: a token-bearing curl reaches only this Worker's deployments, subdomain and active-version endpoints;
        # a curl without the token reaches only the version-preview host or the main host (the outside checks)
        api_urls = {'"$api/deployments"', '"$api/subdomain"', '"$api/versions/$active"'}
        for l in curls:
            if 'CLOUDFLARE_API_TOKEN' in l:
                urls = re.findall(r'"\$api[^"]*"', l); self.assertEqual(len(urls), 1, l); self.assertIn(urls[0], api_urls, l)
                self.assertNotRegex(l, r'https?://', l)
            else:
                self.assertRegex(l, r'="\$\(curl -sS -o /dev/null -w \'[^\']+\' --max-time 20 "(\$preview|https://core10-erp-dev-owner-preview\.mistybari99\.workers\.dev\$path)"\)"( && \[\[ "\$code" == 404 \]\]; then break; fi)?$', l)
        self.assertEqual(len(curls), 3 + 2 * 6 + 3)   # before: 3; the guard twice; preview-off: 3 reads around it
        self.assertNotRegex(self.code, r'force')

    def test_deploy_keeps_dashboard_settings(self):
        cfg = (root/'deploy/worker/wrangler.jsonc').read_text()
        self.assertIn('"keep_vars": true', cfg)
        self.assertNotRegex(cfg, r'"(routes|route|vars|kv_namespaces|d1_databases|r2_buckets|services|triggers)"\s*:')

    def test_token_only_where_needed(self):
        # review 2026-12-09 N6: the bare word 'secrets' appears exactly twice, each time as the token of the last step of a job
        self.assertEqual(len(re.findall(r'\bsecrets\b', self.code)), 3)
        self.assertEqual(self.code.count('CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}'), 3)
        for job in self.jobs:
            holders = [s for s in self.steps(job) if 'secrets' in s]
            self.assertEqual(holders, [self.steps(job)[-1]], job)
        self.assertNotIn('toJSON', self.code)
        self.assertRegex(self.code, r'permissions:\n  contents: read\n  actions: read\n')

    def test_rollback_without_force(self):
        # review 2026-12-09 S1: one deployments API call, 100% to the recorded version, never forced (a changed secret is refused)
        step = self.steps('rollback')[-1]
        self.assertIn('VERSION_ID: ${{ inputs.rollback_version_id }}', step)
        self.assertIn("'{strategy: \"percentage\", versions: [{version_id: $v, percentage: 100}], annotations: {\"workers/message\": $m}}'", step)
        self.assertIn('curl --fail-with-body -sS -X POST', step)

    def test_rollback_point_hashes_and_version_printed(self):
        # review 2026-12-09 S2/N3: rollback point and head re-check before the deploy; version id printed before the bundle comparison
        step = self.steps('deploy')[-1]
        order = ['printf \'Active deployment before this deploy (rollback point):', 'jq -c \'.result.deployments[0] | {id, created_on, versions}\'',
                 'test "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/ccr-8b686ba2-vitt45" --jq .object.sha)" = "$COMMIT"',
                 'npx wrangler deploy --name core10-erp-dev-owner-preview --outdir deployed', 'new version id %s', 'Bundle (uploaded) sha256',
                 'cat ../../asset-hashes.txt', 'cmp dist/worker.js deployed/worker.js']
        self.assertEqual([step.index(x) for x in order], sorted(step.index(x) for x in order))
        build = self.steps('deploy')[3]
        for needle in ('node build-assets.mjs | tee ../../asset-hashes.txt', 'npx wrangler deploy --dry-run --outdir dist', 'sha256sum dist/worker.js'):
            self.assertIn(needle, build)

    def test_previews_stay_off(self):
        # MC04 Protected DEV release verification 2026-12-10 section 5: wrangler.jsonc preview_urls false was not what Cloudflare held after
        # deploy 3a9e34b6. Every deploy and the settings-only preview-off action set it, read it back, and prove it from outside.
        cfg = (root/'deploy/worker/wrangler.jsonc').read_text()
        self.assertIn('"workers_dev": true,\n  "preview_urls": false,', cfg)
        self.assertEqual(self.text.count(PREVIEW_GUARD), 2)   # verbatim, comment included, in exactly two places
        guard = ''.join(l for l in PREVIEW_GUARD.splitlines(True) if not l.lstrip().startswith('#'))   # steps() is built from code lines
        deploy, off = self.steps('deploy')[-1], self.steps('preview-off')[-1]
        self.assertEqual(deploy.count(guard), 1); self.assertEqual(off.count(guard), 1)
        # right after the bundle check, last; the version probed is the one just deployed
        self.assertTrue(deploy.endswith('cmp dist/worker.js deployed/worker.js\n' + guard + '          test "$active" = "$version_id"\n'))
        # preview-off: settings only, the active deployment is printed before and must be the same after; no build, no deploy, no rollback
        self.assertNotIn('wrangler', self.jobs['preview-off']); self.assertNotIn('uses:', self.jobs['preview-off'])
        self.assertNotIn('"$api/deployments" -X POST', off); self.assertEqual(off.count('-X POST'), 1)
        order = ["printf 'Subdomain before: %s", "printf 'Recent deployments: %s", "printf 'Active deployment before: %s", guard, "printf 'Active deployment after: %s",
                 'test "$after" = "$before"']
        self.assertEqual([off.index(x) for x in order], sorted(off.index(x) for x in order))
        self.assertIn("        options: [deploy, rollback, preview-off]\n", self.text)
        # review PR #45 N3: the only writes are the guard's subdomain POST (twice) and the rollback's deployments POST
        self.assertEqual(self.code.count('-X '), 3); self.assertEqual(self.code.count('-X POST'), 3)
        self.assertEqual(self.code.count('--data'), 3); self.assertNotIn('--request', self.code); self.assertNotIn('-d ', self.code)

DB_GATE_NAMES = ['Check dispatch, canonical head and exact-head CI', 'Check out the canonical head', 'Install pinned CI toolchain',
                 'Render the batch and check its pinned digest (no credentials)', 'Apply the batch to Protected DEV in one transaction']

APPLY_STEP = """      - name: Apply the batch to Protected DEV in one transaction
        env:
          PGHOST: %s
          PGPORT: 5432
          PGUSER: postgres.%s
          PGDATABASE: postgres
          PGPASSWORD: ${{ secrets.SUPABASE_DB_PASSWORD }}
          COMMIT: ${{ inputs.commit }}
          BATCH: ${{ inputs.batch }}
          GH_TOKEN: ${{ github.token }}
        run: |
          set -euo pipefail
          test "$PGHOST" = %s
          test "$PGUSER" = postgres.%s
          test "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/ccr-8b686ba2-vitt45" --jq .object.sha)" = "$COMMIT"
          if test "$BATCH" = preview-readback; then
            env -u GH_TOKEN node deploy/supabase/readonly-query.mjs --remote unit.sql
          elif test "$BATCH" = next; then
            env -u GH_TOKEN node deploy/supabase/readonly-query.mjs --remote deploy/supabase/ledger-readback.sql > ledger-before.jsonl
            rendered="$(env -u GH_TOKEN -u PGPASSWORD python3 deploy/supabase/render_increment.py next ledger-before.jsonl unit.sql)"
            read -r unit_sha unit_size range <<< "$rendered"
            [[ "$unit_sha" =~ ^[0-9a-f]{64}$ && "$range" =~ ^[0-9]+-[0-9]+$ ]]
            test "$(sha256sum unit.sql | cut -d' ' -f1)" = "$unit_sha"
            printf 'Batch next = %%s rendered from %%s: sha256 %%s, %%s bytes\\n' "$range" "$COMMIT" "$unit_sha" "$unit_size"
            env -u GH_TOKEN node deploy/supabase/apply-simple.mjs --remote unit.sql
            env -u GH_TOKEN node deploy/supabase/readonly-query.mjs --remote deploy/supabase/ledger-readback.sql > ledger-after.jsonl
            env -u GH_TOKEN -u PGPASSWORD python3 deploy/supabase/render_increment.py verify ledger-after.jsonl "${range#*-}"
          else
            env -u GH_TOKEN node deploy/supabase/apply-simple.mjs --remote unit.sql
          fi
""" % (POOLER_HOST, PROJECT, POOLER_HOST, PROJECT)

class DbApplyWorkflow(DeployWorkflow):
    """Owner 2026-12-10 ("হ্যাঁ, মনে আছে" to the GitHub database path): the batches run from GitHub, nothing else does."""
    WORKFLOW = DB_WORKFLOW
    def test_jobs_and_environment(self):
        self.assertEqual(list(self.jobs), ['apply'])
        self.assertEqual(re.findall(r'^    (\w[\w-]*):', self.jobs['apply'], re.M), ['runs-on', 'environment', 'timeout-minutes', 'steps'])
        self.assertIn('    runs-on: ubuntu-24.04\n    environment: protected-dev-worker\n', self.jobs['apply'])
        self.assertEqual(self.code.count('environment:'), 1)
        # one queue with the Worker deploy: a batch and a deploy never run at the same time
        self.assertRegex(self.code, r'\nconcurrency:\n  group: protected-dev-worker\n  cancel-in-progress: false\n')
        self.assertIn('protected-dev-worker\n  cancel-in-progress: false', WORKFLOW.read_text())

    def test_inputs(self):
        on = self.code.split('\npermissions:', 1)[0] + '\n'
        self.assertIn("      batch:\n        description: the release batch (one transaction)\n        required: true\n        type: choice\n"
                      "        options: ['039-048', '049-057', '058-078', '079-083', '084-102', '103-103', '104-104', '105-108', 'next', 'preview-readback', 'preview-arm', 'preview-bootstrap']\n", on)
        self.assertIn('      commit:\n        description: full SHA of the canonical head, with exact-head b01.yml CI success\n        required: true\n'
                      '        type: string\n', on)
        self.assertEqual(re.findall(r'^      (\w+):', on, re.M), ['batch', 'commit'])   # H-16.3: no Owner input (owner_subject_sha256 removed)

    def test_gate_first_and_exact(self):
        steps = self.steps('apply')
        self.assertEqual(steps[0], GATE)
        self.assertEqual([s.split('\n')[0][14:] for s in steps], DB_GATE_NAMES)
        self.assertIn('        with:\n          ref: ${{ inputs.commit }}\n          persist-credentials: false\n', steps[1])
        self.assertIn('uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683\n', steps[1])
        self.assertEqual(len(re.findall(r'uses:', self.code)), 1)
        self.assertIn('bash .github/ci/b01-tools.sh', steps[2])

    def test_batch_rendered_and_pinned(self):
        step = self.steps('apply')[3]
        self.assertIn('BATCH: ${{ inputs.batch }}', step)
        self.assertNotIn('secrets', step)
        for batch, (arg, digest, size) in BATCHES.items():   # the same pins as RenderIncrement.test_release_batch_digests_pinned
            self.assertIn(f'{batch}) range={arg}; want={digest}; size={size} ;;', step)
        self.assertIn("*) exit 1 ;;", step)
        for needle in ('npm ci --ignore-scripts --no-audit --no-fund', 'python3 deploy/supabase/render_increment.py "$range" unit.sql',
                       'test "$(sha256sum unit.sql | cut -d\' \' -f1)" = "$want"', 'test "$(stat -c %s unit.sql)" = "$size"'):
            self.assertIn(needle, step)

    def test_one_project_one_secret(self):
        step = self.steps('apply')[-1]
        # review 2026-12-10 S3/N1: the whole apply step is pinned verbatim; the canonical head is re-checked just before the apply
        self.assertEqual(step, APPLY_STEP)
        self.assertEqual(len(re.findall(r'\bsecrets\b', self.code)), 1)
        self.assertIn('          PGPASSWORD: ${{ secrets.SUPABASE_DB_PASSWORD }}\n', step)
        for line in (f'          PGHOST: {POOLER_HOST}\n', '          PGPORT: 5432\n', f'          PGUSER: postgres.{PROJECT}\n', '          PGDATABASE: postgres\n'):
            self.assertIn(line, step)
        self.assertEqual(set(re.findall(r'[a-z0-9.-]+\.supabase\.(?:com|co)\b', self.code)), {POOLER_HOST})
        self.assertEqual(set(re.findall(r'postgres\.([a-z]{20})', self.code)), {PROJECT})
        # H-21.7: the generic batch adds only the read-only ledger read-back (before and after) and the same apply command
        ledger_read = 'env -u GH_TOKEN node deploy/supabase/readonly-query.mjs --remote deploy/supabase/ledger-readback.sql > ledger-%s.jsonl'
        self.assertEqual([l.strip() for l in step.splitlines() if 'node ' in l], ['env -u GH_TOKEN node deploy/supabase/readonly-query.mjs --remote unit.sql',
                                                                               ledger_read % 'before', 'env -u GH_TOKEN node deploy/supabase/apply-simple.mjs --remote unit.sql',
                                                                               ledger_read % 'after', 'env -u GH_TOKEN node deploy/supabase/apply-simple.mjs --remote unit.sql'])
        for word in ('psql', 'curl', 'wrangler', 'PGPASSWORD=', '$PGPASSWORD', 'toJSON', 'GITHUB_ENV', 'defaults:'):
            self.assertNotIn(word, self.code, word)
        self.assertRegex(self.code, r'permissions:\n  contents: read\n  actions: read\n')

    def test_apply_remote_mode(self):
        # password only from the environment (never argv), refused before any connection when the environment is incomplete
        src, remote = APPLY.read_text(), REMOTE.read_text()
        # Q03: the command line gives the remote path (remote-apply.mjs) the pinned authority and no other; no main-module guard to fail open
        self.assertIn("  try { ca = readFileSync(SUPABASE_CA, 'utf8'); unit = readFileSync(process.argv[3], 'utf8'); }\n", src)
        self.assertIn("  process.exitCode = await applyRemote(process.env, ca, unit);\n", src)
        self.assertEqual(src.count('SUPABASE_CA'), 2); self.assertEqual(src.count('applyRemote'), 2)   # each imported once, used once
        self.assertNotIn('import.meta', src); self.assertEqual(src.count('.simple()'), 1)   # the local rehearsal apply only
        # TLS verified against the given authority with the host name checked (deploy/supabase/remote-tls.mjs), SCRAM (review S1)
        self.assertIn("password: env.PGPASSWORD, ssl: verifiedTls(ca, env.PGHOST), require_auth: 'scram-sha-256', prepare: false", remote)
        for outcome in ('BATCH COMMITTED (one transaction)', 'NOT CONNECTED', 'NOT COMMITTED', 'OUTCOME UNKNOWN',
                        "e instanceof postgres.PostgresError && e.severity === 'ERROR'"):   # review S2; Q03: NOT CONNECTED before the batch is sent
            self.assertIn(outcome, remote)
        self.assertEqual(remote.count('.simple()'), 3)   # ledger before, the batch as ONE simple-query message, ledger after
        self.assertIn('    sent = true;\n    try { await sql.unsafe(unit).simple(); }\n', remote)   # review tls-1: once sent, never NOT CONNECTED
        r = subprocess.run(['node', str(APPLY), '--remote', 'unit.sql'], capture_output=True, text=True, cwd=root,
                           env={'PATH': __import__('os').environ['PATH'], 'PGHOST': POOLER_HOST})
        self.assertEqual(r.returncode, 1); self.assertIn('apply-simple: --remote needs PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD', r.stderr)

    def test_tls_verified_no_bypass(self):
        # Q03: no weaker TLS form anywhere on the batch path; the workflow no longer carries the 'not verified' disclosure
        for f in sorted((root/'deploy/supabase').glob('*.mjs')):
            if f.name.endswith('-test.mjs'): continue
            src = f.read_text()
            for word in ("'require'", 'rejectUnauthorized: false', 'NODE_TLS_REJECT_UNAUTHORIZED', 'sslmode', "'prefer'", "'allow'", 'checkServerIdentity: ()'):
                self.assertNotIn(word, src, (f.name, word))
        self.assertNotIn('not verified', self.text)
        self.assertIn('verified against the pinned Supabase Root 2021 CA (deploy/supabase/supabase-root-2021-ca.crt',
                      ' '.join(l[2:] for l in self.text.splitlines() if l.startswith('# ')))   # the header comment, as one text
        ca = root/'deploy/supabase/supabase-root-2021-ca.crt'
        self.assertEqual(sha256(ca.read_bytes()).hexdigest(), '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7')

    def test_tls_self_test(self):
        # Q03: deploy/supabase/remote-tls-test.mjs (throwaway authorities, a local protocol endpoint, the command line in a hostile environment)
        # review F1: the TAP reporter is named (Node 24 in CI defaults to the spec reporter even when piped)
        r = subprocess.run(['node', '--test', '--test-reporter=tap', 'deploy/supabase/remote-tls-test.mjs'], capture_output=True, text=True, cwd=root)
        self.assertEqual(r.returncode, 0, r.stdout[-3000:] + r.stderr[-2000:])
        self.assertRegex(r.stdout, r'\n# pass 11\n# fail 0\n')

    # inherited Worker-only checks that do not apply to this workflow
    test_one_worker_one_account = test_deploy_keeps_dashboard_settings = test_token_only_where_needed = None
    test_rollback_without_force = test_rollback_point_hashes_and_version_printed = test_previews_stay_off = None

READONLY = root/'deploy/supabase/readonly-query.mjs'
RENDER_PREVIEW = root/'deploy/supabase/preview/render_preview.py'
PREVIEW_BOOTSTRAP = root/'deploy/supabase/preview/bootstrap-owner.sql'
PREVIEW_READBACK = root/'deploy/supabase/preview/readback-preview.sql'
OLD_PIN = '__OWNER_SUBJECT_SHA256__'   # the Owner-pick placeholder of earlier rounds: gone (H-16.3)

class PreviewTooling(unittest.TestCase):
    """H-13.5 / G-15.1 (Lead); control H-16.1/H-16.3: the preview units and their tools. render_preview.py copies the Owner bootstrap and the
    readback, verified (no placeholder: the bootstrap takes no input and selects the sole eligible sign-in); readonly-query.mjs runs a unit only
    if it is wrapped BEGIN READ ONLY ... ROLLBACK with nothing but read statements between, prints result rows as JSON lines, and never
    prints connection details. No network, no database: the remote path is refused before any connection is opened."""
    def check(self, text):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d)/'unit.sql'; f.write_text(text)
            return subprocess.run(['node', str(READONLY), '--check', str(f)], capture_output=True, text=True, cwd=root)

    def test_readback_unit_is_read_only(self):
        r = self.check(PREVIEW_READBACK.read_text())
        self.assertEqual(r.returncode, 0, r.stderr); self.assertIn('readonly-query: read-only unit ok', r.stdout)

    def test_refuses_any_unit_not_wrapped_read_only(self):
        ok = 'BEGIN READ ONLY;\nSELECT 1;\nROLLBACK;\n'
        self.assertEqual(self.check(ok).returncode, 0)
        # a DO body's plpgsql BEGIN/END and words inside strings or comments are not statements
        self.assertEqual(self.check("BEGIN READ ONLY;\n-- COMMIT;\nDO $x$ BEGIN PERFORM 1; END $x$;\nSELECT 'COMMIT; END;' AS t;\nROLLBACK;\n").returncode, 0)
        bad = {'no wrapper': 'SELECT 1;\n',
               'plain begin': 'BEGIN;\nSELECT 1;\nROLLBACK;\n',
               'ends with commit': 'BEGIN READ ONLY;\nSELECT 1;\nCOMMIT;\n',
               'commit inside': 'BEGIN READ ONLY;\nCOMMIT;\nSELECT 1;\nROLLBACK;\n',
               'end inside': 'BEGIN READ ONLY;\nEND;\nSELECT 1;\nROLLBACK;\n',
               'rollback early': 'BEGIN READ ONLY;\nROLLBACK;\nSELECT 1;\nROLLBACK;\n',
               'statement after rollback': 'BEGIN READ ONLY;\nSELECT 1;\nROLLBACK;\nSELECT 2;\n',
               'read write': 'BEGIN READ WRITE;\nSELECT 1;\nROLLBACK;\n',
               'write statement': 'BEGIN READ ONLY;\nINSERT INTO t VALUES (1);\nROLLBACK;\n',
               'set': 'BEGIN READ ONLY;\nSET transaction_read_only = off;\nROLLBACK;\n',
               'set_config read only': "BEGIN READ ONLY;\nSELECT set_config('transaction_read_only','off',true);\nROLLBACK;\n",
               'session characteristics': 'BEGIN READ ONLY;\nSELECT 1;\nROLLBACK;\nSET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE;\n',
               'call': 'BEGIN READ ONLY;\nCALL p();\nROLLBACK;\n',
               'unterminated quote': "BEGIN READ ONLY;\nSELECT 'x;\nROLLBACK;\n",
               'psql meta': 'BEGIN READ ONLY;\n\\gset\nROLLBACK;\n',
               'the bootstrap template': PREVIEW_BOOTSTRAP.read_text()}
        for name, text in bad.items():
            r = self.check(text)
            self.assertEqual(r.returncode, 1, name); self.assertIn('readonly-query: REFUSED', r.stderr, name)

    def test_remote_needs_environment_and_prints_no_connection_details(self):
        env = {'PATH': __import__('os').environ['PATH'], 'PGHOST': POOLER_HOST}
        r = subprocess.run(['node', str(READONLY), '--remote', str(PREVIEW_READBACK)], capture_output=True, text=True, cwd=root, env=env)
        self.assertEqual(r.returncode, 1); self.assertIn('readonly-query: --remote needs PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD', r.stderr)
        self.assertNotIn(POOLER_HOST, r.stdout + r.stderr)
        # an address is refused by the verified-TLS rule before any socket is opened; nothing of the connection is echoed
        env = {'PATH': env['PATH'], 'PGHOST': '127.0.0.1', 'PGPORT': '1', 'PGUSER': 'postgres.secretuser', 'PGDATABASE': 'secretdb', 'PGPASSWORD': 'secretpw'}
        r = subprocess.run(['node', str(READONLY), '--remote', str(PREVIEW_READBACK)], capture_output=True, text=True, cwd=root, env=env)
        self.assertEqual(r.returncode, 1); self.assertIn('readonly-query: NOT CONNECTED', r.stderr)
        for word in ('127.0.0.1', 'secretuser', 'secretdb', 'secretpw'): self.assertNotIn(word, r.stdout + r.stderr, word)
        # a unit that is not read-only is refused before the environment is even read
        with tempfile.TemporaryDirectory() as d:
            f = Path(d)/'u.sql'; f.write_text('SELECT 1;\n')
            r = subprocess.run(['node', str(READONLY), '--remote', str(f)], capture_output=True, text=True, cwd=root, env=env)
        self.assertEqual(r.returncode, 1); self.assertIn('readonly-query: REFUSED', r.stderr); self.assertNotIn('NOT CONNECTED', r.stderr)

    def test_remote_path_reuses_the_verified_connection(self):
        src, remote = READONLY.read_text(), REMOTE.read_text()
        self.assertIn("import { remoteConnection } from './remote-apply.mjs';", src)
        self.assertIn("import { SUPABASE_CA } from './remote-tls.mjs';", src)
        self.assertEqual(remote.count('export function remoteConnection(env, ca)'), 1)
        self.assertIn('    sql = remoteConnection(env, ca);\n', remote)   # applyRemote and readonly-query open the same connection
        self.assertNotIn('verifiedTls', src); self.assertNotIn('password', src.replace('PGPASSWORD', ''))
        self.assertNotRegex(src, r'console\.\w+\([^)]*env\.')   # no environment value is ever printed

    def render_preview(self, *args):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)/'out.sql'
            r = subprocess.run([sys.executable, str(RENDER_PREVIEW), *args, str(out)], capture_output=True, text=True)
            return r, (out.read_bytes() if out.exists() else None)

    def test_render_preview_bootstrap(self):
        # H-16.3: the bootstrap takes no input; the renderer copies it verified and refuses an Owner digest (the earlier form)
        template = PREVIEW_BOOTSTRAP.read_text()
        self.assertNotIn(OLD_PIN, template); self.assertNotRegex(template, r'__[A-Z][A-Z0-9_]*__')
        r, data = self.render_preview('bootstrap')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(data, PREVIEW_BOOTSTRAP.read_bytes())
        self.assertEqual(r.stdout.split(), [sha256(data).hexdigest(), str(len(data))])
        digest = sha256(b'synthetic-subject').hexdigest()
        for extra in ([digest], ['x', 'y']):
            r, data = self.render_preview('bootstrap', *extra)
            self.assertEqual(r.returncode, 1, extra); self.assertIsNone(data, extra); self.assertNotIn(digest, r.stdout)
        import importlib.util
        spec = importlib.util.spec_from_file_location('render_preview', RENDER_PREVIEW); mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
        self.assertEqual(mod.render_bootstrap('SELECT 1;\n'), 'SELECT 1;\n')
        for t in ('a ' + OLD_PIN + ' b', 'x __DEPLOYMENT_COMMIT__', '\\set x 1\n'):
            with self.assertRaises(SystemExit): mod.render_bootstrap(t)

    def test_render_preview_readback(self):
        # #107 NIT 1: the readback is rendered with the dispatched commit (one placeholder, inside the binding query)
        template, sha = PREVIEW_READBACK.read_text(), 'c0ffee07' * 5
        self.assertEqual(template.count('__READBACK_COMMIT__'), 1)
        r, data = self.render_preview('readback', sha)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(data, template.replace('__READBACK_COMMIT__', sha).encode())
        self.assertEqual(r.stdout.split(), [sha256(data).hexdigest(), str(len(data))])
        for bad in ([], [sha.upper()], [sha[:-1]], ['g' * 40], [sha, 'extra']):
            r, data = self.render_preview('readback', *bad)
            self.assertEqual(r.returncode, 1, bad); self.assertIsNone(data, bad)
        r, _ = self.render_preview('other')
        self.assertEqual(r.returncode, 1)
        for col in ('AS demo_binding_epoch', 'AS demo_binding_unexpired', 'AS demo_binding_days_left', 'AS demo_system_identifier_stamped',
                    'AS demo_commit_matches', 'AS demo_project_ref_matches'):   # H-16.3: counts and booleans only (no UTC day)
            self.assertIn(col, template, col)
        self.assertNotIn('demo_valid_until_day_utc', template)
        self.assertIn("b.deployment_commit = ''__READBACK_COMMIT__'' AS commit_matches, b.project_ref_claim = ''%s'' AS project_ref_matches" % PROJECT, template)

    def test_bootstrap_takes_no_c10_definer(self):
        # H-16.1: no units, so no 061 private writer and no temporary c10_definer grant, pre-check or post-check
        unit = PREVIEW_BOOTSTRAP.read_text()
        self.assertFalse(any(l.lstrip().startswith('\\') for l in unit.splitlines()))
        self.assertEqual(unit.count('SELECT pg_advisory_xact_lock(63010, 2);'), 1)
        self.assertNotRegex(unit, r'(?im)^\s*(GRANT|REVOKE|SET\s+ROLE|RESET\s+ROLE)\b')
        code = re.sub(r'--[^\n]*', '', unit)   # the SQL without its comments (the header names what was dropped)
        for word in ('_publish_synthetic_unit', 'mdm.unit', 'c_unit_codes', 'PREVIEW_DEFINER_ALREADY_HELD', 'temporary c10_definer grant', 'WITH INHERIT'):
            self.assertNotIn(word, code, word)
        body = unit.split('\n-- Read-back')[0].split('SELECT pg_advisory_xact_lock')[1]
        for word in ('BEGIN;', 'COMMIT', 'ROLLBACK', 'auth.users WHERE email'):
            self.assertNotIn(word, body, word)
        self.assertNotRegex(body, r'[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]')   # no email address (the shared block has only the '@' of its domain pattern)
        readback = unit.split('\n-- Read-back')[1]
        self.assertNotIn(' AS units', readback); self.assertIn('AS definer_held', readback)

    def test_bootstrap_writes_only_trust_identity_and_kept_catalog_rows(self):
        # H-16.1: tenant, root scope, membership, root grants and the Owner principal; plan and profile KEPT pending a control ruling
        unit = PREVIEW_BOOTSTRAP.read_text()
        self.assertEqual(set(re.findall(r'INSERT INTO ([a-z]+\.[a-z_]+)', unit)),
                         {'iam.principal', 'sas.plan_version', 'sas.tenant', 'iam.scope_registry', 'iam.membership', 'iam.authority_grant', 'pro.profile_version'})
        self.assertEqual(set(re.findall(r'UPDATE ([a-z]+\.[a-z_]+)', unit)), {'sas.tenant'})
        self.assertNotRegex(unit, r'(?i)\bDELETE\s+FROM\b|\bPERFORM\s+api\.')
        header = unit.split('\nSELECT pg_advisory_xact_lock')[0]
        self.assertEqual(header.count('KEPT, NEEDS CONTROL RULING (H-16.1 question)'), 1)
        for evidence in ('migrations/001_keys.sql:65', 'migrations/050_business_hierarchy.sql:475'):
            self.assertIn(evidence, header)

    def test_bootstrap_selects_the_sole_eligible_sign_in(self):
        # H-16.3: no pick, no input; exactly one eligible sign-in or PREVIEW_OWNER_NOT_UNIQUE; the second-sign-up risk is disclosed
        unit = PREVIEW_BOOTSTRAP.read_text()
        for gone in ('c_owner_pin', 'e.pick =', 'PREVIEW_PIN_NOT_RENDERED', 'PREVIEW_OWNER_NOT_FOUND', 'PREVIEW_OWNER_AMBIGUOUS'):
            self.assertNotIn(gone, unit, gone)
        self.assertIn('     WHERE f.eligible;\n    IF n <> 1 THEN\n        RAISE EXCEPTION \'HELD: PREVIEW_OWNER_NOT_UNIQUE', unit)
        header = unit.split('\nSELECT pg_advisory_xact_lock')[0]
        self.assertIn('anyone who signs up to the preview with a non-reserved email becomes a second eligible sign-in', header)

    def test_bootstrap_q9_owner_holds_no_other_access(self):
        # H-16.1 Q9: refused before anything is written, on the first run (anything anywhere) and on the second (outside the demo tenant, or
        # an approval grant anywhere); platform and support grants always
        unit = PREVIEW_BOOTSTRAP.read_text()
        q9 = unit.index("RAISE EXCEPTION 'HELD: PREVIEW_OWNER_HOLDS_OTHER_ACCESS")
        self.assertLess(q9, unit.index('-- ---- second run: verify, then write nothing'))
        self.assertLess(q9, unit.index('INSERT INTO'))
        self.assertIn("c_approval_actions constant text[] := ARRAY['ReviewAction','TransitionRequest'];", unit)
        for needle in ("m.tenant_id IS DISTINCT FROM v_tenant AND m.state<>'ENDED' AND (m.valid_to IS NULL OR at<m.valid_to)",
                       '(g.tenant_id IS DISTINCT FROM v_tenant OR g.action_key=ANY(c_approval_actions))',
                       'JOIN sas.platform_authority_grant g ON g.principal_id=p.id', 'JOIN sas.support_grant g ON g.support_principal_id=p.id'):
            self.assertIn(needle, unit)
        self.assertNotIn("'ReviewAction','TransitionRequest'", unit.split('c_actions constant text[] := ARRAY[')[1].split('];')[0])

class PreviewRemoteApply(unittest.TestCase):
    """H-16.3: the db-apply path prints a server refusal as its SQLSTATE only (never the server's message), like readonly-query.mjs."""
    def describe(self, js_error):
        prog = ("import postgres from 'postgres'; import {describeError} from './deploy/supabase/remote-apply.mjs';"
                f" process.stdout.write(describeError({js_error}));")
        return subprocess.run(['node', '--input-type=module', '-e', prog], capture_output=True, text=True, cwd=root)

    def test_server_error_prints_sqlstate_only(self):
        r = self.describe("new postgres.PostgresError({message: 'HELD: PREVIEW_X: synthetic-secret-detail', code: '55000', severity: 'ERROR'})")
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(r.stdout, 'server error, SQLSTATE 55000')
        r = self.describe("new postgres.PostgresError({message: 'synthetic-secret-detail', code: 'bad code!', severity: 'FATAL'})")
        self.assertEqual(r.stdout, 'server error, SQLSTATE unknown')
        # a client-side error keeps its own text (deploy/release-check.py reads the certificate reason from it)
        r = self.describe("new Error('unable to verify the first certificate')")
        self.assertEqual(r.stdout, 'unable to verify the first certificate')

    def test_every_error_line_goes_through_describe(self):
        remote = REMOTE.read_text()
        self.assertNotIn('console.error(text(e))', remote)
        self.assertEqual(remote.count('console.error(describeError(e));'), 2)
        self.assertEqual(remote.count('export function describeError(e)'), 1)
        self.assertNotRegex(remote, r'console\.\w+\([^)]*e\.message')

ELIGIBILITY_OPEN, ELIGIBILITY_CLOSE = '-- >>> preview owner eligibility', '-- <<< preview owner eligibility'

class PreviewRound2(unittest.TestCase):
    """G-15.1 round 2 (non-author review of #106): S1 the bootstrap refuses a matched sign-in that is not eligible, by ONE eligibility
    definition shared verbatim with the readback; S2 the Owner pick is a prefixed digest and the readback prints rows only for eligible
    sign-ins (counts for the rest, no created day); NIT 2 a server error prints its SQLSTATE only; NIT 1 known side-effect functions are
    refused by readonly-query.mjs (code text and dollar-quoted bodies; strings and comments are not code)."""
    @staticmethod
    def blocks(text):
        out, i = [], 0
        while True:
            a = text.find(ELIGIBILITY_OPEN, i)
            if a < 0: return out
            b = text.index(ELIGIBILITY_CLOSE, a); out.append(text[a:b + len(ELIGIBILITY_CLOSE)]); i = b + 1

    def test_one_eligibility_definition(self):
        boot, rb = self.blocks(PREVIEW_BOOTSTRAP.read_text()), self.blocks(PREVIEW_READBACK.read_text())
        self.assertEqual((len(boot), len(rb)), (1, 1))   # H-16.3: the readback has one result, so one block
        self.assertTrue(all(b == boot[0] for b in rb), 'the readback and the bootstrap must share the eligibility block verbatim')
        blk = boot[0]
        for needle in ("encode(sha256(convert_to('CORE10/preview-owner/v1/'||u.id::text,'UTF8')),'hex') AS pick",
                       "x.j->>'deleted_at'", "x.j->>'banned_until'", "'(^|\\.)(test|example|invalid|localhost)$'", "'(^|\\.)example\\.(com|net|org)$'",
                       "NOT e.anonymous AND e.domain_class = 'other' AND NOT e.deleted AND NOT e.banned AS eligible",
                       # round 3 NIT-1: no '@' (or an empty domain) is 'none'; trailing dots are stripped before the reserved match
                       "nullif(regexp_replace(lower(substring(x.j->>'email' from '@([^@]*)$')), '\\.+$', ''), '') AS domain) dm",
                       "CASE WHEN dm.domain IS NULL THEN 'none'"):
            self.assertIn(needle, blk, needle)
        self.assertNotIn("WHEN nullif(x.j->>'email','') IS NULL THEN 'none'", blk)

    def test_bootstrap_requires_provider_columns(self):
        # round 3 SHOULD-2: the shared block reads provider columns through to_jsonb (a missing column reads as null, failing open), so the
        # bootstrap refuses, outside the shared block and before the selection, unless auth.users has all four columns (pg_attribute)
        boot = PREVIEW_BOOTSTRAP.read_text(); blk = self.blocks(boot)[0]
        self.assertIn("RAISE EXCEPTION 'HELD: PREVIEW_PROVIDER_COLUMNS_MISSING", boot); self.assertNotIn('RAISE EXCEPTION', blk)
        self.assertIn("FROM pg_attribute a WHERE a.attrelid = 'auth.users'::regclass AND a.attnum > 0 AND NOT a.attisdropped", boot)
        self.assertIn("ARRAY['email','deleted_at','banned_until','is_anonymous']", boot)
        self.assertLess(boot.index("'HELD: PREVIEW_NO_PROVIDER_USERS"), boot.index("'HELD: PREVIEW_PROVIDER_COLUMNS_MISSING"))
        self.assertLess(boot.index("'HELD: PREVIEW_PROVIDER_COLUMNS_MISSING"), boot.index(ELIGIBILITY_OPEN))

    def test_control_function_field_names_privilege(self):
        # round 3 NIT-3: the field reports the EXECUTE privilege on pg_control_system(), and is named and documented so
        rb, rp = PREVIEW_READBACK.read_text(), RENDER_PREVIEW.read_text()
        self.assertNotIn('pg_control_system_callable', rb)
        self.assertIn("has_function_privilege(current_user, 'pg_catalog.pg_control_system()', 'EXECUTE')", rb)
        self.assertRegex(rb, r"'EXECUTE'\)\s+AS pg_control_system_execute_privilege,")
        self.assertIn('pg_control_system_execute_privilege', rb.split('\nBEGIN READ ONLY;')[0])   # the header says what it means
        self.assertIn('pg_control_system_execute_privilege', rp)

    def test_no_digest_of_an_id_is_ever_output(self):
        # H-16.3: the shared block still computes its prefixed pick (kept verbatim), but nothing selects it any more; never the bare sha256(id)
        boot, rb = PREVIEW_BOOTSTRAP.read_text(), PREVIEW_READBACK.read_text()
        for text in (boot, rb):
            self.assertNotRegex(text, r"sha256\(convert_to\(u\.id::text")
            outside = text.replace(self.blocks(text)[0], '')
            self.assertNotIn('e.pick', outside); self.assertNotIn('owner_subject_sha256', outside)
        self.assertNotIn('owner_subject_sha256', RENDER_PREVIEW.read_text())

    def test_readback_prints_counts_and_booleans_only(self):
        # H-16.3: one summary row; no per-sign-in rows, no pick, no day of a sign-in
        rb = PREVIEW_READBACK.read_text(); body = rb.split('\nBEGIN READ ONLY;')[1]
        for gone in ('created_day', 'last_sign_in', 'owner_subject_sha256', 'email_domain_class', ' WHERE f.eligible\n', 'to_char(', 'users_listed'):
            self.assertNotIn(gone, body, gone)
        self.assertEqual(len(re.findall(r'(?m)^SELECT ', body)), 1)
        for count in ('users_eligible', 'users_anonymous', 'users_reserved_domain', 'users_no_email', 'users_deleted', 'users_banned', 'preview_tenants'):
            self.assertIn('AS ' + count, rb)
        for f in ('has_active_principal', 'principal_not_active', 'other_memberships', 'demo_memberships', 'other_grants', 'approval_grants'):
            self.assertRegex(body, r'CASE WHEN c\.users_eligible = 1 THEN c\.e_' + f + r' END\s+AS sole_eligible_' + f)
        self.assertIn('anyone who signs up with a non-reserved email', rb.split('\nBEGIN READ ONLY;')[0])

    def check(self, text):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d)/'unit.sql'; f.write_text(text)
            return subprocess.run(['node', str(READONLY), '--check', str(f)], capture_output=True, text=True, cwd=root)

    def test_side_effect_functions_refused(self):
        names = ['pg_terminate_backend(1)', 'PG_CANCEL_BACKEND(1)', 'pg_advisory_lock(1)', 'pg_advisory_lock_shared(1)', 'pg_try_advisory_lock(1)',
                 'pg_advisory_xact_lock(1)', 'pg_advisory_unlock_all()', 'pg_try_advisory_xact_lock_shared(1)', "dblink('x','y')", "dblink_exec('x')",
                 'lo_import(1)', 'lo_unlink(1)', "set_config('a','b',true)", "pg_notify('c','p')", "nextval('s')", "SetVal('s', 1)", 'pg_catalog.setval ( 1 )']
        for n in names:
            for wrap in ('BEGIN READ ONLY;\nSELECT %s;\nROLLBACK;\n', 'BEGIN READ ONLY;\nDO $b$ BEGIN PERFORM %s; END $b$;\nROLLBACK;\n',
                         'BEGIN READ ONLY;\nSELECT 1 WHERE EXISTS (SELECT %s);\nROLLBACK;\n'):
                r = self.check(wrap % n)
                self.assertEqual(r.returncode, 1, (n, wrap)); self.assertIn('readonly-query: REFUSED - the unit calls a side-effect function', r.stderr, n)
        # round 3 NIT-2: more functions with effects a READ ONLY transaction does not stop
        for n in ['pg_sleep(1)', "pg_sleep_for('1 s')", 'pg_sleep_until(now())', 'pg_reload_conf()', 'pg_stat_reset()', "pg_stat_reset_shared('io')",
                  'pg_stat_reset_single_table_counters(1)', "pg_logical_emit_message(true,'a','b')", "pg_create_logical_replication_slot('s','p')",
                  "pg_create_physical_replication_slot('s')", 'pg_switch_wal()', '"pg_sleep"(1)', 'pg_catalog."pg_switch_wal"()']:
            for wrap in ('BEGIN READ ONLY;\nSELECT %s;\nROLLBACK;\n', 'BEGIN READ ONLY;\nDO $b$ BEGIN PERFORM %s; END $b$;\nROLLBACK;\n'):
                r = self.check(wrap % n)
                self.assertEqual(r.returncode, 1, (n, wrap)); self.assertIn('readonly-query: REFUSED - the unit calls a side-effect function', r.stderr, n)
        # round 3 SHOULD-1: a Unicode-escaped identifier U&"..." can spell any name (U&"pg\005fadvisory\005flock" is pg_advisory_lock), so it
        # is refused in code text and in dollar-quoted bodies, in any letter case
        for n in ['U&"pg\\005fadvisory\\005flock"(424242)', 'u&"pg\\005fadvisory\\005flock"(424242)', 'pg_catalog.U&"pg!005fsleep" UESCAPE \'!\'(1)',
                  'U&"d\\0061ta" FROM (SELECT 1 AS data) q', 'U&"x"']:
            for wrap in ('BEGIN READ ONLY;\nSELECT %s;\nROLLBACK;\n', 'BEGIN READ ONLY;\nDO $b$ BEGIN PERFORM %s; END $b$;\nROLLBACK;\n',
                         'BEGIN READ ONLY;\nDO $$ BEGIN EXECUTE $q$SELECT %s$q$; END $$;\nROLLBACK;\n'):
                r = self.check(wrap % n)
                self.assertEqual(r.returncode, 1, (n, wrap)); self.assertIn('readonly-query: REFUSED - the unit uses a Unicode-escaped identifier (U&"...")', r.stderr, n)
        # the same words inside strings, comments or quoted identifiers are not calls; U&" in a string or a comment, a U&'' string constant
        # and an identifier ending in u& are not Unicode-escaped identifiers
        ok = ("BEGIN READ ONLY;\n-- set_config( nextval( U&\"pg\\005fsleep\"\nSELECT 'pg_notify(x)' AS t, \"setvalue\" AS c /* dblink( pg_sleep( */, 'U&\"x\"' AS s,"
              " U&'d\\0061ta' AS u, \"pg_sleeper\" FROM (SELECT 1 AS \"setvalue\", 2 AS \"pg_sleeper\") q;\nROLLBACK;\n")
        r = self.check(ok); self.assertEqual(r.returncode, 0, r.stderr)

    def test_server_error_prints_sqlstate_only(self):
        src = READONLY.read_text()
        self.assertNotIn('e.message', src)
        self.assertIn('REFUSED BY THE SERVER - SQLSTATE ', src)

PREVIEW_ARM = root/'deploy/supabase/preview/arm-demo.sql'
ARM_PIN = '__DEPLOYMENT_COMMIT__'
# H-13.5 batch 105-108 (105/106 the B03 C21 opening pair, 107 the hosted demo marker of PR #105 head c399fd2, 108 the setup-action
# registry of PR #110 head 9855653): rendered by render_increment.py from this tree.
BATCH_105_108 = ('105-108', 'cfafd4fad82446e48b20547bf424fad540faa550b48cfc30b751b9e3e891c606', 132540)
# control H-16.14 (card #124): migrations numbered above the pinned 105-108 batch must be listed as pending in governance/B04.json
PINNED_TOP = int(BATCH_105_108[0].split('-')[1])   # 108, the top of the pinned hosted batch

def migration_names():
    # every *.sql file, as render_increment.py and release-check.py take them (numbered by name[:3]), not only well-formed names
    return sorted(f.name for f in (root/'migrations').glob('*.sql'))

def migration_numbers():
    return [n[:3] for n in migration_names()]

def preview_pending_migrations():
    import json
    return json.loads((root/'governance'/'B04.json').read_text())['demo_and_preview'].get('preview_pending_migrations')

def pending_migration_problems(numbers, pending):
    """Every migration number above PINNED_TOP is in pending; every pending number is above PINNED_TOP and has a file; pending is a sorted
    list of unique three-digit strings."""
    bad = []
    if not (isinstance(pending, list) and all(isinstance(n, str) and len(n) == 3 and n.isdigit() for n in pending)
            and pending == sorted(set(pending))):
        return ['preview_pending_migrations is not a sorted list of unique three-digit strings']
    for n in pending:
        if int(n) <= PINNED_TOP:
            bad.append('preview_pending_migrations lists %s, which is not above %d' % (n, PINNED_TOP))
        elif n not in numbers:
            bad.append('preview_pending_migrations lists %s but migrations/ has no such file' % n)
    if len(numbers) != len(set(numbers)):
        bad.append('duplicate migration number: %s' % sorted({n for n in numbers if numbers.count(n) > 1}))
    for n in numbers:
        if n.isdigit() and int(n) > PINNED_TOP and n not in pending:
            bad.append('migration %s is above %d but not in preview_pending_migrations' % (n, PINNED_TOP))
    return bad

PREVIEW_TEMPLATES = {'preview-readback': PREVIEW_READBACK, 'preview-arm': PREVIEW_ARM, 'preview-bootstrap': PREVIEW_BOOTSTRAP}

class PreviewWorkflow(unittest.TestCase):
    """H-13.5 (Lead G-15.1, coordinator part B): the db-apply workflow's batch 105-108 and its three preview units. The render step's own
    script and the apply step's own script are run here against stand-ins (npm, gh and node replaced by stubs on PATH; no network, no
    database, no credentials) so the tests judge exactly what the workflow runs."""
    def setUp(self):
        self.text = DB_WORKFLOW.read_text()
        wf = DbApplyWorkflow('test_inputs'); wf.setUp(); self.steps = wf.steps('apply')

    @staticmethod
    def script(step):
        body = step.split('        run: |\n', 1)[1]
        return ''.join(l[10:] + '\n' for l in body.splitlines())

    def stubs(self, d, **extra):
        bin_ = Path(d)/'bin'; bin_.mkdir()
        progs = {'npm': 'exit 0', 'gh': 'printf "%s\\n" "$COMMIT"', 'node': 'printf "node %s\\n" "$*" >> "$STUB_LOG"', **extra}
        for name, body in progs.items():
            f = bin_/name; f.write_text('#!/bin/bash\n' + body + '\n'); f.chmod(0o755)
        return str(bin_) + ':' + __import__('os').environ['PATH']

    def run_render(self, batch, sha='c0ffee03' * 5, tamper=None, extra_env=None):
        import shutil
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(root/'deploy', Path(d)/'deploy'); shutil.copytree(root/'migrations', Path(d)/'migrations')
            if tamper: (Path(d)/tamper).write_text((Path(d)/tamper).read_text() + '\n-- tampered\n')
            env = {'PATH': self.stubs(d), 'BATCH': batch, 'GITHUB_SHA': sha, 'HOME': d, **(extra_env or {})}
            r = subprocess.run(['bash', '-c', self.script(self.steps[3])], capture_output=True, text=True, cwd=d, env=env)
            unit = (Path(d)/'unit.sql').read_bytes() if (Path(d)/'unit.sql').exists() else None
        return r, unit

    def test_workflow_template_pins_match_the_files(self):
        step = self.steps[3]
        pins = re.findall(r'^            (preview-[a-z]+)\) template=(deploy/supabase/preview/[a-z-]+\.sql); tmpl_want=([0-9a-f]{64}); tmpl_size=(\d+) ;;$', step, re.M)
        self.assertEqual([p[0] for p in pins], ['preview-readback', 'preview-arm', 'preview-bootstrap'])
        for batch, file, want, size in pins:
            data = (root/file).read_bytes()
            self.assertEqual(root/file, PREVIEW_TEMPLATES[batch], batch)
            self.assertEqual((sha256(data).hexdigest(), len(data)), (want, int(size)), batch)
        # the pins are checked before rendering, and a changed template is refused before anything is rendered
        self.assertLess(step.index('test "$(sha256sum "$template" | cut -d\' \' -f1)" = "$tmpl_want"'), step.index('render_preview.py readback'))
        for batch, file in (('preview-readback', 'deploy/supabase/preview/readback-preview.sql'), ('preview-arm', 'deploy/supabase/preview/arm-demo.sql'),
                            ('preview-bootstrap', 'deploy/supabase/preview/bootstrap-owner.sql')):
            r, unit = self.run_render(batch, tamper=file)
            self.assertNotEqual(r.returncode, 0, batch); self.assertIsNone(unit, batch)

    def test_batch_105_108_pinned(self):
        arg, digest, size = BATCH_105_108
        self.assertIn(f'            105-108) range={arg}; want={digest}; size={size} ;;\n', self.steps[3])
        self.assertNotIn('105-107', self.text)
        self.assertEqual(sorted(f.name[:3] for f in (root/'migrations').glob('10[5-8]_*.sql')), ['105', '106', '107', '108'])
        data = render(arg)
        self.assertEqual((sha256(data).hexdigest(), len(data)), (digest, size))

    def test_migrations_above_108_are_listed_pending(self):
        # control H-16.14 (card #124): the tripwire that every migration after 104 is in a pinned hosted batch stays as strict as the old
        # glob(10[5-9]) line. 105-108 are the pinned batch above; every migration file numbered above 108 must be listed in
        # governance/B04.json demo_and_preview.preview_pending_migrations (not yet in a pinned hosted batch; the hosted batch for them is
        # needs-owner NO-3, C-34), and every listed number must have its file. The Integrator removes numbers only in the PR that adds
        # their pinned batch; each migration PR adds its own number.
        pending = preview_pending_migrations()
        self.assertEqual(pending_migration_problems(migration_numbers(), pending), [])

    def test_pending_migration_tripwire_refuses(self):
        # H-16.14 fail-first cases for the check above, on stand-in lists (no file is touched)
        on_main = ['103', '104', '105', '106', '107', '108']
        self.assertEqual(pending_migration_problems(on_main, []), [])
        self.assertEqual(pending_migration_problems(on_main + ['109'], ['109']), [])
        self.assertEqual(pending_migration_problems(on_main + ['109', '110'], ['109', '110']), [])
        self.assertEqual(pending_migration_problems(on_main + ['109'], []), ['migration 109 is above 108 but not in preview_pending_migrations'])
        self.assertEqual(pending_migration_problems(on_main + ['109', '110'], ['109']),
                         ['migration 110 is above 108 but not in preview_pending_migrations'])
        self.assertEqual(pending_migration_problems(on_main, ['109']), ['preview_pending_migrations lists 109 but migrations/ has no such file'])
        self.assertEqual(pending_migration_problems(on_main + ['109', '109'], ['109']), ["duplicate migration number: ['109']"])
        for bad in (['108'], ['107'], ['105']):   # a pinned or older number may not be listed as pending
            self.assertIn('preview_pending_migrations lists %s, which is not above 108' % bad[0], pending_migration_problems(on_main, bad))
        self.assertIn('preview_pending_migrations is not a sorted list of unique three-digit strings',
                      pending_migration_problems(on_main + ['109', '110'], ['110', '109']))
        self.assertIn('preview_pending_migrations is not a sorted list of unique three-digit strings',
                      pending_migration_problems(on_main + ['109'], ['109', '109']))
        self.assertIn('preview_pending_migrations is not a sorted list of unique three-digit strings', pending_migration_problems(on_main + ['109'], [109]))
        self.assertIn('preview_pending_migrations is not a sorted list of unique three-digit strings', pending_migration_problems(on_main, None))
        # the real files: every *.sql name in migrations/ starts NNN_, and the numbers run 001, 002, ... with no gap or duplicate
        # (tools/migrate.py refuses a non-contiguous chain too)
        names = migration_names()
        self.assertEqual([n for n in names if not re.match(r'^\d{3}_', n)], [])
        nums = migration_numbers()
        self.assertEqual(nums, ['%03d' % i for i in range(1, len(nums) + 1)])
        self.assertTrue({'105', '106', '107', '108'} <= set(nums))

    def test_preview_units_rendered_as_pinned(self):
        sha = 'c0ffee04' * 5
        r, unit = self.run_render('preview-readback', sha=sha)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(unit, PREVIEW_READBACK.read_text().replace('__READBACK_COMMIT__', sha).encode())
        r, unit = self.run_render('preview-arm', sha=sha)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(unit, PREVIEW_ARM.read_text().replace(ARM_PIN, sha).encode())
        r, unit = self.run_render('preview-bootstrap')   # H-16.3: a verified copy, no input
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(unit, PREVIEW_BOOTSTRAP.read_bytes())
        r, unit = self.run_render('nothing-else')
        self.assertNotEqual(r.returncode, 0); self.assertIsNone(unit)

    def test_bootstrap_takes_no_workflow_input(self):
        # H-16.3 / N-086: the owner_subject_sha256 input, its validation and its env are gone; preview-bootstrap renders with no input, and a
        # stray OWNER_SUBJECT_SHA256 in the environment changes nothing
        for word in ('owner_subject_sha256', 'OWNER_SUBJECT_SHA256', 'Owner pick', 'Owner picks'):
            self.assertNotIn(word, self.text, word)
        step = self.steps[3]
        self.assertIn('              preview-bootstrap) python3 deploy/supabase/preview/render_preview.py bootstrap unit.sql ;;\n', step)
        digest = sha256(b'synthetic-owner').hexdigest()
        r, unit = self.run_render('preview-bootstrap', extra_env={'OWNER_SUBJECT_SHA256': digest})
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(unit, PREVIEW_BOOTSTRAP.read_bytes()); self.assertNotIn(digest, r.stdout + r.stderr)
        # N-086: the header says what the public log gets from preview-readback: counts and booleans only
        header = self.text.split('\nname: ')[0]
        self.assertIn('COUNTS AND BOOLEANS ONLY (control H-16.3: no per-sign-in row, no pick or digest of anybody, no day, no id or', header)

    def test_preview_readback_runs_only_readonly_query(self):
        options = re.search(r"options: \[(.*)\]", self.text).group(1).replace("'", '').split(', ')
        apply = self.script(self.steps[4])
        # the header comments (H-13.5, H-21.7), the one preview command, the generic batch's two ledger read-backs and its render-step --check
        self.assertEqual(self.text.count('readonly-query.mjs'), 6)
        self.assertEqual(self.text.count('readonly-query.mjs --remote unit.sql'), 1)
        for batch in [o for o in options if o != 'next']:   # 'next': GenericBatch.test_apply_step_next
            with tempfile.TemporaryDirectory() as d:
                log = Path(d)/'log'
                env = {'PATH': self.stubs(d), 'BATCH': batch, 'COMMIT': 'c0ffee05' * 5, 'STUB_LOG': str(log), 'GITHUB_REPOSITORY': 'x/y', 'GH_TOKEN': 't',
                       'PGHOST': POOLER_HOST, 'PGUSER': 'postgres.' + PROJECT}
                r = subprocess.run(['bash', '-c', apply], capture_output=True, text=True, cwd=d, env=env)
                ran = log.read_text().splitlines()
            self.assertEqual(r.returncode, 0, (batch, r.stderr))
            want = 'deploy/supabase/readonly-query.mjs --remote unit.sql' if batch == 'preview-readback' else 'deploy/supabase/apply-simple.mjs --remote unit.sql'
            self.assertEqual(ran, ['node ' + want], batch)
        # and what preview-readback renders is the read-only readback, which readonly-query.mjs accepts (and refuses anything else)
        r = subprocess.run(['node', str(READONLY), '--check', str(PREVIEW_READBACK)], capture_output=True, text=True, cwd=root)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_arm_h16_2_refusals(self):
        # H-16.2: refused, before 107's arm is called, while 107 reads a NULL system identifier or while an unexpired binding exists; the
        # post-check requires the newest binding to carry a system identifier
        unit = PREVIEW_ARM.read_text(); call = unit.index('PERFORM foundation.arm_demo_environment(')
        for key, cond in (('PREVIEW_ARM_NO_SYSTEM_IDENTIFIER', 'IF foundation.demo_system_identifier() IS NULL THEN'),
                          ('PREVIEW_ARM_UNEXPIRED_BINDING', 'IF EXISTS (SELECT FROM foundation.demo_environment_binding b WHERE b.valid_until > clock_timestamp()) THEN')):
            self.assertLess(unit.index(cond), call, key); self.assertLess(unit.index("RAISE EXCEPTION 'HELD: " + key), call, key)
            self.assertLess(unit.index('PREVIEW_ARM_NEEDS_107: migration'), unit.index(cond), key)
        self.assertIn('IF v_commit IS DISTINCT FROM c_commit OR v_ref IS DISTINCT FROM c_ref OR v_sysid IS NULL THEN', unit)
        header = unit.split('\nSELECT pg_advisory_xact_lock')[0]
        self.assertNotIn('appends the NEXT epoch', header); self.assertIn('a repeat neither extends it nor appends an epoch', header)

    def test_arm_template(self):
        unit = PREVIEW_ARM.read_text()
        self.assertEqual(unit.count(ARM_PIN), 1)
        self.assertEqual(unit.count('SELECT pg_advisory_xact_lock(63010, 1);'), 1)
        self.assertLess(unit.index('SELECT pg_advisory_xact_lock(63010, 1);'), unit.index('PERFORM foundation.arm_demo_environment('))
        code = '\n'.join(l for l in unit.splitlines() if not l.lstrip().startswith('--'))
        self.assertEqual(code.count('foundation.arm_demo_environment('), 2)   # the 107-present check and the one call
        self.assertIn("c_ref     constant text := '%s';" % PROJECT, unit)   # the workflow's PGUSER suffix
        self.assertIn("v_until := clock_timestamp() + interval '90 days' - interval '5 minutes';", unit)
        self.assertLess(unit.index('PREVIEW_ARM_NEEDS_107'), unit.index('PERFORM foundation.arm_demo_environment('))
        self.assertFalse(any(l.lstrip().startswith('\\') for l in unit.splitlines()))
        self.assertNotIn('api.', code)   # the migration owner has no USAGE on schema api
        for word in ('BEGIN;', 'COMMIT', 'ROLLBACK', 'END;', 'GRANT', 'REVOKE', 'UPDATE', 'DELETE', 'INSERT', 'TRUNCATE', 'SET ROLE'):
            self.assertNotRegex(code, r'(?i)\b' + re.escape(word).replace('\\ ', '\\s+') + (r'\b' if word[-1].isalpha() else ''), word)
        import importlib.util
        spec = importlib.util.spec_from_file_location('render_preview', RENDER_PREVIEW); mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
        sha = 'c0ffee06' * 5
        self.assertEqual(mod.render_arm(unit, sha), unit.replace(ARM_PIN, sha))
        for bad in (sha.upper(), sha[:-1], sha + '0', 'g' * 40, '', "'; DROP TABLE x; --" + 'a' * 21):
            with self.assertRaises(SystemExit): mod.render_arm(unit, bad)
        for t in ('no placeholder', ARM_PIN + ARM_PIN):
            with self.assertRaises(SystemExit): mod.render_arm(t, sha)
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run([sys.executable, str(RENDER_PREVIEW), 'arm', sha, str(Path(d)/'a.sql')], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr); data = (Path(d)/'a.sql').read_bytes()
            self.assertEqual(r.stdout.split(), [sha256(data).hexdigest(), str(len(data))])
            r = subprocess.run([sys.executable, str(RENDER_PREVIEW), 'arm', 'nothex', str(Path(d)/'b.sql')], capture_output=True, text=True)
            self.assertEqual(r.returncode, 1); self.assertFalse((Path(d)/'b.sql').exists())

LEDGER_READBACK = root/'deploy/supabase/ledger-readback.sql'

def ledger_jsonl(upto, skip=(), edit=(), row_over=None):
    """The hosted ledger 001..upto as readonly-query.mjs prints ledger-readback.sql: one JSON line {"result": 1, "row": {...}} per row: the SELECT
    is statement 1 of the unit (statement 0 is BEGIN READ ONLY, which returns no rows), as a run against local PostgreSQL 16 printed."""
    import json
    rows = []
    for f in MIGRATIONS[:upto]:
        i = int(f.name[:3])
        if i in skip: continue
        row = {'sequence': i, 'name': f.name, 'sha256': sha256(f.read_bytes()).hexdigest() if i not in edit else sha256(b'edited').hexdigest()}
        rows.append(json.dumps({'result': 1, 'row': {**row, **(row_over or {}).get(i, {})}}))
    return ''.join(l + '\n' for l in rows)

class GenericBatch(unittest.TestCase):
    """H-21.7 (Owner yes, E-118; card U5): db-apply's generic batch 'next' applies the next contiguous unapplied migrations N+1..M (M the reviewed
    commit's last file) onto the hosted ledger read back first, in one transaction, DEV only. Fail-first: render_increment.py had no 'next' or
    'verify' mode and the workflow had no 'next' batch, so every test here failed on the base."""
    LAST = len(MIGRATIONS)

    def test_readback_rows_must_be_the_select_statement(self):
        # Review of #194 (SHOULD, confirmed on local PostgreSQL 16): readonly-query.mjs numbers results by statement, so the ledger rows
        # are result 1 (BEGIN READ ONLY is result 0). A row from any other statement index is refused.
        import json, tempfile
        good = ledger_jsonl(3).splitlines()
        for bad in (json.dumps({**json.loads(good[0]), 'result': 0}), json.dumps({**json.loads(good[0]), 'result': 2})):
            with tempfile.TemporaryDirectory() as d:
                (Path(d)/'l.jsonl').write_text('\n'.join([bad] + good[1:]) + '\n')
                r = subprocess.run([sys.executable, str(RENDER), 'verify', str(Path(d)/'l.jsonl'), '3'], capture_output=True, text=True)
                self.assertNotEqual(r.returncode, 0); self.assertIn('row malformed', r.stderr)

    def run_mode(self, mode, ledger, arg=None, tree=None):
        with tempfile.TemporaryDirectory() as d:
            (Path(d)/'ledger.jsonl').write_text(ledger)
            out = Path(d)/'unit.sql'
            render = RENDER if tree is None else Path(tree)/'deploy/supabase/render_increment.py'
            r = subprocess.run([sys.executable, str(render), mode, str(Path(d)/'ledger.jsonl'), str(out) if arg is None else arg],
                               capture_output=True, text=True)
            r.unit = out.read_bytes() if out.exists() else None
        return r

    def assertRefused(self, r, why):
        self.assertNotEqual(r.returncode, 0, r.stdout); self.assertIsNone(r.unit); self.assertIn(why, r.stderr)
        self.assertEqual(r.stdout, '')

    def test_happy_path_renders_the_next_contiguous_set(self):
        for applied in (104, 108 - 1, 57, 36):
            if applied >= self.LAST: continue
            r = self.run_mode('next', ledger_jsonl(applied))
            self.assertEqual(r.returncode, 0, r.stderr)
            want = render(f'{applied+1}-{self.LAST}')   # byte-identical to the explicit range, which the pinned-batch tests check
            self.assertEqual(r.unit, want, applied)
            self.assertEqual(r.stdout.split(), [sha256(want).hexdigest(), str(len(want)), f'{applied+1}-{self.LAST}'])
            # the rollback point: the hosted ledger before the apply, with a digest of its listing
            self.assertRegex(r.stderr, rf'^rollback point: hosted ledger 001-{applied:03d}, listing sha256 [0-9a-f]{{64}}\n$')
            unit = r.unit.decode()   # the unit re-asserts the exact ledger 001..N with every checksum inside its one transaction
            self.assertIn(f"THEN RAISE EXCEPTION 'expected exactly {applied} migrations'", unit)
            for f in MIGRATIONS[:applied]:
                self.assertEqual(unit.count(f"name='{f.name}' AND sha256='{sha256(f.read_bytes()).hexdigest()}'"), 1)
        # on the ledger that ends at 104, 'next' is exactly the pinned 105-108 batch (this tree ends at 108)
        if self.LAST == 108:
            self.assertEqual(sha256(self.run_mode('next', ledger_jsonl(104)).unit).hexdigest(), BATCH_105_108[1])

    def test_gap_refused(self):
        for skip in ((50,), (1,), (103,)):   # 104 present, an earlier one missing
            self.assertRefused(self.run_mode('next', ledger_jsonl(104, skip=skip)), 'gap in the hosted ledger')
        dup = ledger_jsonl(104) + ledger_jsonl(104).splitlines(True)[-1]   # a repeated row is not 1..N either
        self.assertRefused(self.run_mode('next', dup), 'gap in the hosted ledger')
        out_of_order = ''.join(reversed(ledger_jsonl(104).splitlines(True)))
        self.assertRefused(self.run_mode('next', out_of_order), 'gap in the hosted ledger')

    def test_gap_in_the_reviewed_tree_refused(self):
        import shutil
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(root/'deploy', Path(d)/'deploy'); shutil.copytree(root/'migrations', Path(d)/'migrations')
            last = MIGRATIONS[-1]; (Path(d)/'migrations'/last.name).rename(Path(d)/'migrations'/f'{int(last.name[:3])+1:03d}{last.name[3:]}')
            self.assertRefused(self.run_mode('next', ledger_jsonl(self.LAST - 4), tree=d), 'not contiguous')

    def test_edited_applied_migration_refused(self):
        for edited in (1, 60, 104):
            self.assertRefused(self.run_mode('next', ledger_jsonl(104, edit=(edited,))), f'applied migration {edited:03d} edited')
        renamed = ledger_jsonl(104, row_over={77: {'name': '077_renamed.sql'}})
        self.assertRefused(self.run_mode('next', renamed), 'applied migration 077 edited')
        # the reviewed file changed after it was applied (the ledger keeps the applied digest)
        import shutil
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(root/'deploy', Path(d)/'deploy'); shutil.copytree(root/'migrations', Path(d)/'migrations')
            f = Path(d)/'migrations'/MIGRATIONS[99].name; f.write_text(f.read_text() + '\n-- edited after it was applied\n')
            self.assertRefused(self.run_mode('next', ledger_jsonl(104), tree=d), 'applied migration 100 edited')

    def test_ahead_empty_and_malformed_refused(self):
        import json
        self.assertRefused(self.run_mode('next', ledger_jsonl(self.LAST)), 'nothing to apply')
        extra = ledger_jsonl(self.LAST) + json.dumps({'result': 1, 'row': {'sequence': self.LAST + 1, 'name': 'x.sql', 'sha256': '0' * 64}}) + '\n'
        self.assertRefused(self.run_mode('next', extra), 'ahead of the reviewed commit')
        self.assertRefused(self.run_mode('next', ''), 'expected 37 <= N <= M')
        self.assertRefused(self.run_mode('next', ledger_jsonl(20)), 'expected 37 <= N <= M')   # below the released bundle: not this path
        good = ledger_jsonl(104).splitlines()
        for bad in ('not json', '[]', json.dumps({'result': 0, 'row': json.loads(good[0])['row']}), json.dumps({'result': True, 'row': json.loads(good[0])['row']}),
                    json.dumps({'result': 1, 'row': {**json.loads(good[0])['row'], 'sequence': '1'}}),
                    json.dumps({'result': 1, 'row': {**json.loads(good[0])['row'], 'sequence': True}}),
                    json.dumps({'result': 1, 'row': {**json.loads(good[0])['row'], 'sha256': 'A' * 64}}),
                    json.dumps({'result': 1, 'row': {**json.loads(good[0])['row'], 'applied_at': 'x'}}),
                    json.dumps({'result': 1, 'row': json.loads(good[0])['row'], 'more': 1})):
            r = self.run_mode('next', '\n'.join([bad] + good[1:]) + '\n')
            self.assertNotEqual(r.returncode, 0, bad); self.assertIsNone(r.unit, bad)

    def test_digest_mismatch_on_read_back_refused(self):
        r = self.run_mode('verify', ledger_jsonl(self.LAST), str(self.LAST))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertRegex(r.stdout, rf'^ledger read back: 001-{self.LAST:03d}, every digest equal to the reviewed file; listing sha256 [0-9a-f]{{64}}\n$')
        for ledger, why in ((ledger_jsonl(self.LAST, edit=(self.LAST,)), f'applied migration {self.LAST:03d} edited'),
                            (ledger_jsonl(self.LAST, edit=(1,)), 'applied migration 001 edited'),
                            (ledger_jsonl(self.LAST - 1), f'ledger read back at {self.LAST-1:03d}, expected {self.LAST:03d}'),
                            (ledger_jsonl(self.LAST, skip=(self.LAST - 1,)), 'gap in the hosted ledger')):
            r = self.run_mode('verify', ledger, str(self.LAST))
            self.assertNotEqual(r.returncode, 0); self.assertIn(why, r.stderr); self.assertEqual(r.stdout, '')
        for bad in ('0', '-1', 'x', ''):
            self.assertNotEqual(self.run_mode('verify', ledger_jsonl(self.LAST), bad).returncode, 0, bad)

    def test_pinned_batches_unchanged(self):
        # the range mode is unchanged: every pinned batch still renders its pinned unit, and the workflow still lists and pins each
        for arg, digest, size in [*BATCHES.values(), BATCH_105_108]:
            data = render(arg)
            self.assertEqual((sha256(data).hexdigest(), len(data)), (digest, size), arg)

    # ---- the workflow's own steps, run against stand-ins (npm, gh and node stubbed; render_increment.py runs for real)
    def setUp(self):
        self.pw = PreviewWorkflow('test_arm_template'); self.pw.setUp()

    def test_render_step_pins_the_read_back_unit(self):
        step = self.pw.steps[3]
        data = LEDGER_READBACK.read_bytes()
        self.assertIn(f'            next) ledger_want={sha256(data).hexdigest()}; ledger_size={len(data)} ;;\n', step)
        r = subprocess.run(['node', str(READONLY), '--check', str(LEDGER_READBACK)], capture_output=True, text=True, cwd=root)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('SELECT sequence, name, sha256 FROM foundation.migration ORDER BY sequence;', LEDGER_READBACK.read_text())
        with tempfile.TemporaryDirectory() as d:
            r, unit = self.pw.run_render('next', extra_env={'STUB_LOG': str(Path(d)/'log')})
            self.assertEqual(r.returncode, 0, r.stderr); self.assertIsNone(unit)   # nothing is rendered without the hosted ledger
            self.assertEqual((Path(d)/'log').read_text(), 'node deploy/supabase/readonly-query.mjs --check deploy/supabase/ledger-readback.sql\n')
            r, unit = self.pw.run_render('next', tamper='deploy/supabase/ledger-readback.sql', extra_env={'STUB_LOG': str(Path(d)/'log2')})
            self.assertNotEqual(r.returncode, 0); self.assertFalse((Path(d)/'log2').exists())

    def run_apply(self, batch, before='', after='', **env_over):
        import shutil
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(root/'deploy', Path(d)/'deploy'); shutil.copytree(root/'migrations', Path(d)/'migrations')
            (Path(d)/'before.jsonl').write_text(before); (Path(d)/'after.jsonl').write_text(after)
            # the node stand-in logs each call; a ledger read-back prints the before ledger the first time and the after ledger the second
            node = ('printf "node %s\\n" "$*" >> "$STUB_LOG"\n'
                    'if [[ "$*" == *ledger-readback.sql ]]; then if test -e "$STUB_LOG.read"; then cat after.jsonl; else touch "$STUB_LOG.read"; cat before.jsonl; fi; fi')
            log = Path(d)/'log'
            env = {'PATH': self.pw.stubs(d, node=node), 'BATCH': batch, 'COMMIT': 'c0ffee07' * 5, 'STUB_LOG': str(log), 'GITHUB_REPOSITORY': 'x/y',
                   'GH_TOKEN': 't', 'PGHOST': POOLER_HOST, 'PGUSER': 'postgres.' + PROJECT, 'PGPASSWORD': 'stand-in', **env_over}
            r = subprocess.run(['bash', '-c', self.pw.script(self.pw.steps[4])], capture_output=True, text=True, cwd=d, env=env)
            r.ran = log.read_text().splitlines() if log.exists() else []
            r.unit = (Path(d)/'unit.sql').read_bytes() if (Path(d)/'unit.sql').exists() else None
        return r

    READ = 'node deploy/supabase/readonly-query.mjs --remote deploy/supabase/ledger-readback.sql'
    APPLY = 'node deploy/supabase/apply-simple.mjs --remote unit.sql'

    def test_apply_step_next(self):
        r = self.run_apply('next', ledger_jsonl(104), ledger_jsonl(self.LAST))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.ran, [self.READ, self.APPLY, self.READ])
        self.assertEqual(r.unit, render(f'105-{self.LAST}'))
        self.assertIn(f'Batch next = 105-{self.LAST} rendered from {"c0ffee07" * 5}: sha256 {sha256(r.unit).hexdigest()}, {len(r.unit)} bytes', r.stdout)
        self.assertIn('rollback point: hosted ledger 001-104, listing sha256 ', r.stderr)
        self.assertIn(f'ledger read back: 001-{self.LAST:03d}, every digest equal to the reviewed file', r.stdout)

    def test_apply_step_next_refusals(self):
        # refused before the apply: nothing is sent (the only call is the read-only read-back)
        for before in (ledger_jsonl(104, skip=(60,)), ledger_jsonl(104, edit=(60,)), ledger_jsonl(self.LAST), ''):
            r = self.run_apply('next', before, ledger_jsonl(self.LAST))
            self.assertNotEqual(r.returncode, 0); self.assertEqual(r.ran, [self.READ]); self.assertIsNone(r.unit)
        # a digest mismatch (or a short ledger) on the read-back after the commit fails the run
        for after in (ledger_jsonl(self.LAST, edit=(self.LAST,)), ledger_jsonl(104), ''):
            r = self.run_apply('next', ledger_jsonl(104), after)
            self.assertNotEqual(r.returncode, 0); self.assertEqual(r.ran, [self.READ, self.APPLY, self.READ])
            self.assertNotIn('ledger read back: ', r.stdout)

    def test_non_dev_target_refused(self):
        # the apply step refuses any host or user other than the DEV project's before it reads or sends anything, for every batch
        options = re.search(r"options: \[(.*)\]", self.pw.text).group(1).replace("'", '').split(', ')
        self.assertIn('next', options)
        for batch in options:
            for over in ({'PGUSER': 'postgres.abcdefghijklmnopqrst'}, {'PGHOST': 'aws-0-us-east-1.pooler.supabase.com'}, {'PGUSER': 'postgres'},
                         {'PGHOST': ''}):
                r = self.run_apply(batch, ledger_jsonl(104), ledger_jsonl(self.LAST), **over)
                self.assertNotEqual(r.returncode, 0, (batch, over)); self.assertEqual(r.ran, [], (batch, over))

    def test_other_ref_refused(self):
        # the protected path: the shared gate (pinned verbatim, DbApplyWorkflow.test_gate_first_and_exact) refuses any other ref
        g = ReleaseGateBehaviour('test_dispatch_positive')
        data = g.world(dispatch=True)
        import json
        for ref, ok in (('refs/heads/ccr-8b686ba2-vitt45', True), ('refs/heads/task/u5-generic-db-batch', False), ('refs/tags/x', False)):
            with tempfile.TemporaryDirectory() as d:
                Path(d, 'gh').write_text(FAKE_GH); Path(d, 'gh').chmod(0o755); Path(d, 'data.json').write_text(json.dumps(data))
                env = {'PATH': d + ':/usr/bin:/bin', 'FAKE_GH_DATA': str(Path(d, 'data.json')), 'COMMIT': g.C, 'GITHUB_SHA': g.C,
                       'GITHUB_REPOSITORY': g.REPO, 'GITHUB_REPOSITORY_ID': str(g.RID), 'GITHUB_REF': ref, 'RUNNER_ENVIRONMENT': 'github-hosted', 'GH_TOKEN': 'unused'}
                r = subprocess.run(['bash', '-c', g.gate(DB_WORKFLOW)], env=env, capture_output=True, text=True)
            self.assertEqual(r.returncode == 0, ok, ref)

class ReleaseRehearsal(unittest.TestCase):
    """Q03: what deploy/release-check.py (run by b01.yml) rehearses, and the Worker request matrix (PDP-2)."""
    def test_batches_and_drills(self):
        src = (root/'deploy/release-check.py').read_text()
        self.assertIn('batches = [(39, 48), (49, 57), (58, 78), (79, 83), (84, 102), (103, 103), (104, 104)]', src)
        for drill in ("'batch2_on_038_refused'", "'unchanged_after_refusal'", "'batch1_on_048_refused'", "'batch3_on_048_refused'",
                      "'batch3_on_078_refused'", "'batch4_on_057_refused'", "'batch4_on_083_refused'",
                      "'batch5_on_078_refused'", "'batch5_on_102_refused'", "'batch6_on_083_refused'", "'batch6_on_103_refused'",
                      "'batch7_on_102_refused'", "'batch7_on_104_refused'", "'tls_rehearsal'"):
            self.assertIn(drill, src)

    def test_worker_matrix_covers_workspace(self):
        # PDP-2: the workspace screens' static files and their console route are in the Node-vs-Worker equivalence matrix
        src = (root/'deploy/worker/local-acceptance.py').read_text()
        for req in ("('GET','/workspace.js',None,None,True)", "('GET','/workspace-locales.json',None,None,True)",
                    "('POST','/api/v1/workspace/catalog',None,TS,False)", "('POST','/api/v1/workspace/catalog',token,TS,False)",
                    "('POST','/api/v1/workspace/status',token,TS,False)", "('GET','/api/v1/workspace/status',token,None,False)",
                    "('POST','/api/v1/workspace/grant_authority_below_root',token,TS,False)", "('POST','/api/v1/workspace/no_such_op',token,TS,False)"):
            self.assertIn(req, src)
        self.assertIn("'/api/v1/workspace/revoke_authority',token,{**TS,'input':{'grant_id':T,'reason':'local acceptance'},'idempotency_key':", src)

CI_WORKFLOW = root/'.github/workflows/b01.yml'
CI_GATE = """      - name: Check trigger and runner identity
        env:
          REVIEWED_SHA: ${{ inputs.reviewed_sha }}
          WORKFLOW_SHA: ${{ github.workflow_sha }}
          TESTED_SHA: ${{ github.event.pull_request.head.sha || github.sha }}
          PR_NUMBER: ${{ github.event.pull_request.number }}
          PR_HEAD_REPO_ID: ${{ github.event.pull_request.head.repo.id }}
          PR_BASE_REF: ${{ github.event.pull_request.base.ref }}
        run: |
          test "$GITHUB_REPOSITORY_ID" = 1482333914
          case "$GITHUB_EVENT_NAME" in
            workflow_dispatch)
              test "$GITHUB_REF" = refs/heads/ccr-927c5a28-i17fhp
              test "$GITHUB_SHA" = "$REVIEWED_SHA"
              test "$WORKFLOW_SHA" = "$REVIEWED_SHA"
              test "$TESTED_SHA" = "$REVIEWED_SHA"
              ;;
            pull_request)
              test "$GITHUB_REF" = "refs/pull/$PR_NUMBER/merge"
              test "$GITHUB_BASE_REF" = ccr-8b686ba2-vitt45
              test "$PR_BASE_REF" = ccr-8b686ba2-vitt45
              test "$PR_HEAD_REPO_ID" = 1482333914
              [[ "$TESTED_SHA" =~ ^[0-9a-f]{40}$ ]]
              ;;
            *)
              exit 1
              ;;
          esac
          test "$RUNNER_ENVIRONMENT" = github-hosted
          test "$RUNNER_ARCH" = X64
          printf 'Event %s, tested commit %s\\n' "$GITHUB_EVENT_NAME" "$TESTED_SHA"
          printf 'Runner %s, %s/%s, image %s %s, job %s, attempt %s\\n' \\
            "$RUNNER_NAME" "$RUNNER_OS" "$RUNNER_ARCH" "$ImageOS" "$ImageVersion" "$GITHUB_JOB" "$GITHUB_RUN_ATTEMPT"
"""
CI_CHECKOUT = """      - name: Check out the commit under test
        uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
        with:
          ref: ${{ github.sha }}
          fetch-depth: 0
          persist-credentials: false
"""
CI_CONFIRM_HEAD = """      - name: Confirm independently tested candidate tree
        env:
          TESTED_SHA: ${{ github.event.pull_request.head.sha || github.sha }}
          PR_BASE_SHA: ${{ github.event.pull_request.base.sha }}
        run: |
          test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
          if test "$GITHUB_EVENT_NAME" = pull_request; then
            parents="$(git rev-list --parents -n 1 HEAD)"
            printf 'Merge commit and parents: %s; payload base %s\\n' "$parents" "$PR_BASE_SHA"
            [[ " ${parents#* } " == *" $TESTED_SHA "* ]]
            test "$(git rev-parse "HEAD^{tree}")" = "$(git rev-parse "$TESTED_SHA^{tree}")"
            git merge-base --is-ancestor "$PR_BASE_SHA" "$TESTED_SHA"
            git checkout -q --detach "$TESTED_SHA"
          fi
          test "$(git rev-parse HEAD)" = "$TESTED_SHA"
          test "$(git rev-parse "$PRODUCT_SHA^{tree}")" = 3ba4e63f5706a0fdf3cce977a269b577bb974f23
          git merge-base --is-ancestor "$PRODUCT_SHA" HEAD
"""
CI_REST_STEPS = ['Check trigger and runner identity', 'Check out the commit under test', 'Confirm independently tested candidate tree',
            'Lane rules for pattern-admitted files (card U4 #147, Center H-21.7; refuses only)',
            'Install pinned CI toolchain', 'Preload immutable test images on this VM', 'Install pinned development tools',
            'Package gate self-test and B02 exit / B03 admission / B03 exit report (tools/package_gate.py; a check only, admits nothing)',
            'B03 exit record gate (Owner instruction 2026-12-11 step 1; fails while package_gate.exit of governance/B03.json is incomplete; records only, admits nothing)',
            'B03 exit scoped proofs (MC04 ruling CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11 section 1; records only, admits nothing)',
            'B04 admission gate and record proofs (MC04 final ruling CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11 section 4; records only, admits nothing)',
            "tools/verify.py commands other than tests/postgres.py (with verify.py's pinned toolchain check)",
            'b01 gate shape (tests/test_b01_gate.py)', 'Build and typecheck the Worker adapter (no credentials; dry run only)',
            'Release tooling self-test (batch renderer, Protected DEV deploy and database workflows; no credentials)',
            'Supabase release rehearsal and Worker equivalence (deploy/release-check.py)']

CI_TEST_HEAD = """      - name: Test the head itself (for a pull request, the merge commit must carry the head's tree)
        run: |
          if test "$GITHUB_EVENT_NAME" = pull_request; then
            test "$(git rev-parse "HEAD^{tree}")" = "$(git rev-parse "$TESTED_SHA^{tree}")"
            git merge-base --is-ancestor "$PR_BASE_SHA" "$TESTED_SHA"
            git checkout -q --detach "$TESTED_SHA"
          fi
          test "$(git rev-parse HEAD)" = "$TESTED_SHA"
"""
CI_UPLOAD = """      - name: Keep the part receipt for the gate job (one day, this run only)
        uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02
        with:
          name: part-${{ matrix.part }}
          path: out/${{ matrix.part }}/
          retention-days: 1
          if-no-files-found: error
          overwrite: true
"""
CI_DOWNLOAD = """      - name: Collect the part receipts of this run
        uses: actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093
        with:
          pattern: part-*
          path: collected
"""
CI_PART_STEPS = CI_REST_STEPS[:2] + ["Test the head itself (for a pull request, the merge commit must carry the head's tree)"] + CI_REST_STEPS[4:7] + [
    'PostgreSQL suite, part ${{ matrix.part }}', 'Keep the part receipt for the gate job (one day, this run only)']
CI_PREFLIGHT_STEPS = CI_REST_STEPS[:5] + CI_REST_STEPS[6:9] + ["Quick repeats of checks that 'rest' runs in full (B04 admission, types, receipt gate)"]
CI_CONCURRENCY = """concurrency:
  group: b01-${{ github.event.pull_request.number || github.run_id }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}
"""
CI_GATE_STEPS = CI_PART_STEPS[:4] + ['Join negative tests (missing, duplicate, stale, failed or misplaced part; omitted or failed case)',
                                     'Collect the part receipts of this run',
                                     "Join the parts and validate the joined receipt strictly; require every part and 'rest' to have passed"]

class CiWorkflow(unittest.TestCase):
    """Q00 (Owner approval CORE10_OWNER_APPROVAL_CI_ON_PR_2026-12-12): CI on pull requests to the canonical branch, test-only."""
    def setUp(self):
        self.text = CI_WORKFLOW.read_text()
        self.code = '\n'.join(l for l in self.text.splitlines() if not l.lstrip().startswith('#')) + '\n'
        # H-10.3 (PR #98) and E-131 (Owner yes 2026-12-24): the jobs preflight, part, rest and gate; 'rest' holds every check of the former
        # single job 'verify' except the PostgreSQL suite, which the parts run. Each job's block and steps are read on their own.
        split = re.split(r'(?m)^  (\S+):\n', self.code.split('\njobs:\n', 1)[1])
        self.assertEqual(split[0], '')
        self.jobs = dict(zip(split[1::2], split[2::2]))
        self.job_steps, self.unnamed = {}, []
        for name, block in self.jobs.items():
            raw = re.split(r'(?m)^      - ', block.split('    steps:\n', 1)[1])
            self.assertEqual(raw[0], '')
            self.unnamed += [r for r in raw[1:] if not r.startswith('name: ')]
            self.job_steps[name] = ['      - ' + r for r in raw[1:]]
        self.steps = self.job_steps['rest']

    def test_triggers_exact(self):
        on = re.search(r'^on:\n((?:  .*\n|\n)+?)(?=^\S)', self.code, re.M).group(1)
        self.assertEqual(re.findall(r'^  (\w+):', on, re.M), ['workflow_dispatch', 'pull_request'])
        self.assertIn('  pull_request:\n    branches: [ccr-8b686ba2-vitt45]\n', on)
        self.assertTrue(on.endswith('  pull_request:\n    branches: [ccr-8b686ba2-vitt45]\n'), on)   # no types, paths or other filters
        self.assertIn('  workflow_dispatch:\n    inputs:\n      reviewed_sha:\n', on)   # the dispatch path stays
        for word in ('push', 'pull_request_target', 'schedule', 'workflow_run', 'workflow_call', 'repository_dispatch',
                     'merge_group', 'issue_comment', 'branches-ignore', 'paths', 'types'):
            self.assertNotRegex(self.code, rf'\b{word}\b\s*:', word)
        self.assertNotRegex(self.code, r'\bcron\b')
        self.assertNotIn('*', on)   # no wildcard
        self.assertNotIn('pull_request_target', self.text)

    def test_read_only_no_secret_no_environment(self):
        self.assertEqual(re.findall(r'^\s*permissions:.*$', self.code, re.M), ['permissions:'])
        self.assertIn('\npermissions:\n  contents: read\n' + CI_CONCURRENCY + 'jobs:\n', self.code)
        # a dispatch run is alone in its group and is never cancelled; only an older run of the same pull request is
        self.assertEqual(len(re.findall(r'(?m)^\s*(?:concurrency|cancel-in-progress)\s*:', self.code)), 2)
        # expression contexts and functions are case-insensitive: no secret in any syntax or case, no context dump, no token
        self.assertNotRegex(self.code, r'(?i)\bsecrets\b')
        self.assertNotRegex(self.code, r'(?i)\b(tojson|fromjson)\s*\(')
        self.assertNotRegex(self.code, r'(?i)\bgithub\s*(\.\s*token\b|\[)')
        self.assertNotRegex(self.code, r'(?i)\bgithub_token\b')
        for word in ('environment:', 'GITHUB_TOKEN', 'github.token', 'gh api', 'gh workflow', 'git push', ': write',
                     'id-token', 'self-hosted', 'wrangler deploy --', 'SUPABASE_DB_PASSWORD', 'CLOUDFLARE'):
            if word == 'wrangler deploy --':
                self.assertEqual(self.code.count('wrangler deploy'), self.code.count('wrangler deploy --dry-run'), 'only dry runs')
                continue
            self.assertNotIn(word, self.code, word)
        # one pinned checkout action per job, without persisted credentials; the only other actions are the pinned artifact pair that
        # carries the part receipts of this run from 'part' to 'gate'
        checkout = 'uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683'
        actions = {'preflight': [checkout], 'part': [checkout, 'uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02'],
                   'rest': [checkout], 'gate': [checkout, 'uses: actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093']}
        for name, block in self.jobs.items():
            self.assertEqual(re.findall(r'(?m)\buses: \S+', block), actions[name], name)
            self.assertEqual(block.count('persist-credentials: false'), 1, name)
        self.assertEqual(self.code.count('uses: '), 6)

    def test_identity_first_and_exact(self):
        for name in ('preflight', 'part', 'rest', 'gate'):
            steps = self.job_steps[name]
            self.assertEqual(steps[0], CI_GATE, name)
            self.assertEqual(steps[1], CI_CHECKOUT, name)
            if name in ('preflight', 'rest'):
                self.assertTrue(steps[2].startswith(CI_CONFIRM_HEAD), steps[2][:400])
            else:
                self.assertEqual(steps[2], CI_TEST_HEAD, name)
        self.assertEqual(self.job_steps['preflight'][2], self.job_steps['rest'][2])   # the candidate tree and allow-list check, byte for byte

    def test_no_conditional_or_tolerated_step(self):
        # a skipped or failure-tolerant job or step would show a green check without verification. H-10.3 (PR #98), control N-078 M1:
        # exactly one job-level exception. 'gate' runs always() so that a failed, skipped or cancelled 'preflight', part or 'rest' turns
        # it red (a skipped required job would count as passing). No job or step is conditional or tolerated.
        self.assertEqual(re.findall(r'''(?mi)^\s*(?:-\s*)?['"]?\s*(?:if|continue-on-error)\s*['"]?\s*:.*$''', self.code),
                         ['    if: always()'])
        self.assertEqual(list(self.jobs), ['preflight', 'part', 'rest', 'gate'])
        keys = {'preflight': ['runs-on', 'timeout-minutes', 'env', 'steps'],
                'part': ['needs', 'strategy', 'runs-on', 'timeout-minutes', 'env', 'steps'],
                'rest': ['needs', 'runs-on', 'timeout-minutes', 'env', 'steps'],
                'gate': ['needs', 'if', 'runs-on', 'timeout-minutes', 'env', 'steps']}
        for name, block in self.jobs.items():
            self.assertEqual(re.findall(r'(?m)^    (\S+):', block), keys[name], name)
        self.assertNotIn('continue-on-error', self.code)
        self.assertTrue(self.jobs['part'].startswith('    needs: preflight\n')); self.assertTrue(self.jobs['rest'].startswith('    needs: preflight\n'))
        self.assertTrue(self.jobs['gate'].startswith('    needs: [preflight, part, rest]\n    if: always()\n'), self.jobs['gate'][:80])
        # the one tolerated exit status is grep's 'no line left' in the allow-list line (an empty result is the passing case); 'preflight'
        # carries the byte-identical copy
        allow = [l for l in self.code.splitlines() if '|| true' in l]
        self.assertEqual(len(allow), 2); self.assertEqual(allow[0], allow[1])
        self.assertIn(allow[0], self.jobs['preflight']); self.assertIn(allow[0], self.jobs['rest'])
        self.assertTrue(allow[0].startswith('          changed="$(git diff --name-only "$PRODUCT_SHA" HEAD | grep -vxE '), allow[0][:120])
        self.assertTrue(allow[0].endswith("' || true)\""), allow[0][-40:])
        rest = self.code.replace(allow[0], '')
        self.assertEqual(rest.count('always()'), 1)   # the gate's job-level if only
        rest = rest.replace('    if: always()\n', '')
        for word in ('always()', 'failure()', 'cancelled()', 'success()', '|| true', 'set +e', '|| :', 'exit 0'):
            self.assertNotIn(word, rest, word)
        # the only other '||' are the pinned TESTED_SHA expressions (two in each job) and the allow-list's own fail-closed
        # 'test -z ... || { ...; exit 1; }' in preflight and rest
        tested = 'TESTED_SHA: ${{ github.event.pull_request.head.sha || github.sha }}'
        fail = 'test -z "$changed" || { printf \'Unexpected change: %s\\n\' $changed; exit 1; }'
        expect = {'preflight': [tested] * 2 + [fail], 'part': [tested] * 2, 'rest': [tested] * 2 + [fail], 'gate': [tested] * 2}
        for name, block in self.jobs.items():
            self.assertEqual([l.strip() for l in block.replace(allow[0], '').splitlines() if '||' in l], expect[name], name)
        # in the verification steps of every job no shell construct that hides a failing command from bash -e
        # (the two artifact steps run no shell; each is pinned whole)
        for name, steps in self.job_steps.items():
            for st in steps[3:]:
                if 'run:' not in st:
                    self.assertIn(st, (CI_UPLOAD, CI_DOWNLOAD), st[:80])
                    continue
                self.assertNotRegex(st.split('\n', 1)[1], r'(?m)&&|\|\||^\s*!\s|\bif\b|\bthen\b|\buntil\b|\bwhile\b|\btrap\b|set\s+[+-]', st[:80])
        self.assertEqual(sum(st in (CI_UPLOAD, CI_DOWNLOAD) for steps in self.job_steps.values() for st in steps), 2)

    def test_steps_pinned(self):
        # every verification step runs, in this order, on both triggers; nothing after the confirm step re-checks out another commit
        self.assertEqual(self.unnamed, [])   # every step is named, so none can hide inside another's text
        for name, names in (('preflight', CI_PREFLIGHT_STEPS), ('part', CI_PART_STEPS), ('rest', CI_REST_STEPS), ('gate', CI_GATE_STEPS)):
            self.assertEqual([st.split('\n')[0][14:] for st in self.job_steps[name]], names, name)
        # in the new jobs the only expressions after the first three steps are the matrix part and the three needed results
        allowed = {'preflight': set(), 'rest': set(), 'part': {'matrix.part'}, 'gate': {'needs.preflight.result', 'needs.part.result', 'needs.rest.result'}}
        for name, steps in self.job_steps.items():
            for st in steps[3:]:
                self.assertLessEqual(set(re.findall(r'\$\{\{\s*([^}]*?)\s*\}\}', st)), allowed[name], st[:80])
                self.assertNotRegex(st, r'(?i)github_sha|github\.')
                self.assertNotRegex(st, r'\bgit\s+(-\S+\s+)*(checkout|switch|reset|restore|worktree|stash|pull|fetch|merge|rebase|cherry-pick|am|apply|update-ref|symbolic-ref|read-tree)\b', st[:80])
        for name, block in self.jobs.items():
            self.assertEqual(block.count('git checkout'), 1, name)   # in the confirm or test-head step only
        # the confirm step is pinned whole: the head checks, then the allow-list, then exactly these four lines
        tail = self.steps[2][len(CI_CONFIRM_HEAD):].splitlines()
        self.assertTrue(tail[0].startswith('          changed="$(git diff --name-only "$PRODUCT_SHA" HEAD | grep -vxE '), tail[0][:100])
        self.assertEqual(tail[1:], ['          test -z "$changed" || { printf \'Unexpected change: %s\\n\' $changed; exit 1; }',
                                    '          git diff --stat "$PRODUCT_SHA" HEAD', "          git log -1 --format='Reviewed commit %H tree %T'",
                                    "          git log -1 --format='Candidate product %H tree %T' \"$PRODUCT_SHA\""])

    def test_untrusted_event_fields_only_through_env(self):
        # no expression inside a run script, and of the pull request only number, head sha, head repo id, base ref and base sha
        for step in [st for steps in self.job_steps.values() for st in steps]:
            if 'run: |' in step:
                self.assertNotIn('${{', step.split('run: |', 1)[1], step[:80])
        used = set(re.findall(r'github\.event\.pull_request\.([\w.]+)', self.code))
        self.assertEqual(used, {'number', 'head.sha', 'head.repo.id', 'base.ref', 'base.sha'})

    def test_release_gates_still_dispatch_only(self):
        # the dispatch query counts only workflow_dispatch runs; a pull-request run counts for a Protected DEV deploy or database batch
        # only through the Q-REL-FF fast-forward path (ReleaseGateBehaviour)
        for wf in (WORKFLOW, DB_WORKFLOW):
            self.assertEqual(wf.read_text().count('.conclusion == "success" and .event == "workflow_dispatch"'), 1, wf.name)


FAKE_GH = r'''#!/usr/bin/env python3
import json, os, subprocess, sys
args = sys.argv[1:]
if args[:1] != ['api']: sys.exit(2)
raw = '--allow-escape-sequences' in args   # the runner's gh refuses to print a reply with terminal escape sequences without this option
args = [x for x in args if x != '--allow-escape-sequences']
calls = os.environ['FAKE_GH_DATA'] + '.calls'   # every request is logged, so a test can count how often an endpoint was read
with open(calls, 'a') as log: log.write(json.dumps(args[1]) + '\n')
data = json.load(open(os.environ['FAKE_GH_DATA']))
if args[1] not in data: sys.exit(1)
reply = data[args[1]]
if isinstance(reply, dict) and '__responses__' in reply:   # successive requests of one endpoint get successive responses
    n = sum(json.loads(l) == args[1] for l in open(calls)) - 1
    reply = reply['__responses__'][min(n, len(reply['__responses__']) - 1)]
jq = args[args.index('--jq') + 1] if '--jq' in args else '.'
out = subprocess.run(['jq', '-r', jq], input=json.dumps(reply).encode(), capture_output=True, check=True).stdout   # bytes as jq wrote them
if b'\x1b' in out and not raw: sys.exit('the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway')
sys.stdout.buffer.write(out)
'''


def changed(path, status='modified', **more):
    """One compare file entry as GitHub's REST API returns it: filename and status, plus previous_filename for a rename or copy."""
    return {'filename': path, 'status': status, **more}


# What the fast-forward path refuses since E-131 (Owner yes 2026-12-24): anything under .github/, that is the CI workflow, its tool setup and
# the release gates themselves. Every one is refused as a changed path and as the exact old path of a declared rename or copy.
DENIED_PATHS = ('.github/workflows/b01.yml', '.github/ci/b01-tools.sh', '.github/workflows/protected-dev-db-apply.yml',
                '.github/workflows/protected-dev-worker-deploy.yml', '.github/workflows/new.yaml', '.github/CODEOWNERS', '.github', '.GitHub/workflows/x.yml')
# What it accepts: the run tested exactly this commit with these very files, so product, test, record and tool paths are alike to it.
ACCEPTED_PATHS = ('migrations/999_x.sql', 'src/x.ts', 'src/a/b-c_d.ts', 'web/x.js', 'web/a/x.css', 'web/x.png', 'tools/verify.py', 'tools/b02_gates.py',
                  'tests/postgres.py', 'tests/x-postgres.mjs', 'tests/fixtures/b02_receipt_valid.json', 'ui/reports/COVERAGE.json', 'ui/tests/run_pg.py',
                  'governance/B04.json', 'deploy/supabase/render_increment.py', 'package-lock.json', 'README.md', 'x/.github/workflows/b01.yml', '.gitignore')


class ReleaseGateBehaviour(unittest.TestCase):
    """Q-REL-FF (Owner 2026-12-14 08:17; MC06 review 6323957893): each workflow's real gate step runs against a fake GitHub API.
    The exact-head dispatch path and the fast-forward pull-request path pass; every acceptance condition, broken alone, fails.
    r4: the world is the one after a fast-forward merge, as GitHub reports it: the run's own pull_requests[] is empty (it lists open PRs
    only; live run 49219281142 of merged PR #81 shows []), the PR is found through commits/{sha}/pulls, and the base is the one the run's
    job printed (the tested payload base; job 'rest' since E-131); r4 round 2: it must also equal GitHub's record of the PR's base.sha (the merged PR keeps
    its pre-merge base), so a moved base.sha refuses.
    r5 (MC06 review 6342026201): the compare is one response, read once and judged whole; every file entry is one complete string path
    with a known status, a declared rename or copy carries its exact old path, and no malformed or ambiguous entry is skipped."""
    REPO, RID, CANON = 'mistybari99/CORE-10-ERP-DEV', 1482333914, 'ccr-8b686ba2-vitt45'
    C, B, M, REF = 'c' * 40, 'b' * 40, 'a' * 40, 'claude/x'

    def gate(self, wf):
        text = wf.read_text()
        block = text.split('      - name: Check dispatch, canonical head and exact-head CI\n', 1)[1].split('\n      - name: ', 1)[0]
        return '\n'.join(l[10:] for l in block.split('        run: |\n', 1)[1].splitlines()) + '\n'

    def log(self, *bases, crlf=False):
        echo = "2026-12-14T09:12:41.2528187Z \x1b[36;1m  printf 'Merge commit and parents: %s; payload base %s\\n' \"$parents\" \"$PR_BASE_SHA\"\x1b[0m"
        lines = ['2026-12-14T09:12:40.0000000Z ##[group]Run test "$(git rev-parse HEAD)" = "$GITHUB_SHA"', echo]
        lines += [f'2026-12-14T09:12:41.2806469Z Merge commit and parents: {self.M} {b} {self.C}; payload base {b}' for b in bases]
        return ('\r\n' if crlf else '\n').join(lines + ['2026-12-14T09:40:00.0000000Z ##[endgroup]']) + '\n'

    def world(self, dispatch=False, **over):
        pr = {'number': 7, 'head': {'sha': self.C, 'ref': self.REF, 'repo': {'id': self.RID}},
              'base': {'ref': self.CANON, 'sha': self.B, 'repo': {'id': self.RID}}}   # the pre-merge base, as merged PR #81 keeps it
        run = {'id': 99, 'head_sha': self.C, 'head_branch': self.REF, 'event': 'pull_request', 'status': 'completed', 'conclusion': 'success',
               'repository': {'id': self.RID}, 'head_repository': {'id': self.RID}, 'pull_requests': []}
        job = {'id': 77, 'name': 'rest', 'status': 'completed', 'conclusion': 'success'}
        gate = {'id': 78, 'name': 'gate', 'status': 'completed', 'conclusion': 'success'}
        others = [{'id': 79 + i, 'name': n, 'status': 'completed', 'conclusion': 'success'}
                  for i, n in enumerate(('preflight', 'part (core)', 'part (ui)', 'part (b04)'))]
        cmp = {'status': 'ahead', 'ahead_by': 3, 'behind_by': 0,
               'files': [changed('migrations/999_x.sql', 'added'), changed('src/x-route.ts'), changed('web/x.js')]}
        head, runs, pulls, jobs, log, tested = self.C, [run], [pr], [*others, job, gate], self.log(self.B), self.B
        runs_total = pulls_pad = jobs_total = cmp_responses = None
        for k, v in over.items():
            if k == 'head': head = v
            elif k == 'extra_run': runs = [run, dict(run, id=100, **v)]
            elif k == 'extra_pr': pulls = [pr, {**pr, 'number': 8, **v}]
            elif k == 'pulls': pulls = v
            elif k == 'pulls_pad': pulls_pad = v
            elif k == 'runs_total': runs_total = v
            elif k == 'jobs': jobs = v
            elif k == 'jobs_total': jobs_total = v
            elif k.startswith('job_'): job[k[4:]] = v
            elif k.startswith('gate_'): gate[k[5:]] = v
            elif k == 'log': log = v
            elif k == 'tested': tested = v
            elif k == 'cmp': cmp.update(v)
            elif k == 'cmp_responses': cmp_responses = v
            elif k == 'pr_number': pr['number'] = v
            elif k.startswith('pr_'): pr[k[3:]].update(v)
            else: run[k] = v
        if pulls_pad: pulls = pulls + [dict(pr, number=1000 + i, head=dict(pr['head'], sha='e' * 40)) for i in range(pulls_pad)]
        rid, jid = run['id'], job['id']
        base = f'repos/{self.REPO}/actions/workflows/b01.yml/runs?head_sha={self.C}&status=success'
        disp = {'id': 5, 'head_sha': self.C, 'event': 'workflow_dispatch', 'conclusion': 'success'}
        return {f'repos/{self.REPO}/git/ref/heads/{self.CANON}': {'object': {'sha': head}},
                base + '&per_page=100': {'total_count': len(runs) + dispatch, 'workflow_runs': runs + ([disp] if dispatch else [])},
                base + '&event=pull_request&per_page=100': {'total_count': runs_total or len(runs), 'workflow_runs': runs},
                f'repos/{self.REPO}/commits/{self.C}/pulls?per_page=100': pulls,
                f'repos/{self.REPO}/actions/runs/{rid}/jobs?per_page=100': {'total_count': jobs_total or len(jobs), 'jobs': jobs},
                f'repos/{self.REPO}/actions/jobs/{jid}/logs': log,
                f'repos/{self.REPO}/compare/{tested}...{self.C}': {'__responses__': cmp_responses} if cmp_responses else cmp}

    def run_gate(self, wf, data):
        json = __import__('json')
        with tempfile.TemporaryDirectory() as d:
            Path(d, 'gh').write_text(FAKE_GH); Path(d, 'gh').chmod(0o755)
            Path(d, 'data.json').write_text(json.dumps(data))
            env = {'PATH': d + ':/usr/bin:/bin', 'FAKE_GH_DATA': str(Path(d, 'data.json')), 'COMMIT': self.C, 'GITHUB_SHA': self.C,
                   'GITHUB_REPOSITORY': self.REPO, 'GITHUB_REPOSITORY_ID': str(self.RID), 'GITHUB_REF': 'refs/heads/' + self.CANON,
                   'RUNNER_ENVIRONMENT': 'github-hosted', 'GH_TOKEN': 'unused'}
            r = subprocess.run(['bash', '-c', self.gate(wf)], env=env, capture_output=True, text=True)
            calls = Path(d, 'data.json.calls')
            r.calls = [json.loads(l) for l in calls.read_text().splitlines()] if calls.exists() else []
            return r

    def check(self, ok, **over):
        for wf in (WORKFLOW, DB_WORKFLOW):
            r = self.run_gate(wf, self.world(**over))
            self.assertEqual(r.returncode == 0, ok, f'{wf.name} {over}: rc={r.returncode} {r.stdout}{r.stderr}')
            if ok and 'dispatch' not in over:
                self.assertIn(f'pull_request run 99 (PR #7, tested base {self.B}, fast-forwarded)', r.stdout, wf.name)

    def test_dispatch_positive(self):
        self.check(True, dispatch=True, conclusion='failure')   # a dispatch run alone suffices; the PR run is not consulted

    def test_fast_forward_positive(self):
        self.check(True)                                          # after the merge: the run lists no PR; the PR keeps its pre-merge base.sha,
                                                                  # which the run's printed (tested) base equals
        self.check(True, log=self.log(self.B, self.B))           # a re-printed identical base is one base
        self.check(True, log=self.log(self.B, crlf=True))
        self.check(True, cmp={'files': [changed(f'migrations/{i:03d}_x.sql', 'added') for i in range(299)]})

    def test_merged_pr_is_found_without_the_runs_pull_requests(self):
        """MUST (r3 review): r3 read the PR from the run's pull_requests[], which is empty once canonical is fast-forwarded, so the
        path never accepted. Fail-first: r3 denies this world; r4 accepts it."""
        self.check(True, pull_requests=[])

    def test_base_is_the_runs_tested_base(self):
        """SHOULD (r3 review): r3 took the PR's current base.sha. If GitHub moves it to the head, compare is 'identical' with no files and
        r3 accepted without any path check. Fail-first: the run's tested base B sees b01.yml changed and r4 denies."""
        pr = {'number': 7, 'head': {'sha': self.C, 'repo': {'id': self.RID}}, 'base': {'ref': self.CANON, 'sha': self.C, 'repo': {'id': self.RID}}}
        for wf in (WORKFLOW, DB_WORKFLOW):
            data = self.world(pull_requests=[pr], cmp={'files': [changed('.github/workflows/b01.yml')]})
            data[f'repos/{self.REPO}/compare/{self.C}...{self.C}'] = {'status': 'identical', 'ahead_by': 0, 'behind_by': 0, 'files': []}
            r = self.run_gate(wf, data)
            self.assertNotEqual(r.returncode, 0, f'{wf.name}: {r.stdout}{r.stderr}')

    def test_each_condition_negative(self):
        other = 'd' * 40
        JOB = lambda i, name, end='success': {'id': i, 'name': name, 'status': 'completed', 'conclusion': end}
        cases = {
            'run failed': {'conclusion': 'failure'}, 'run not completed': {'status': 'in_progress'},
            'run head differs': {'head_sha': other}, 'not a pull_request run': {'event': 'push'},
            'fork head': {'head_repository': {'id': 1}}, 'other repository': {'repository': {'id': 1}},
            'run from another branch than the PR': {'head_branch': 'claude/y'},
            'two runs for the PR': {'extra_run': {}}, 'run list incomplete (100 or more)': {'runs_total': 100},
            'no PR associated with the commit': {'pulls': []}, 'PR head differs': {'pr_head': {'sha': other}},
            'PR targets another branch': {'pr_base': {'ref': 'main'}}, 'PR base in another repo': {'pr_base': {'repo': {'id': 1}}},
            'PR head from a fork': {'pr_head': {'repo': {'id': 1}}}, 'PR without a head branch': {'pr_head': {'ref': ''}},
            'two PRs for the commit': {'extra_pr': {'head': {'sha': self.C, 'ref': 'claude/y', 'repo': {'id': self.RID}}}},
            'PR list incomplete (100 or more)': {'pulls_pad': 99},
            'PR base.sha moved (to the head)': {'pr_base': {'sha': self.C}}, 'PR base.sha moved (elsewhere)': {'pr_base': {'sha': 'f' * 40}},
            'PR base.sha not a SHA': {'pr_base': {'sha': 'xyz'}},
            'forged log base (a commit after the real base)': {'log': self.log('e' * 40), 'tested': 'e' * 40},
            'compare file list is an object of entries': {'cmp': {'files': {'a': {'filename': 'src/x.ts'}}}},
            'PR number not an integer': {'pr_number': '7x'}, 'run id not an integer': {'id': '99x'},
            'job id not an integer': {'job_id': '77x'}, 'job id with a path': {'job_id': '77/../78'},
            'no rest job': {'job_name': 'other'}, 'rest job failed': {'job_conclusion': 'failure'},
            'rest job not completed': {'job_status': 'in_progress'}, 'rest job skipped': {'job_conclusion': 'skipped'},
            'no gate job': {'gate_name': 'other'}, 'gate job failed': {'gate_conclusion': 'failure'},
            'gate job not completed': {'gate_status': 'in_progress'}, 'gate job skipped': {'gate_conclusion': 'skipped'},
            'two rest jobs': {'gate_name': 'rest'}, 'two gate jobs': {'job_name': 'gate'},
            'a second rest job beside both': {'jobs': [JOB(77, 'rest'), JOB(78, 'gate'), JOB(79, 'rest')]},
            'a second, failed gate job beside both': {'jobs': [JOB(77, 'rest'), JOB(78, 'gate'), JOB(79, 'gate', 'failure')]},
            'only the former verify job': {'jobs': [JOB(77, 'verify')]}, 'no job': {'jobs': []},
            'job list incomplete (100 or more)': {'jobs_total': 100},
            'log prints no base': {'log': self.log()}, 'log prints two bases': {'log': self.log(self.B, other)},
            'log base not a SHA': {'log': self.log('b' * 39)}, 'log empty': {'log': ''},
            'log line not at a step-output position': {'log': f'x Merge commit and parents: {self.M} {self.B} {self.C}; payload base {self.B}\n'},
            'canonical not fast-forwarded to the head': {'head': other},
            'base not an ancestor (diverged)': {'cmp': {'status': 'diverged', 'behind_by': 1}},
            'status ahead but behind the base': {'cmp': {'behind_by': 1}},
            'status behind, behind_by 0': {'cmp': {'status': 'behind'}},
            'identical (nothing tested against the base)': {'cmp': {'status': 'identical', 'ahead_by': 0, 'files': []}},
            'ahead by 0': {'cmp': {'ahead_by': 0}},
            'diff truncated at 300 files': {'cmp': {'files': [changed(f'migrations/{i:03d}_x.sql', 'added') for i in range(300)]}},
        }
        for path in DENIED_PATHS:
            cases['changes ' + path] = {'cmp': {'files': [changed('migrations/999_x.sql', 'added'), changed(path)]}}
        cases['renames away from b01.yml'] = {'cmp': {'files': [changed('tools/b01.yml', 'renamed', previous_filename='.github/workflows/b01.yml')]}}
        cases['renames a tool into .github/'] = {'cmp': {'files': [changed('.github/ci/x.sh', 'renamed', previous_filename='tools/x.sh')]}}
        cases['compare without a file list'] = {'cmp': {'files': None}}
        cases['compare file list not an array'] = {'cmp': {'files': {'filename': 'src/x.ts'}}}
        for name, over in cases.items():
            with self.subTest(name):
                self.check(False, **over)

    def test_one_compare_response(self):
        """MC06 review 6342026201: r4 requested the comparison twice, its status and counts from one response and its paths from a second,
        so the list it counted need not be the list it judged. The gate requests it once and reads status, counts and every path from that
        one response; the response must be well formed as a whole (numeric counts, at least one and fewer than 300 entries)."""
        for wf in (WORKFLOW, DB_WORKFLOW):
            with self.subTest('one compare request', wf=wf.name):
                r = self.run_gate(wf, self.world())
                self.assertEqual(r.returncode, 0, f'{wf.name}: {r.stdout}{r.stderr}')
                self.assertEqual([c for c in r.calls if '/compare/' in c], [f'repos/{self.REPO}/compare/{self.B}...{self.C}'], wf.name)
        first = {'status': 'ahead', 'ahead_by': 2, 'behind_by': 0, 'files': [changed('migrations/999_x.sql', 'added'), changed('.github/workflows/b01.yml')]}
        cases = {
            'the counted response changes b01.yml, a second one only product code':
                {'cmp_responses': [first, dict(first, files=[changed('migrations/999_x.sql', 'added'), changed('src/x.ts')])]},
            'ahead with no file entries': {'cmp': {'files': []}},
            'ahead_by a string': {'cmp': {'ahead_by': '3'}}, 'behind_by a string': {'cmp': {'behind_by': '0'}},
            'ahead_by not an integer': {'cmp': {'ahead_by': 2.5}}, 'status carrying counts': {'cmp': {'status': 'ahead 3 0 1'}},
            '300 entries, each a product rename': {'cmp': {'files': [changed(f'src/r{i}.ts', 'renamed', previous_filename=f'src/o{i}.ts')
                                                                     for i in range(300)]}},
        }
        for name, over in cases.items():
            with self.subTest(name):
                self.check(False, **over)

    def test_other_paths_positive(self):
        """Every accepted path passes on both gates in every entry form GitHub reports, a declared rename or copy with its exact old path
        (which is judged too) included; 299 renames are 598 paths, every one judged."""
        for status in ('added', 'modified', 'removed', 'changed', 'unchanged'):
            with self.subTest(status):
                self.check(True, cmp={'files': [changed(p, status) for p in ACCEPTED_PATHS]})
        for status in ('renamed', 'copied'):
            with self.subTest(status):
                self.check(True, cmp={'files': [changed(p, status, previous_filename=ACCEPTED_PATHS[i - 1]) for i, p in enumerate(ACCEPTED_PATHS)]})
        self.check(True, cmp={'files': [changed(f'src/r{i}.ts', 'renamed', previous_filename=f'src/o{i}.ts') for i in range(299)]})

    def test_denied_paths_as_the_exact_old_path(self):
        """The full deny set, as the exact old path of a declared rename to another place, is refused on both gates (and as the
        source of a declared copy, which is read the same way)."""
        for path in DENIED_PATHS:
            for status in ('renamed', 'copied'):
                with self.subTest(path=path, status=status):
                    self.check(False, cmp={'files': [changed('migrations/999_x.sql', 'added'), changed('src/x.ts', status, previous_filename=path)]})

    def test_malformed_path_negative(self):
        """MC06 review 6342026201: every filename must be one complete, nonempty JSON string. r4 printed the filename fields as
        newline-separated text and skipped empty lines, so an empty path, or one path spanning lines that are each a product path, passed.
        A control character, a non-string, a non-object entry, a missing or unknown status, or a repeated filename is refused; no entry is
        dropped."""
        p = 'src/x.ts'
        bad = {
            'empty filename beside a product file': [changed(p), changed('')], 'only an empty filename': [changed('')],
            'filename with a trailing newline': [changed(p + '\n')], 'one filename spanning two product paths': [changed(p + '\nweb/y.js')],
            'filename spanning lines with CR LF': [changed(p + '\r\nweb/y.js')], 'filename with a NUL byte': [changed('src/x\u0000.ts')],
            'filename with a tab': [changed('src/x\t.ts')], 'filename with an escape sequence': [changed('src/x\u001b[0m.ts')],
            'filename with DEL': [changed('src/x\u007f.ts')], 'filename with a leading space': [changed(' ' + p)],
            'filename with NEL (U+0085)': [changed(p + '\u0085')], 'filename with LINE SEPARATOR (U+2028)': [changed(p + ' web/y.js')],
            'filename null': [changed(None)], 'filename missing': [{'status': 'modified'}], 'filename a number': [changed(7)],
            'filename true': [changed(True)], 'filename a list of a product path': [changed([p])], 'filename an object': [changed({'path': p})],
            'entry a bare string': [p], 'entry null beside a product file': [changed(p), None], 'entry a list': [[p]],
            'status missing': [{'filename': p}], 'status unknown': [changed(p, 'moved')], 'status not a string': [changed(p, ['modified'])],
            'same filename listed twice': [changed(p), changed(p)], 'same filename, two statuses': [changed(p, 'added'), changed(p, 'removed')],
        }
        for name, files in bad.items():
            with self.subTest(name):
                self.check(False, cmp={'files': files})

    def test_incomplete_rename_metadata_negative(self):
        """MC06 review 6342026201: a declared rename or copy must carry its exact old path as one complete, nonempty string (r4 dropped a
        null or false previous_filename and skipped an empty one), and an entry that is not a rename or copy must carry none."""
        new, old = 'src/y.ts', 'src/x.ts'
        bad = {
            'rename without previous_filename': [changed(new, 'renamed')],
            'rename with previous_filename null': [changed(new, 'renamed', previous_filename=None)],
            'rename with previous_filename empty': [changed(new, 'renamed', previous_filename='')],
            'rename with previous_filename false': [changed(new, 'renamed', previous_filename=False)],
            'rename with previous_filename a number': [changed(new, 'renamed', previous_filename=0)],
            'rename with previous_filename a list': [changed(new, 'renamed', previous_filename=[old])],
            'rename whose old path spans two product paths': [changed(new, 'renamed', previous_filename=old + '\nweb/y.js')],
            'rename whose old path has a trailing newline': [changed(new, 'renamed', previous_filename=old + '\n')],
            'rename whose old path has a NUL byte': [changed(new, 'renamed', previous_filename='src/x\u0000.ts')],
            'rename onto its own path': [changed(new, 'renamed', previous_filename=new)],
            'copy without previous_filename': [changed(new, 'copied')],
            'copy with previous_filename empty': [changed(new, 'copied', previous_filename='')],
            'previous_filename on a modified entry': [changed(new, previous_filename=old)],
            'previous_filename on an added entry': [changed(new, 'added', previous_filename=old)],
            'previous_filename null on a modified entry': [changed(new, previous_filename=None)],
        }
        for name, files in bad.items():
            with self.subTest(name):
                self.check(False, cmp={'files': files})

    def test_b01_prints_the_base_the_gate_reads(self):
        """The gate reads the tested base from the line b01's job 'rest' prints (its success then proves that base an ancestor of the head); pin
        that producer, so a change to it (a dispatch-only change) cannot silently leave the gate reading nothing or something else."""
        b01 = (WORKFLOW.parents[2] / '.github/workflows/b01.yml').read_text()
        # H-10.3 (PR #98), E-131: the gate reads the log of the job named rest; that job's block holds each producer line exactly once.
        # 'preflight' carries the byte-identical confirm step, and 'part' and 'gate' test the same base on their own runners.
        rest = b01.split('\n  rest:\n', 1)[1].split('\n  gate:\n', 1)[0]
        total = {'PR_BASE_SHA: ${{ github.event.pull_request.base.sha }}': 4, 'parents="$(git rev-list --parents -n 1 HEAD)"': 2,
                 """printf 'Merge commit and parents: %s; payload base %s\\n' "$parents" "$PR_BASE_SHA\"""": 2,
                 'git merge-base --is-ancestor "$PR_BASE_SHA" "$TESTED_SHA"': 4}
        for line, count in total.items():
            self.assertEqual(rest.count(line), 1, line)
            self.assertEqual(b01.count(line), count, line)
        self.assertLess(rest.index('printf \'Merge commit and parents'), rest.index('git merge-base --is-ancestor "$PR_BASE_SHA"'))

    def test_every_tracked_path_is_judged_as_e131_says(self):
        """E-131 (Owner yes 2026-12-24) replaced the product-only list of MC06 ruling C. Over the repository's real files: the gate's own
        expression refuses each one under .github/ and none other, so no part of the CI definition can change without a dispatch run."""
        root = WORKFLOW.parents[2]
        deny = re.search(r'\[\[ ! "\$\{p,,\}" =~ (\S+) \]\]', self.gate(DB_WORKFLOW)).group(1)
        self.assertEqual(self.gate(DB_WORKFLOW), self.gate(WORKFLOW))
        tracked = subprocess.run(['git', 'ls-files', '-z'], cwd=root, capture_output=True, text=True, check=True).stdout.split('\0')[:-1]
        ci = {f for f in tracked if f.split('/')[0].lower() == '.github'}
        self.assertLessEqual({'.github/workflows/b01.yml', '.github/ci/b01-tools.sh', '.github/workflows/protected-dev-db-apply.yml',
                              '.github/workflows/protected-dev-worker-deploy.yml'}, ci)
        self.assertGreater(len(tracked), 400)
        self.assertEqual({f for f in tracked if re.match(deny, f.lower())}, ci)


class L0Register(unittest.TestCase):
    """deploy/l0_register.py (Center H-21.33 (1)): it writes the registrations of a train only when what was measured is what was declared."""
    @classmethod
    def setUpClass(cls):
        import importlib.util
        spec = importlib.util.spec_from_file_location('l0_register', root/'deploy/l0_register.py')
        cls.tool = importlib.util.module_from_spec(spec); spec.loader.exec_module(cls.tool)

    def setUp(self):
        import json, shutil
        self.json = json; tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.tree = Path(tmp.name)/'tree'
        self.files = ('governance/B02.json', 'governance/B03.json', 'governance/B04.json', self.tool.FIXTURE, self.tool.SUITES, self.tool.GATES, self.tool.RECORD, 'tests/b03-s5-postgres.mjs')
        for f in self.files: (self.tree/f).parent.mkdir(parents=True, exist_ok=True); shutil.copy(root/f, self.tree/f)
        shutil.copytree(root/'migrations', self.tree/'migrations')
        self.first = self.tool.next_number(root); n = self.n = '%03d' % self.first; m = '%03d' % (self.first + 1)
        (self.tree/f'migrations/{n}_x_one.sql').write_text('SELECT 1;\n'); (self.tree/f'migrations/{m}_x_two.sql').write_text('SELECT 2;\n')
        owned = next(iter(self.tool.load(root, 'governance/B02.json')['thread_contracts']['K-3']['handover']))
        self.owned, self.new = owned, ['api.new_name(p uuid)', owned + '(p uuid)']
        self.train = {'migrations': [
            {'file': f'{n}_x_one.sql', 'slice': 'X-ONE', 'changes': [owned, 'api.new_name'], 'handover': {owned: 'the reason'},
             'suites': [{'key': 'zz', 'file': 'tests/b04-eng-zz-postgres.mjs', 'note': 'what it proves', 'cases': ['ZZ-01', 'ZZ-02'], 'not_run': ['ZZ-02']}]},
            {'file': f'{m}_x_two.sql', 'slice': 'X-TWO'}]}
        self.measured = ({f'{n}_x_one.sql': self.new, f'{m}_x_two.sql': []}, [self.keys(root)] * 3, {'zz': {'not_run': {'ZZ-02': ['later']}, 'cases': {'ZZ-01': 'PASS', 'ZZ-02': 'NOT_RUN'}}}, self.pinned(root))

    def pinned(self, tree):
        c = self.tool.load(tree, self.tool.FIXTURE)['runtime_compose']['workspace_console']; return {'ops': c['ops'], 'screens': c['screens']}

    def keys(self, tree): return self.tool.load(tree, self.tool.FIXTURE)['b03_slices_postgres']['b03_exit_restore']['fk_unvalidated_over_total']

    def run_tool(self):
        path = self.tree.parent/'train.json'; path.write_text(self.json.dumps(self.train)); return self.tool.register(self.tree, path, lambda *_: self.measured)

    def refused(self, words):
        before = {f: (self.tree/f).read_bytes() for f in self.files}
        with self.assertRaises(self.tool.Refused) as e: self.run_tool()
        self.assertIn(words, str(e.exception)); self.assertEqual(before, {f: (self.tree/f).read_bytes() for f in self.files})

    def test_it_adds_to_every_record_and_touches_nothing_else(self):
        with open(self.tree/'tests/b03-s5-postgres.mjs', 'a') as f: f.write('// changed\n')
        self.train['successors'] = [{'path': 'tests/b03-s5-postgres.mjs', 'required_by': f'{self.n}_x_one.sql', 'ruling_section': 'a ruling', 'reason': 'a reason'}]
        self.assertEqual(len(self.run_tool()['written']), 7); load = lambda t, f: self.json.loads((t/f).read_text())
        k3, old = (load(t, 'governance/B02.json')['thread_contracts']['K-3'] for t in (self.tree, root))
        self.assertEqual([k3['migrations'].pop('%03d' % (self.first + i)) for i in (0, 1)], ['X-ONE', 'X-TWO']); self.assertEqual(k3['migrations'], old['migrations'])
        self.assertEqual(k3['may_replace'].pop('X-ONE'), sorted([self.owned, 'api.new_name'])); self.assertEqual(k3['may_replace'], old['may_replace'])
        steps = old['handover'].pop(self.owned); steps = steps if isinstance(steps, list) else [steps]
        self.assertEqual(k3['handover'].pop(self.owned), steps + [{'from': steps[-1]['to'], 'to': 'X-ONE', 'reason': 'the reason'}]); self.assertEqual(k3['handover'], old['handover'])
        new, was = (load(t, 'governance/B03.json')['successor_amendments']['entries'] for t in (self.tree, root)); self.assertEqual(new[:-1], was)
        self.assertEqual(new[-1]['sha256_after'], sha256((self.tree/'tests/b03-s5-postgres.mjs').read_bytes()).hexdigest())
        self.assertEqual(new[-1]['sha256_before'], [e['sha256_after'] for e in was if e['path'] == new[-1]['path']][-1])
        new, was = (load(t, self.tool.FIXTURE) for t in (self.tree, root)); two = [m['file'] for m in self.train['migrations']]
        self.assertEqual(new['function_ownership']['checked_migrations'], was['function_ownership']['checked_migrations'] + two)
        self.assertEqual({f: new['function_ownership']['changed'].pop(f) for f in two}, self.measured[0]); new['function_ownership']['checked_migrations'] = was['function_ownership']['checked_migrations']
        self.assertEqual({k: new['b04_slices_postgres'].pop(k) for k in ('b04_zz_postgres', 'b04_zz_not_run', 'b04_zz_cases')},
                         {'b04_zz_postgres': 'pass', 'b04_zz_not_run': {'ZZ-02': ['later']}, 'b04_zz_cases': {'ZZ-01': 'PASS', 'ZZ-02': 'NOT_RUN'}}); self.assertEqual(new, was)
        for f, add in ((self.tool.SUITES, ", ('zz', 'tests/b04-eng-zz-postgres.mjs')"), (self.tool.RECORD, ", 'zz'"), (self.tool.GATES, ', "zz": {"ZZ-01": "PASS", "ZZ-02": "NOT_RUN"}')):
            self.assertIn(add, (self.tree/f).read_text()); compile((self.tree/f).read_text(), f, 'exec')
        names = [{} for _ in 'ab']
        for t, got in zip((self.tree, root), names):
            for l in (t/self.tool.GATES).read_text().splitlines():
                if l.startswith(('B04_SUITES = ', 'B04_CASES = ')): exec(l, got)
        self.assertEqual(names[0]['B04_SUITES'], names[1]['B04_SUITES'] + ('zz',)); self.assertEqual(names[0]['B04_CASES'].pop('zz'), self.measured[2]['zz']['cases'])
        self.assertEqual(names[0]['B04_CASES'], names[1]['B04_CASES'])

    def test_it_refuses_and_writes_nothing(self):
        first = self.train['migrations'][0]; first['handover'] = {}; self.refused('belongs to')
        first['handover'] = {self.owned: 'the reason', 'api.new_name': 'not needed'}; self.refused('not needed')
        first['handover'] = {self.owned: 'the reason'}; self.train['migrations'].reverse(); self.refused('expected number')
        self.train['migrations'].reverse(); second = self.train['migrations'].pop(); self.refused('without an entry')
        self.train['migrations'].append({**second, 'slice': 'X-ONE'}); self.refused('already used')
        self.train['migrations'][1] = second; self.train['successors'] = [{'path': 'tests/b03-s5-postgres.mjs', 'required_by': second['file'], 'ruling_section': 'a', 'reason': 'b'}]
        self.refused('did not change'); self.train['successors'][0]['path'] = self.tool.SUITES + 'x'; (self.tree/(self.tool.SUITES + 'x')).write_text(''); self.refused('no earlier entry')
        del self.train['successors']; first['suites'][0]['key'] = 'eo'; self.measured[2]['eo'] = self.measured[2]['zz']; self.refused('suite key already used')

    def test_the_console_count_is_the_one_of_the_real_route_and_changes_only_when_declared(self):
        now = self.pinned(root); self.assertEqual(self.tool.console(root), now)   # an operation added without its pinned count is seen here, not after the joined PostgreSQL run
        more = {'ops': now['ops'] + 2, 'screens': now['screens'] + 1}; self.measured = (*self.measured[:3], more); self.refused('the console lists')
        self.train['console'] = {**more, 'screens': now['screens']}; self.refused('the console lists')
        self.train['console'] = more; self.run_tool(); self.assertEqual(self.pinned(self.tree), more)
        text = [(t/self.tool.GATES).read_text() for t in (root, self.tree)]; say = "'ops': %(ops)d, 'screens': %(screens)d", '(%(ops)d ops on %(screens)d screens at'
        for w in say: self.assertEqual([text[0].count(w % now), text[1].count(w % now), text[1].count(w % more)], [1, 0, 1])

    def test_a_console_that_did_not_change_needs_no_entry_and_a_wrong_entry_is_refused(self):
        self.train['console'] = {'ops': 1, 'screens': 1}; self.refused('the console lists')
        del self.train['console']; self.run_tool(); self.assertEqual(self.pinned(self.tree), self.pinned(root))

    def test_new_foreign_keys_are_declared_per_migration(self):
        old = self.keys(root); n = int(old[2:]); more = [f'0/{n}', f'0/{n}', f'0/{n + 7}']; self.measured = (self.measured[0], more, *self.measured[2:]); two = self.train['migrations'][1]
        self.refused('the foreign keys'); two['foreign_keys'] = 6; self.refused('the foreign keys'); two['foreign_keys'] = 7
        for wrong in ([more[0], more[2], more[2]], [f'0/{n - 1}', *more[1:]], [*more[:2], f'1/{n + 7}']):   # in the other migration; a pin that was already wrong; one key not validated
            good = self.measured; self.measured = (good[0], wrong, *good[2:]); self.refused('the foreign keys'); self.measured = good
        self.run_tool(); text = [[(t/f).read_text() for t in (root, self.tree)] for f in (self.tool.FIXTURE, self.tool.GATES)]
        self.assertEqual(text[0][1].count(f'"0/{n + 7}"'), 2); self.assertNotIn(f'"{old}"', text[0][1]); self.assertEqual(self.keys(self.tree), more[2])
        line = [next(l for l in t.splitlines() if l.startswith(f" 'fk_unvalidated_over_total': '{k}'")) for t, k in zip(text[1], (old, more[2]))]
        self.assertEqual(line[1], line[0].replace(old + "'", more[2] + "'", 1) + f"; +7 at {two['file'][:3]} (X-TWO)")

    def test_the_measured_result_must_be_the_declared_one(self):
        m, s = self.train['migrations'][0], self.train['migrations'][0]['suites'][0]; case = lambda **c: {'b04_zz_postgres': 'pass', 'tests': {k.replace('_', '-'): v for k, v in c.items()}}
        ok, later = {'status': 'PASS'}, {'status': 'NOT_RUN', 'observed': {'not_run_reentry': ['later']}}
        self.assertEqual(self.tool.check_functions(m, self.new, []), self.new)
        self.assertEqual(self.tool.check_suite(s, 0, case(ZZ_01=ok, ZZ_02=later), ''), self.measured[2]['zz'])
        for words, call in (('K-3', lambda: self.tool.check_functions(m, self.new, ['undeclared'])), ('does not change', lambda: self.tool.check_functions(m, self.new[:1], [])),
                            ('did not pass', lambda: self.tool.check_suite(s, 1, case(ZZ_01=ok, ZZ_02=later), '')), ('did not pass', lambda: self.tool.check_suite(s, 0, {}, '')),
                            ('did not pass', lambda: self.tool.check_suite(s, 0, {**case(ZZ_01=ok, ZZ_02=later), 'b04_zz_postgres': 'fail'}, '')),
                            ('did not pass', lambda: self.tool.check_suite(s, 0, case(ZZ_01={'status': 'FAIL'}, ZZ_02=later), '')),
                            ('but declares', lambda: self.tool.check_suite(s, 0, case(ZZ_01=ok, ZZ_02=ok), '')), ('but declares', lambda: self.tool.check_suite(s, 0, case(ZZ_01=later, ZZ_02=later), '')),
                            ('but declares', lambda: self.tool.check_suite(s, 0, case(ZZ_02=later), '')), ('but declares', lambda: self.tool.check_suite(s, 0, case(ZZ_01=ok, ZZ_02=later, ZZ_03=ok), '')),
                            ('named re-entry', lambda: self.tool.check_suite(s, 0, case(ZZ_01=ok, ZZ_02={'status': 'NOT_RUN'}), ''))):
            with self.assertRaises(self.tool.Refused) as e: call()
            self.assertIn(words, str(e.exception))

    def test_number_renames_the_files_and_shows_the_bare_numbers(self):
        a, b = (m['file'] for m in self.train['migrations']); w, x = '%03d' % (self.first + 2), '%03d' % (self.first + 3)
        (self.tree/'migrations'/a).rename(self.tree/f'migrations/{w}_x_one.sql'); (self.tree/'migrations'/b).rename(self.tree/f'migrations/{a[:3]}_x_two.sql')   # one of them swaps into the other's place
        (self.tree/'tests/y.mjs').write_text(f"read('{w}_x_one.sql'); // {w} adds it\nread('{w}_x_one.sql.bak'); read('{w}_x_ones.sql')\n")
        self.train = {'migrations': [{'file': f'{w}_x_one.sql', 'slice': 'X-ONE'}, {'file': f'{a[:3]}_x_two.sql', 'slice': 'X-TWO'}]}
        path = self.tree.parent/'train.json'; path.write_text(self.json.dumps(self.train)); subprocess.run(['git', 'init', '-q'], cwd=self.tree, check=True)
        got = self.tool.number(self.tree, path)
        self.assertEqual(got['renamed'], {f'{w}_x_one.sql': a, f'{a[:3]}_x_two.sql': b}); self.assertEqual([(self.tree/'migrations'/f).read_text() for f in (a, b)], ['SELECT 1;\n', 'SELECT 2;\n'])
        self.assertEqual((self.tree/'tests/y.mjs').read_text(), f"read('{a}'); // {w} adds it\nread('{a}.bak'); read('{w}_x_ones.sql')\n")
        self.assertEqual([m['file'] for m in self.json.loads(path.read_text())['migrations']], [a, b])
        self.assertTrue(any(l.startswith('tests/y.mjs:1:') for l in got['read_by_hand']), got['read_by_hand'])


if __name__ == '__main__':
    unittest.main()
