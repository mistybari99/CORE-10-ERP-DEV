"""Render the Protected DEV preview units (H-13.5, Lead G-15.1). Deterministic; never connects; prints sha256 and size in bytes of the output.
  render_preview.py bootstrap <owner_subject_sha256> <out.sql>
      bootstrap-owner.sql (the pinned template) with its ONE placeholder replaced by the Owner pick: exactly 64 lowercase hex characters,
      sha256 hex of the UTF-8 text 'CORE10/preview-owner/v1/' followed by the provider user id as text (round 2 S2: never the bare sha256 of
      the id). It is read from the owner_subject_sha256 column of the readback (readback-preview.sql lists the eligible sign-ins only) and
      arrives as a validated workflow input; the subject itself is never in the repository. Refused, writing nothing, unless the pick is well
      formed and the template holds the placeholder exactly once.
  render_preview.py arm <commit> <out.sql>
      arm-demo.sql (the pinned template) with its ONE placeholder replaced by the deployment commit: exactly 40 lowercase hex characters
      (the workflow passes the dispatched commit, github.sha, already checked equal to the canonical head). Refused, writing nothing,
      unless the commit is well formed and the template holds the placeholder exactly once.
  render_preview.py readback <commit> <out.sql>
      readback-preview.sql (the pinned template) with its ONE placeholder replaced by the dispatched commit, exactly 40 lowercase hex
      characters (#107 NIT 1: the readback says whether the newest demo binding was armed from this same commit). Refused, writing nothing,
      unless the commit is well formed and the template holds the placeholder exactly once. Its summary field
      pg_control_system_execute_privilege is whether the reading role holds EXECUTE on pg_control_system() (has_function_privilege; the
      function is not called), not a call of it (round 3 NIT-3)."""
import re, sys
from hashlib import sha256
from pathlib import Path
HERE = Path(__file__).resolve().parent
PLACEHOLDER = '__OWNER_SUBJECT_SHA256__'
ARM_PLACEHOLDER = '__DEPLOYMENT_COMMIT__'
READBACK_PLACEHOLDER = '__READBACK_COMMIT__'

def refuse(why): sys.exit(f'render_preview: {why}')   # explicit checks (not assert): they hold under python -O too

def _render(template: str, placeholder: str, value: str) -> str:
    n = template.count(placeholder)
    if n != 1: refuse(f'the template must hold the placeholder exactly once (found {n})')
    unit = template.replace(placeholder, value)
    if any(l.lstrip().startswith('\\') for l in unit.splitlines()): refuse('psql meta-command in unit')
    return unit

def render_bootstrap(template: str, digest: str) -> str:
    if not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest): refuse('the owner digest must be 64 lowercase hex characters')
    return _render(template, PLACEHOLDER, digest)

def render_arm(template: str, commit: str, placeholder: str = ARM_PLACEHOLDER) -> str:
    if not isinstance(commit, str) or not re.fullmatch(r'[0-9a-f]{40}', commit): refuse('the commit must be 40 lowercase hex characters')
    return _render(template, placeholder, commit)

def render_readback(template: str, commit: str) -> str:
    return render_arm(template, commit, READBACK_PLACEHOLDER)

def main(argv):
    if len(argv) == 3 and argv[0] == 'bootstrap':
        data = render_bootstrap((HERE/'bootstrap-owner.sql').read_text('utf-8'), argv[1]).encode('utf-8')
    elif len(argv) == 3 and argv[0] == 'arm':
        data = render_arm((HERE/'arm-demo.sql').read_text('utf-8'), argv[1]).encode('utf-8')
    elif len(argv) == 3 and argv[0] == 'readback':
        data = render_readback((HERE/'readback-preview.sql').read_text('utf-8'), argv[1]).encode('utf-8')
    else:
        refuse('usage: render_preview.py bootstrap <owner_subject_sha256> <out.sql> | arm <commit> <out.sql> | readback <commit> <out.sql>')
    Path(argv[-1]).write_bytes(data)
    print(sha256(data).hexdigest(), len(data))

if __name__ == '__main__':
    main(sys.argv[1:])
