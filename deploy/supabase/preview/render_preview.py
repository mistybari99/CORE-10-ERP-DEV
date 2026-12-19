"""Render the Protected DEV preview units (H-13.5, Lead G-15.1; control H-16.3). Deterministic; never connects; prints sha256 and size in bytes
of the output. Every output is checked last: no placeholder token (__NAME__) may remain and no line may be a psql meta-command.
  render_preview.py bootstrap <out.sql>
      bootstrap-owner.sql, a VERIFIED copy, byte for byte: the unit takes no input (H-16.3: it selects the sole eligible sign-in itself, so no
      Owner pick or digest is ever printed, typed or rendered in). Refused, writing nothing, if any argument is given besides the output (an
      Owner digest included), if the unit holds any placeholder token (__NAME__, e.g. the former __OWNER_SUBJECT_SHA256__) or a psql
      meta-command.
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
ARM_PLACEHOLDER = '__DEPLOYMENT_COMMIT__'
READBACK_PLACEHOLDER = '__READBACK_COMMIT__'
PLACEHOLDER_TOKEN = re.compile(r'__[A-Z][A-Z0-9_]*__')

def refuse(why): sys.exit(f'render_preview: {why}')   # explicit checks (not assert): they hold under python -O too

def verified_copy(unit: str) -> str:
    if PLACEHOLDER_TOKEN.search(unit): refuse('the unit holds a placeholder token; it must take no other input')
    if any(l.lstrip().startswith('\\') for l in unit.splitlines()): refuse('psql meta-command in unit')
    return unit

def _render(template: str, placeholder: str, value: str) -> str:
    n = template.count(placeholder)
    if n != 1: refuse(f'the template must hold the placeholder exactly once (found {n})')
    return verified_copy(template.replace(placeholder, value))

def render_bootstrap(template: str) -> str:
    return verified_copy(template)

def render_arm(template: str, commit: str, placeholder: str = ARM_PLACEHOLDER) -> str:
    if not isinstance(commit, str) or not re.fullmatch(r'[0-9a-f]{40}', commit): refuse('the commit must be 40 lowercase hex characters')
    return _render(template, placeholder, commit)

def render_readback(template: str, commit: str) -> str:
    return render_arm(template, commit, READBACK_PLACEHOLDER)

def main(argv):
    if len(argv) == 2 and argv[0] == 'bootstrap':
        data = render_bootstrap((HERE/'bootstrap-owner.sql').read_text('utf-8')).encode('utf-8')
    elif len(argv) == 3 and argv[0] == 'arm':
        data = render_arm((HERE/'arm-demo.sql').read_text('utf-8'), argv[1]).encode('utf-8')
    elif len(argv) == 3 and argv[0] == 'readback':
        data = render_readback((HERE/'readback-preview.sql').read_text('utf-8'), argv[1]).encode('utf-8')
    else:
        refuse('usage: render_preview.py bootstrap <out.sql> | arm <commit> <out.sql> | readback <commit> <out.sql>')
    Path(argv[-1]).write_bytes(data)
    print(sha256(data).hexdigest(), len(data))

if __name__ == '__main__':
    main(sys.argv[1:])
