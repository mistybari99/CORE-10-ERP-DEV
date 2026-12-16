"""CI sharding pilot aggregator (MC06 fast-pipeline ruling, item 3; Lead 5).

The pilot runs tests/postgres.py as three parts (core, ui, b04; composed by tools/ci_part.py from the file's own statements, the file
itself unchanged), each on its own disposable PostgreSQL. This tool is the trusted
validator that joins them. It fails closed unless:
- every expected part is present exactly once, with no missing, duplicate or unknown part;
- every part reports exit 0;
- every part names the same head SHA, tree, run id, run attempt and manifest digest, and these equal the values passed in;
- every part carries exactly its own receipt keys;
- the server version, image and migration ledger (read back from a migrated database) are identical across parts.
The joined receipt is then checked by tools/b02_gates.validate, the same strict validator as the full suite, so a missing case, a
failed or skipped result, or a changed expected outcome fails exactly as it does today. 'benchmark' then requires the joined receipt to
equal a full-suite receipt of the same run, leaf by leaf, except the named, shape-checked run-variant leaves (RUN_VARIANT). The pilot never replaces the controlling
full-suite b01 gate.

usage:
  ci_shards.py join <dir> <sha> <tree> <run_id> <run_attempt>   writes the joined receipt to stdout
  ci_shards.py compare <joined.json> <full.json>               old/new equivalence on one frozen candidate
  ci_shards.py benchmark <joined.json> <all_dir> <sha> <tree> <run_id> <run_attempt>
                                                               the full-suite part of the same run: identity, exit 0, then compare
  ci_shards.py manifest                                        prints the manifest digest a part records
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PARTS = ('core', 'ui', 'b04')
CHAIN = ('postgres', 'image', 'migrations')             # reported by every part; must be identical across parts
OWN = {'ui': ('ui_slices',), 'b04': ('b04_slices_postgres',)}  # the keys only that part produces; core produces every other key


def manifest_digest():
    """The digest of this validator, the part driver and the suite runner it partitions: a part made under another manifest cannot be joined."""
    h = hashlib.sha256()
    for rel in ('tools/ci_shards.py', 'tools/ci_part.py', 'tests/postgres.py'):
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
        if type(meta.get('exit')) is not int or meta['exit'] != 0:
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


# Run-variant leaves: values that differ between two full-suite runs of one unchanged tree because the run itself makes them (random ids,
# wall-clock times, process ids, digests over run-made rows). Observed by comparing two local full runs of tree 228e7597 (16 Dec): these
# leaves and no others differed. A leaf listed here may differ only if both values have the same shape (uuid, timestamp, sha256 hex or
# integer); a different shape, a missing leaf or any other difference is a real difference. Nothing else is waived.
RUN_VARIANT = (
    'authority_chain.restore_sha256',
    'configuration_engine_postgres.tests.A09.observed.precision_hash.h1',
    'configuration_engine_postgres.tests.A09.observed.precision_hash.h2',
    'configuration_engine_postgres.tests.F06.observed.*.effective_value_ref',
    'configuration_engine_postgres.tests.F06.observed.*.origin_scope_ref',
    'configuration_engine_postgres.tests.F06.observed.*.valid_until',
    'configuration_engine_postgres.tests.F07.observed.*.effective_value_ref',
    'configuration_engine_postgres.tests.F07.observed.*.origin_scope_ref',
    'root_contention[*].holder_pid',
    'root_contention[*].waiter_pid',
)
SHAPES = (('uuid', re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')),
          ('timestamp', re.compile(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$')),
          ('sha256', re.compile(r'^[0-9a-f]{64}$')))


def _shape(value):
    if isinstance(value, int) and not isinstance(value, bool):
        return 'integer'
    if isinstance(value, str):
        return next((name for name, rx in SHAPES if rx.match(value)), None)
    return None


def _pattern(pattern):
    """'*' matches exactly one path segment (a key without '.', '[' or ']'); '[*]' matches one list index."""
    return re.compile('^' + '.'.join(
        re.escape(part).replace(re.escape('[*]'), r'\[[0-9]+\]').replace(re.escape('*'), r'[^.\[\]]+') for part in pattern.split('.')) + '$')


VARIANT_PATTERNS = tuple(_pattern(p) for p in RUN_VARIANT)


def _variant(path):
    return any(rx.match(path) for rx in VARIANT_PATTERNS)


def _leaves(a, b, path, out):
    if isinstance(a, dict) and isinstance(b, dict):
        for key in sorted(set(a) | set(b)):
            sub = f'{path}.{key}' if path else str(key)
            if key not in a or key not in b:
                out['different'].append(sub)
            else:
                _leaves(a[key], b[key], sub, out)
    elif isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        for i, (x, y) in enumerate(zip(a, b)):
            _leaves(x, y, f'{path}[{i}]', out)
    elif type(a) is not type(b) or a != b:  # 1, 1.0 and True are not the same leaf
        same_shape = _shape(a) is not None and _shape(a) == _shape(b)
        out['run_variant' if _variant(path) and same_shape else 'different'].append(path)


def compare(joined, full):
    """Old/new equivalence, leaf by leaf. Returns {'different': [...], 'run_variant': [...]}; equivalent only if 'different' is empty."""
    out = {'different': [], 'run_variant': []}
    _leaves(joined, full, '', out)
    return out


def benchmark(joined, directory, sha, tree, run_id, run_attempt):
    """The old full suite of this same run (part 'all') is held to the same identity as the parts before it is compared."""
    metas = sorted(Path(directory).glob('**/meta-all.json'))
    if len(metas) != 1:
        raise ValueError(f'expected exactly one full-suite part, found {len(metas)}')
    meta = json.loads(metas[0].read_text())
    if meta.get('part') != 'all' or type(meta.get('exit')) is not int or meta['exit'] != 0:
        raise ValueError(f"full suite did not pass (exit {meta.get('exit')!r})")
    want = {'sha': sha, 'tree': tree, 'run_id': str(run_id), 'run_attempt': str(run_attempt), 'manifest': manifest_digest()}
    for field, value in want.items():
        if str(meta.get(field)) != value:
            raise ValueError(f'full suite: {field} {meta.get(field)!r} is not {value!r} (stale or foreign)')
    full = json.loads(metas[0].with_name('receipt-all.json').read_text())
    return compare(joined, full)


def main(argv):
    if argv[:1] == ['manifest'] and len(argv) == 1:
        print(manifest_digest())
    elif argv[:1] == ['join'] and len(argv) == 6:
        print(json.dumps(join(*argv[1:]), indent=2))
    elif argv[:1] == ['compare'] and len(argv) == 3:
        result = compare(json.loads(Path(argv[1]).read_text()), json.loads(Path(argv[2]).read_text()))
        print(json.dumps(dict(result, equivalent=not result['different']), indent=2))
        return 1 if result['different'] else 0
    elif argv[:1] == ['benchmark'] and len(argv) == 7:
        result = benchmark(json.loads(Path(argv[1]).read_text()), *argv[2:])
        print(json.dumps(dict(result, equivalent=not result['different']), indent=2))
        return 1 if result['different'] else 0
    else:
        raise SystemExit(__doc__)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
