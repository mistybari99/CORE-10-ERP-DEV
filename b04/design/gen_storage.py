#!/usr/bin/env python3
"""B04 pre-build storage generator (D-19). Reads the locked Master table and command designs (R02 01/02 candidates, pinned hashes, kept
outside the repository) and emits, for one slice:
  migrations/<NNN>_b04_<name>.sql   the slice migration (tables, keys, FKs, RLS, append-only, HELD stubs, K-1 rows)
  b04/design/<slice>.json            the spec the slice suite checks the database against
Every table is physically HELD (<t>_unadmitted CHECK (false), no write policy, no INSERT grant): the pre-build admits no producer.
Forward links (target in a later package): an optional column is a CLOSED_OPTIONAL_LINK (CHECK (col IS NULL), no FK); a required column
keeps the Master's NOT NULL and gets no FK, its table being HELD (MC04 Q-4 recommended reading, D-20). Typed polymorphic references
(<x>_ref + <x>_ref_kind, or 'typed') get no FK (D-21).
Usage: gen_storage.py <slice> <NNN> <name> <catalog.json> <master dir> <holds.json> [migration out dir, default migrations/]"""
import json, re, sys, hashlib, collections
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sl, num, name, catalog, master, holds = sys.argv[1:7]
cat = json.loads(Path(catalog).read_text())
T = {t['table']: t['definition'] for t in json.loads((Path(master) / 'tables.json').read_text())['tables']}
C = {c['command']: c for c in json.loads((Path(master) / 'commands.json').read_text())['commands']}
H = json.loads(Path(holds).read_text())
spec_in = H['slices'][sl]
tables = spec_in['tables']
PKG_LATER = set(H['forward_targets'])            # tables owned by a later package
BUILT_B04 = set(H['built_b04'])                  # B04 tables built by an earlier B04 slice
uniques = {k: [tuple(u) for u in v] for k, v in cat['uniques'].items()}
# D-30 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211): an optional b04/design/writers/<slice>.json names the commands of the slice that get a
# real writer (hand-written in b04/design/writers/<slice>.sql, appended verbatim). A produced table loses <t>_unadmitted and gets the producer
# guard (only c10_definer, i.e. a SECURITY DEFINER writer, inserts), the definer INSERT grant and policy; the command gets no stub, a K-1
# SUPPORTED row and a K-5 work class. Everything else of the slice stays HELD exactly as before.
WFILE = ROOT / 'b04' / 'design' / 'writers' / f'{sl}.json'
WR = json.loads(WFILE.read_text()) if WFILE.exists() else {'commands': {}}
BUILT = WR['commands']
PRODUCED = {t: ' / '.join(sorted(c for c, v in BUILT.items() if t in v['produces'])) for v0 in BUILT.values() for t in v0['produces']}


def ident(*parts):
    s = '_'.join(parts)
    return s if len(s) <= 63 else s[:54] + '_' + hashlib.sha1(s.encode()).hexdigest()[:8]


def columns(d):
    """[(name, sql_type, required, checks[], typed)] from either Master format."""
    out = []
    if 'columns' in d and False: pass
    if 'columns' in d:
        for c in d['columns']:
            v = c.get('validation', {}) or {}
            ty = c['sql_type']; n = c['name']; ch = []
            if 'enum' in v: ch.append(f"{n} IN ({', '.join(q(x) for x in v['enum'])})")
            if ty == 'text':
                if 'pattern' in v: ch.append(f"{n} COLLATE \"C\" ~ {q(v['pattern'])}")
                lo, hi = v.get('minLength'), v.get('maxLength')
                if lo is not None and hi is not None: ch.append(f"char_length({n}) BETWEEN {lo} AND {hi}")
                elif hi is not None: ch.append(f"char_length({n}) <= {hi}")
                elif lo is not None: ch.append(f"char_length({n}) >= {lo}")
            if ty.startswith('char(') and 'pattern' in v: ch.append(f"{n} COLLATE \"C\" ~ {q(v['pattern'])}")
            if ty.startswith('numeric') and 'pattern' in v and v['pattern'].startswith('^(0|[1-9]'): ch.append(f"{n} >= 0")
            if 'minimum' in v: ch.append(f"{n} >= {v['minimum']}")
            if 'maximum' in v: ch.append(f"{n} <= {v['maximum']}")
            if 'exclusiveMinimum' in v: ch.append(f"{n} > {v['exclusiveMinimum']}")
            if ty in ('timestamptz', 'date'): ch.append(f"isfinite({n})")
            out.append((n, ty, bool(c.get('required')), ch, False))
    else:
        for n, s in d['fields'].items():
            w = s.split(); ty = w[0]; ch = []
            m = re.match(r'enum\((.*)\)$', ty)
            if m: ty = 'text'; ch.append(f"{n} IN ({', '.join(q(x) for x in m.group(1).split(','))})")
            if ty == 'sha256': ty = 'char(64)'
            if ty == 'char(64)': ch.append(f"{n} COLLATE \"C\" ~ '^[0-9a-f]{{64}}$'")
            if ty == 'char(3)': ch.append(f"{n} COLLATE \"C\" ~ '^[A-Z]{{3}}$'")
            if ty in ('timestamptz', 'date'): ch.append(f"isfinite({n})")
            if n == 'version' and ty == 'bigint': ch.append('version >= 0')
            out.append((n, ty, 'required' in w, ch, 'typed' in w))
    return out


def q(s): return "'" + str(s).replace("'", "''") + "'"


def fks(d):
    if 'columns' in d:
        return [(f['columns'], f['target'], f.get('target_columns') or (['tenant_id', 'id'] if len(f['columns']) == 2 else ['id'])) for f in d.get('foreign_keys', [])]
    return [(f['columns'], f['target'], f.get('target_columns') or ['tenant_id', 'id']) for f in d.get('normalized_fk_design', [])]


def ukeys(d):
    ks = d.get('candidate_unique_keys') or [i['columns'] for i in d.get('indexes', []) if i.get('unique')] or []
    return [list(k) for k in ks]


sql, spec = [], {'slice': sl, 'migration': num, 'tables': {}, 'commands': {}, 'no_route': {}, 'built': {}}
schemas = sorted({t.split('.')[0] for t in tables} - set(cat['schemas']) - {x.split('.')[0] for s_ in list(H['slices'])[:list(H['slices']).index(sl)] for x in H['slices'][s_]['tables']})
sql.append(f"-- B04 pre-build slice {sl} (provisional number {num}; branch b04/workspace; NOT admitted, delivered through b04/handoff/{sl}). The Lead\n"
           f"-- assigns the final number. GENERATED by b04/design/gen_storage.py from the locked Master table / command designs (D-19); do not edit by hand.\n"
           f"-- Every table is storage only and physically HELD; every command is a HELD stub (K-1 HELD, no K-5), except a Master held contract under\n"
           f"-- 07E35R DENY_NO_BUILD, which gets no route and no grant at all (MC04 combined ruling 2026-12-11 A5, D-26). See b04/design/{sl}.json.\n")
need = [t for t in tables]
sql.append("DO $$ BEGIN\n    IF to_regprocedure('api._require_bound_subject(text)') IS NULL OR to_regclass('fin.journal') IS NULL THEN\n"
           f"        RAISE EXCEPTION '{num} requires 001-{int(num) - 1:03d}' USING ERRCODE='55000'; END IF;\n"
           + ''.join(f"    IF to_regclass('{t}') IS NOT NULL THEN RAISE EXCEPTION '{num} expects no {t} before it' USING ERRCODE='55000'; END IF;\n" for t in tables)
           + "END $$;\n")
for s in schemas:
    sql.append(f"CREATE SCHEMA {s};\nREVOKE ALL ON SCHEMA {s} FROM PUBLIC;\nGRANT USAGE ON SCHEMA {s} TO c10_definer;\n")

order = list(H['slices'])
made = set(BUILT_B04) | {x for s_ in order[:order.index(sl)] for x in H['slices'][s_]['tables']}
for t in tables:
    d = T[t]; sch, tn = t.split('.')
    cols = columns(d); cnames = [c[0] for c in cols]
    ts = {'columns': cnames, 'fks': [], 'closed_links': [], 'forward_required': [], 'typed_no_fk': [], 'uniques': [], 'not_null': [c[0] for c in cols if c[2]]}
    lines = []
    for n, ty, req, ch, typed in cols:
        dd = f"    {n} {ty}"
        if n == 'id': dd += ' PRIMARY KEY'
        elif req: dd += ' NOT NULL'
        if n == 'tenant_id': dd += ' REFERENCES sas.tenant(id) ON DELETE RESTRICT'
        for i, c in enumerate(ch):
            dd += f" CONSTRAINT {ident(tn, n, 'check' + (str(i) if i else ''))} CHECK ({c})"
        lines.append(dd)
        if typed: ts['typed_no_fk'].append(n)
    for c in cnames:
        if (c == 'variant_id' or c.endswith('_variant_id')) and t != 'mdm.item_variant':
            lines.append(f"    CONSTRAINT {ident(tn, c, 'c032')} CHECK ({c} IS NULL)"); ts['closed_links'].append([c, 'C032 variant NULL-only'])
        if (c == 'lot_id' or c.endswith('_lot_id')) and c not in ts['not_null']:
            lines.append(f"    CONSTRAINT {ident(tn, c, 'c029')} CHECK ({c} IS NULL)"); ts['closed_links'].append([c, 'C029 lot NULL-only'])
    ex = H.get('extra', {}).get(t)
    if ex:
        for k, c in ex['checks'].items(): lines.append(f"    CONSTRAINT {ident(tn, k)} CHECK ({c})")
        ts['extra'] = ex
    if 'created_at' in cnames and 'updated_at' in cnames:
        lines.append(f"    CONSTRAINT {ident(tn, 'updated_after_created')} CHECK (updated_at >= created_at)")
    if t in PRODUCED:
        lines.append(f"    -- producer: the B04 {sl} writer of {PRODUCED[t]} only (D-30; guard trigger below)")
        ts['produced_by'] = PRODUCED[t]
    else:
        lines.append(f"    -- HELD storage, no producer admitted: {H['table_hold'].get(t, spec_in['hold'])}")
        lines.append(f"    CONSTRAINT {ident(tn, 'unadmitted')} CHECK (false)")
    ulist = []
    if 'tenant_id' in cnames: ulist.append(['tenant_id', 'id'])
    for k in ukeys(d):
        if k not in ulist and k != ['id'] and all(x in cnames for x in k): ulist.append(k)
    for i, k in enumerate(ulist):
        cn = ident(tn, 'key' + (str(i) if i else ''))
        nn = '' if all(x in ts['not_null'] or x == 'id' for x in k) else ' NULLS NOT DISTINCT'
        lines.append(f"    CONSTRAINT {cn} UNIQUE{nn} ({', '.join(k)})"); ts['uniques'].append(k)
    idx = []
    for cols_, tg, tcols in fks(d):
        if cols_ == ['tenant_id'] and tg == 'sas.tenant': continue
        data = [c for c in cols_ if c != 'tenant_id']
        if tg in PKG_LATER:
            for c in data:
                req = c in ts['not_null']
                if req: ts['forward_required'].append([c, tg])
                else:
                    lines.append(f"    CONSTRAINT {ident(tn, c, 'closed')} CHECK ({c} IS NULL)"); ts['closed_links'].append([c, tg])
            continue
        if any(c in ts['typed_no_fk'] for c in data): continue
        if tg not in made and tg not in tables and tg not in uniques:
            sys.exit(f'{t}.{cols_} -> {tg}: target neither built nor in this slice nor a later package')
        if tg in uniques and tuple(tcols) not in uniques[tg]:
            sys.exit(f'{t}.{cols_} -> {tg}{tcols}: target has no such unique key')
        if tg in tables and tables.index(tg) > tables.index(t) and tg != t:
            sys.exit(f'{t} -> {tg}: reorder the slice so the target comes first')
        fn = ident(tn, '_'.join(data), 'fkey')
        lines.append(f"    CONSTRAINT {fn} FOREIGN KEY ({', '.join(cols_)}) REFERENCES {tg}({', '.join(tcols)}) ON DELETE RESTRICT")
        ts['fks'].append({'name': fn, 'columns': cols_, 'target': tg, 'target_columns': tcols})
        if not any(u[:len(cols_)] == cols_ for u in ulist): idx.append(cols_)
    sql.append(f"-- ---------------------------------------------------------------- {t} ({d.get('aggregate') or d.get('domain', '')})\nCREATE TABLE {t} (\n" + ',\n'.join(lines) + "\n);")
    for k in dict.fromkeys(tuple(x) for x in idx):   # first-seen order: deterministic output
        sql.append(f"CREATE INDEX {ident(tn, *[c for c in k if c != 'tenant_id'], 'idx')} ON {t}({', '.join(k)});")
    sql.append(f"CREATE TRIGGER {ident('preserve_b04', tn, 'history')} BEFORE UPDATE OR DELETE OR TRUNCATE ON {t} FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();\n"
               f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\nREVOKE ALL ON {t} FROM PUBLIC;\nGRANT SELECT ON {t} TO c10_definer;\n"
               + (f"CREATE POLICY c10_definer_select ON {t} FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());\n" if 'tenant_id' in cnames else ''))
    smp = {}
    for n, ty, req, ch, typed in cols:
        enum = next((c for c in ch if ' IN (' in c), None)
        if n == 'id': v = '$id'
        elif enum: v = enum.split(' IN (', 1)[1].split(',')[0].rstrip(')')
        elif ty == 'uuid': v = 'gen_random_uuid()'
        elif ty == 'char(64)': v = "repeat('a', 64)"
        elif ty == 'char(3)': v = "'XTS'"
        elif ty.startswith('numeric'): v = '1'
        elif ty == 'bigint': v = '0' if n != 'version' else '1'
        elif ty == 'timestamptz': v = 'now()'
        elif ty == 'date': v = 'current_date'
        elif ty == 'boolean': v = 'true'
        elif ty == 'jsonb': v = "'{}'::jsonb"
        else:
            pat = next((c.split(' ~ ', 1)[1][1:-1].replace("''", "'") for c in ch if ' ~ ' in c), None)
            cands = ['synthetic', 'XTS', 'SYNTHETIC', 'synthetic-1', '1', 'a' * 64, 'x']
            v = q(next((x for x in cands if pat is None or re.search(pat, x)), 'synthetic'))
        smp[n] = v
    for c, _ in ts['closed_links']: smp[c] = 'NULL'
    ts['sample'] = smp
    spec['tables'][t] = ts; made.add(t)

# D-30 producer guards: one trigger function per schema of the produced tables
gfns = []
for gs in sorted({t.split('.')[0] for t in PRODUCED}):
    gf = f"{gs}.guard_b04_{sl.lower()}_insert"; gfns.append(gf)
    sql.append(f"CREATE FUNCTION {gf}() RETURNS trigger\nLANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$\nBEGIN\n"
               f"    IF current_user <> 'c10_definer' THEN\n        RAISE EXCEPTION 'HELD: %.% is produced only by its B04 {sl} writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;\n"
               f"    RETURN NEW;\nEND $$;\nREVOKE ALL ON FUNCTION {gf}() FROM PUBLIC;")
    for t in [x for x in tables if x in PRODUCED and x.startswith(gs + '.')]:
        sql.append(f"CREATE TRIGGER guard_b04_producer BEFORE INSERT ON {t} FOR EACH ROW EXECUTE FUNCTION {gf}();\n"
                   f"GRANT INSERT ON {t} TO c10_definer;\n"
                   f"CREATE POLICY c10_definer_insert ON {t} FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());")

# HELD command stubs
fns = []
routed = [c for c in spec_in['commands'] if H['commands'][c]['category'] != 'NOROUTE']
for cmd in spec_in['commands']:
    h = H['commands'][cmd]; fn = re.sub(r'(?<!^)(?=[A-Z])', '_', cmd).lower().replace('f_e_f_o', 'fefo').replace('r_f_q', 'rfq').replace('f_x', 'fx')
    msg = f"HELD: {h['code']}: {h['why']}; re-entry {h['reentry']}"
    if cmd in BUILT:
        spec['built'][cmd] = {'fn': fn, 'kind': h['kind'], 'work_class': BUILT[cmd]['work_class'], 'produces': BUILT[cmd]['produces']}
        continue
    if h['category'] == 'NOROUTE':
        sql.append(f"-- {cmd}: no route, no grant, no K-1 row ({msg})")
        spec['no_route'][cmd] = {'fn': fn, 'reason': msg}
        continue
    sql.append(f"CREATE FUNCTION api.{fn}(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)\n"
               f"RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)\n"
               f"LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$\nBEGIN\n"
               f"    PERFORM set_config('c10.aud_tenant', '', true);\n    PERFORM api._require_bound_subject(p_subject);\n"
               f"    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL\n"
               f"       OR p_idempotency_key COLLATE \"C\" !~ '^[A-Za-z0-9_.:/-]{{1,160}}$' THEN\n"
               f"        RAISE EXCEPTION '{fn}_request_invalid' USING ERRCODE='23514'; END IF;\n"
               f"    RAISE EXCEPTION {q(msg)} USING ERRCODE='55000';\nEND $$;")
    fns.append(fn)
    spec['commands'][cmd] = {'fn': fn, 'kind': h['kind'], 'message': '55000:' + msg}
if BUILT:
    unknown = set(BUILT) - set(spec['built'])
    if unknown: sys.exit(f'writers/{sl}.json names commands not routed in this slice: {sorted(unknown)}')
    sql.append(f"-- ---------------------------------------------------------------- {sl} writers (D-30): b04/design/writers/{WR['sql']}\n"
               + (ROOT / 'b04' / 'design' / 'writers' / WR['sql']).read_text().rstrip('\n'))
state_of = lambda c: 'SUPPORTED' if c in spec['built'] else 'HELD'
kind_of = lambda c: (spec['built'].get(c) or spec['commands'][c])['kind']
fn_of = lambda c: (spec['built'].get(c) or spec['commands'][c])['fn']
if routed:
    sql.append("INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES\n"
               + ',\n'.join(f"    ({q(c)},{q(kind_of(c))},{q(fn_of(c))},{q(num)},'{state_of(c)}',false)" for c in routed) + ';')
    if spec['built']:
        sql.append("INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES\n"
                   + ',\n'.join(f"    ({q(c)},{q(b['work_class'])},'{{{b['fn']}}}',{q(num)},{q(BUILT[c]['rationale'])})" for c, b in spec['built'].items()) + ';')
    sql.append("DO $$ DECLARE r record; BEGIN\n    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace\n"
               f"             WHERE n.nspname='api' AND p.proname IN ({', '.join(q(f) for f in fns + [b['fn'] for b in spec['built'].values()])}) LOOP\n"
               "        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);\n        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);\n"
               "        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);\n        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);\n"
               "    END LOOP;\nEND $$;")
spec['schemas_created'] = schemas
spec['fk_count'] = sum(len(v['fks']) for v in spec['tables'].values()) + sum(1 for v in spec['tables'].values() if 'tenant_id' in v['columns'])
(Path(sys.argv[7] if len(sys.argv) > 7 else ROOT / 'migrations') / f'{num}_b04_{name}.sql').write_text('\n'.join(sql) + '\n')
(ROOT / 'b04' / 'design' / f'{sl}.json').write_text(json.dumps(spec, indent=1) + '\n')
print(sl, num, len(tables), 'tables', len(routed), 'routed commands', len(spec['no_route']), 'no route', 'fk', spec['fk_count'], 'schemas', schemas)
