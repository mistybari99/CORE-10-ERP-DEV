"""Render the Protected DEV preview units (H-13.5, Lead G-15.1). Deterministic; never connects; prints sha256 and size in bytes of the output.
  render_preview.py bootstrap <owner_subject_sha256> <out.sql>
      bootstrap-owner.sql (the pinned template) with its ONE placeholder replaced by the Owner pick: exactly 64 lowercase hex characters,
      sha256 hex of the UTF-8 text 'CORE10/preview-owner/v1/' followed by the provider user id as text (round 2 S2: never the bare sha256 of
      the id). It is read from the owner_subject_sha256 column of the readback (readback-preview.sql lists the eligible sign-ins only) and
      arrives as a validated workflow input; the subject itself is never in the repository. Refused, writing nothing, unless the pick is well
      formed and the template holds the placeholder exactly once.
  render_preview.py readback <out.sql>
      readback-preview.sql, copied byte for byte. Its summary field pg_control_system_execute_privilege is whether the reading role holds
      EXECUTE on pg_control_system() (has_function_privilege; the function is not called), not a call of it (round 3 NIT-3)."""
import re, sys
from hashlib import sha256
from pathlib import Path
HERE = Path(__file__).resolve().parent
PLACEHOLDER = '__OWNER_SUBJECT_SHA256__'

def refuse(why): sys.exit(f'render_preview: {why}')   # explicit checks (not assert): they hold under python -O too

def render_bootstrap(template: str, digest: str) -> str:
    if not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest): refuse('the owner digest must be 64 lowercase hex characters')
    n = template.count(PLACEHOLDER)
    if n != 1: refuse(f'the template must hold the placeholder exactly once (found {n})')
    unit = template.replace(PLACEHOLDER, digest)
    if any(l.lstrip().startswith('\\') for l in unit.splitlines()): refuse('psql meta-command in unit')
    return unit

def main(argv):
    if len(argv) == 3 and argv[0] == 'bootstrap':
        data = render_bootstrap((HERE/'bootstrap-owner.sql').read_text('utf-8'), argv[1]).encode('utf-8')
    elif len(argv) == 2 and argv[0] == 'readback':
        data = (HERE/'readback-preview.sql').read_bytes()
    else:
        refuse('usage: render_preview.py bootstrap <owner_subject_sha256> <out.sql> | readback <out.sql>')
    Path(argv[-1]).write_bytes(data)
    print(sha256(data).hexdigest(), len(data))

if __name__ == '__main__':
    main(sys.argv[1:])
