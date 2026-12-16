"""CI sharding pilot aggregator (MC06 fast-pipeline ruling, item 3; Lead 5).

The pilot runs tests/postgres.py as three parts (core, ui, b04), each on its own disposable PostgreSQL. This tool is the trusted
validator that joins them. It fails closed unless:
- every expected part is present exactly once, with no missing, duplicate or unknown part;
- every part reports exit 0;
- every part names the same head SHA, tree, run id, run attempt and manifest digest, and these equal the values passed in;
- every part carries exactly its own receipt keys;
- the server version, image and migration ledger are identical across parts.
The joined receipt is then checked by tools/b02_gates.validate, the same strict validator as the full suite, so a missing case, a
failed or skipped result, or a changed expected outcome fails exactly as it does today. The pilot never replaces the controlling
full-suite b01 gate.

usage:
  ci_shards.py join <dir> <sha> <tree> <run_id> <run_attempt>   writes the joined receipt to stdout
  ci_shards.py compare <joined.json> <full.json>               old/new equivalence on one frozen candidate
  ci_shards.py manifest                                        prints the manifest digest a part records
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PARTS = ('core', 'ui', 'b04')
CHAIN = ('postgres', 'image', 'migrations')             # reported by every part; must be identical across parts
OWN = {'ui': ('ui_slices',), 'b04': ('b04_slices_postgres',)}  # the keys only that part produces; core produces every other key


def manifest_digest():
    """The digest of this validator and of the suite runner it partitions: a part made under another manifest cannot be joined."""
    h = hashlib.sha256()
    for rel in ('tools/ci_shards.py', 'tests/postgres.py'):
        h.update(rel.encode() + b'\0' + (ROOT / rel).read_bytes() + b'\0')
    return h.hexdigest()


def _load(directory):
    parts = {}
    for meta_path in sorted(Path(directory).glob('**/meta-*.json')):
        meta = json.loads(meta_path.read_text())
        if not isinstance(meta, dict) or meta.get('part') not in PARTS:
            raise ValueError(f'unknown or malformed part in {meta_path.name}')
        if meta['part'] in parts:
            raise ValueError(f"duplicate part {meta['part']}")
        receipt_path = meta_path.with_name(f"receipt-{meta['part']}.json")
        receipt = json.loads(receipt_path.read_text()) if receipt_path.is_file() else None
        parts[meta['part']] = (meta, receipt)
    return parts


def join(directory, sha, tree, run_id, run_attempt):
    parts = _load(directory)
    missing = [p for p in PARTS if p not in parts]
    if missing:
        raise ValueError(f'missing part(s) {missing}')
    want = {'sha': sha, 'tree': tree, 'run_id': str(run_id), 'run_attempt': str(run_attempt), 'manifest': manifest_digest()}
    for name in PARTS:
        meta, receipt = parts[name]
        if meta.get('exit') != 0:
            raise ValueError(f"part {name} did not pass (exit {meta.get('exit')!r})")
        for field, value in want.items():
            if str(meta.get(field)) != value:
                raise ValueError(f'part {name}: {field} {meta.get(field)!r} is not {value!r} (stale or foreign part)')
        if not isinstance(receipt, dict):
            raise ValueError(f'part {name}: no receipt object')
    core = parts['core'][1]
    for name, keys in OWN.items():
        receipt = parts[name][1]
        if set(receipt) != set(keys) | set(CHAIN):
            raise ValueError(f'part {name}: receipt keys {sorted(receipt)} are not {sorted(set(keys) | set(CHAIN))}')
        for key in CHAIN:
            if receipt[key] != core.get(key):
                raise ValueError(f'part {name}: {key} differs from core')
        if any(key in core for key in keys):
            raise ValueError(f'part core also produced {name} keys')
    joined = dict(core)
    for name, keys in OWN.items():
        joined.update({key: parts[name][1][key] for key in keys})
    sys.path.insert(0, str(ROOT / 'tools'))
    import b02_gates
    b02_gates.validate(joined)
    return joined


def compare(joined, full):
    """Old/new equivalence: the same key set and, key by key, the same value. Every difference is listed; none is waived here."""
    diffs = sorted(set(joined) ^ set(full))
    diffs += [k for k in sorted(set(joined) & set(full)) if joined[k] != full[k]]
    return diffs


def main(argv):
    if argv[:1] == ['manifest'] and len(argv) == 1:
        print(manifest_digest())
    elif argv[:1] == ['join'] and len(argv) == 6:
        print(json.dumps(join(*argv[1:]), indent=2))
    elif argv[:1] == ['compare'] and len(argv) == 3:
        diffs = compare(json.loads(Path(argv[1]).read_text()), json.loads(Path(argv[2]).read_text()))
        print(json.dumps({'equivalent': not diffs, 'differing_keys': diffs}, indent=2))
        return 1 if diffs else 0
    else:
        raise SystemExit(__doc__)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
