"""Render the Protected DEV preview units (H-13.5, Lead G-15.1; control H-16.3). Deterministic; never connects; prints sha256 and size in bytes
of the output.
  render_preview.py bootstrap <out.sql>
      bootstrap-owner.sql, a VERIFIED copy, byte for byte: the unit takes no input (H-16.3: it selects the sole eligible sign-in itself, so no
      Owner pick or digest is ever printed, typed or rendered in). Refused, writing nothing, if any argument is given besides the output (an
      Owner digest included), if the unit holds any placeholder token (__NAME__, e.g. the former __OWNER_SUBJECT_SHA256__) or a psql
      meta-command.
  render_preview.py readback <out.sql>
      readback-preview.sql, a verified copy under the same checks. Its summary field pg_control_system_execute_privilege is whether the
      reading role holds EXECUTE on pg_control_system() (has_function_privilege; the function is not called), not a call of it (round 3 NIT-3)."""
import re, sys
from hashlib import sha256
from pathlib import Path
HERE = Path(__file__).resolve().parent
PLACEHOLDER_TOKEN = re.compile(r'__[A-Z][A-Z0-9_]*__')

def refuse(why): sys.exit(f'render_preview: {why}')   # explicit checks (not assert): they hold under python -O too

def verified_copy(unit: str) -> str:
    if PLACEHOLDER_TOKEN.search(unit): refuse('the unit holds a placeholder token; it must take no input')
    if any(l.lstrip().startswith('\\') for l in unit.splitlines()): refuse('psql meta-command in unit')
    return unit

def render_bootstrap(template: str) -> str:
    return verified_copy(template)

def main(argv):
    if len(argv) == 2 and argv[0] == 'bootstrap':
        data = render_bootstrap((HERE/'bootstrap-owner.sql').read_text('utf-8')).encode('utf-8')
    elif len(argv) == 2 and argv[0] == 'readback':
        data = verified_copy((HERE/'readback-preview.sql').read_text('utf-8')).encode('utf-8')
    else:
        refuse('usage: render_preview.py bootstrap <out.sql> | readback <out.sql>')
    Path(argv[-1]).write_bytes(data)
    print(sha256(data).hexdigest(), len(data))

if __name__ == '__main__':
    main(sys.argv[1:])
