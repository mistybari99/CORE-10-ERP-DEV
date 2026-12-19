"""Card #111 static gate: no pinned function may read a pg_catalog relation through a search_path that the temp schema can shadow.

PostgreSQL searches the session's temp schema (pg_temp) for relations and types FIRST unless the search_path names pg_temp itself
(functions and operators are never looked up there). So a function pinned with `SET search_path=pg_catalog` that reads `pg_proc`
unqualified reads a TEMP VIEW named pg_proc if the calling session made one, and any LOGIN role with TEMP (the database default) can.
This test reads the LATEST definition of every function in migrations/ (a later CREATE OR REPLACE wins; a DROP FUNCTION removes it) and
fails when a plpgsql function whose pinned search_path lacks pg_temp names a pg_catalog relation unqualified in its body (comments
and string literals are ignored, except a 'pg_x'::regclass literal, which is resolved through the search_path too). The fix is the one of
107 round 3 and migration 110: `SET search_path=pg_catalog, pg_temp` and pg_catalog.<relation>.

LANGUAGE sql functions have the same exposure but are outside card #111 (plpgsql only). They are held to an exact list instead: the one
known case, org.timezone_known (050, reads pg_timezone_names), found by this scan and reported on #111 for a follow-up card; the list may
not grow, and it must shrink when that function is fixed.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Every table, view and materialized view in pg_catalog (PostgreSQL 16 and 17; read from pg_class with relkind r, v, m, p, f). A name that
# is also a function (pg_config, ...) is only a relation reference when it is not followed by '('.
CATALOG_RELATIONS = frozenset('''
pg_aggregate pg_am pg_amop pg_amproc pg_attrdef pg_attribute pg_auth_members pg_authid pg_available_extension_versions
pg_available_extensions pg_backend_memory_contexts pg_cast pg_class pg_collation pg_config pg_constraint pg_conversion pg_cursors
pg_database pg_db_role_setting pg_default_acl pg_depend pg_description pg_enum pg_event_trigger pg_extension pg_file_settings
pg_foreign_data_wrapper pg_foreign_server pg_foreign_table pg_group pg_hba_file_rules pg_ident_file_mappings pg_index pg_indexes
pg_inherits pg_init_privs pg_language pg_largeobject pg_largeobject_metadata pg_locks pg_matviews pg_namespace pg_opclass pg_operator
pg_opfamily pg_parameter_acl pg_partitioned_table pg_policies pg_policy pg_prepared_statements pg_prepared_xacts pg_proc pg_publication
pg_publication_namespace pg_publication_rel pg_publication_tables pg_range pg_replication_origin pg_replication_origin_status
pg_replication_slots pg_rewrite pg_roles pg_rules pg_seclabel pg_seclabels pg_sequence pg_sequences pg_settings pg_shadow pg_shdepend
pg_shdescription pg_shmem_allocations pg_shseclabel pg_stat_activity pg_stat_all_indexes pg_stat_all_tables pg_stat_archiver
pg_stat_bgwriter pg_stat_checkpointer pg_stat_database pg_stat_database_conflicts pg_stat_gssapi pg_stat_io pg_stat_progress_analyze
pg_stat_progress_basebackup pg_stat_progress_cluster pg_stat_progress_copy pg_stat_progress_create_index pg_stat_progress_vacuum
pg_stat_recovery_prefetch pg_stat_replication pg_stat_replication_slots pg_stat_slru pg_stat_ssl pg_stat_subscription
pg_stat_subscription_stats pg_stat_sys_indexes pg_stat_sys_tables pg_stat_user_functions pg_stat_user_indexes pg_stat_user_tables
pg_stat_wal pg_stat_wal_receiver pg_stat_xact_all_tables pg_stat_xact_sys_tables pg_stat_xact_user_functions pg_stat_xact_user_tables
pg_statio_all_indexes pg_statio_all_sequences pg_statio_all_tables pg_statio_sys_indexes pg_statio_sys_sequences pg_statio_sys_tables
pg_statio_user_indexes pg_statio_user_sequences pg_statio_user_tables pg_statistic pg_statistic_ext pg_statistic_ext_data pg_stats
pg_stats_ext pg_stats_ext_exprs pg_subscription pg_subscription_rel pg_tables pg_tablespace pg_timezone_abbrevs pg_timezone_names
pg_transform pg_trigger pg_ts_config pg_ts_config_map pg_ts_dict pg_ts_parser pg_ts_template pg_type pg_user pg_user_mapping
pg_user_mappings pg_views pg_wait_events
'''.split())

# The seven functions migration 110 re-creates (card #111): their latest definition must pin pg_temp.
CARD_111 = ('pol.authority_barrier_exclusive', 'pol.require_native_publication', 'sas.require_platform_consent_withdrawal',
            'iam.grantable_action_check', 'aud.check_evidence_subject_kind', 'pol.capability_reconciliation', 'pol.valid_attribute_definition')

_NAME = r'(?:"[^"]+"|[A-Za-z_][\w$]*)'
_CREATE = re.compile(r'\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(' + _NAME + r'(?:\s*\.\s*' + _NAME + r')?)\s*\(', re.I)
_DROP = re.compile(r'\bDROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?(' + _NAME + r'(?:\s*\.\s*' + _NAME + r')?)\s*\(', re.I)
_MODES = {'in', 'out', 'inout', 'variadic'}
_MULTIWORD = {'double', 'character', 'timestamp', 'time', 'bit', 'interval'}


def _mask(sql):
    """sql with comments and quoted text blanked (same length, newlines kept), so offsets stay valid. Dollar-quoted bodies are kept:
    function bodies are read from the masked text of the whole file, then masked again on their own."""
    out, i, n = list(sql), 0, len(sql)
    blank = lambda a, b: out.__setitem__(slice(a, b), [c if c == '\n' else ' ' for c in sql[a:b]])
    while i < n:
        if sql.startswith('--', i):
            j = sql.find('\n', i); j = n if j < 0 else j; blank(i, j); i = j
        elif sql.startswith('/*', i):
            j = sql.find('*/', i + 2); j = n if j < 0 else j + 2; blank(i, j); i = j
        elif sql[i] == "'":
            j = i + 1
            while j < n and not (sql[j] == "'" and not sql.startswith("''", j)):
                j += 2 if sql.startswith("''", j) else 1
            blank(i + 1, j); i = j + 1
        elif sql[i] == '$':
            m = re.match(r'\$([A-Za-z_]\w*)?\$', sql[i:])
            if m:
                tag = m.group(0); j = sql.find(tag, i + len(tag)); j = n if j < 0 else j + len(tag); i = j
            else:
                i += 1
        else:
            i += 1
    return ''.join(out)


def _close(text, i):
    depth = 1
    while depth and i < len(text):
        depth += (text[i] == '(') - (text[i] == ')'); i += 1
    return i


def _types(args):
    """Identity key of an argument list: its types only (names, modes and defaults dropped), lower case."""
    parts, depth, cur = [], 0, ''
    for c in args:
        if c == ',' and depth == 0:
            parts.append(cur); cur = ''; continue
        depth += (c in '([') - (c in ')]'); cur += c
    if cur.strip():
        parts.append(cur)
    out = []
    for p in parts:
        p = re.split(r'\s+DEFAULT\s+|\s*=\s*', p.strip(), maxsplit=1, flags=re.I)[0]
        toks = p.split()
        if toks and toks[0].lower() in _MODES:
            toks = toks[1:]
        if len(toks) > 1 and toks[0].lower() not in _MULTIWORD:
            toks = toks[1:]
        out.append(' '.join(toks).lower())
    return ','.join(out)


def _qualified(name):
    name = re.sub(r'\s+', '', name).replace('"', '').lower()
    return name if '.' in name else 'public.' + name


def functions(sql):
    """[(kind, name, types, header, body, language, search_path)] in file order; kind 'create' or 'drop'."""
    masked, out = _mask(sql), []
    events = [(m.start(), 'create', m) for m in _CREATE.finditer(masked)] + [(m.start(), 'drop', m) for m in _DROP.finditer(masked)]
    for _, kind, m in sorted(events, key=lambda e: e[0]):
        end = _close(masked, m.end())
        name, types = _qualified(m.group(1)), _types(sql[m.end():end - 1])
        if kind == 'drop':
            out.append(('drop', name, types, '', '', None, None)); continue
        body_m = re.compile(r'\$([A-Za-z_]\w*)?\$').search(sql, end)
        stop = masked.find(';', end)
        if not body_m or (0 <= stop < body_m.start()):
            continue   # a body in single quotes: none in this repo; it would not be scanned
        tag = body_m.group(0)
        close = sql.find(tag, body_m.end())
        rest_end = masked.find(';', close + len(tag)) if close >= 0 else -1
        header = sql[end:body_m.start()] + ' ' + (sql[close + len(tag):rest_end] if rest_end >= 0 else '')
        lang = re.search(r'\bLANGUAGE\s+([A-Za-z_]+)', header, re.I)
        sp = re.search(r"\bSET\s+search_path\s*(?:=|\bTO\b)\s*((?:'[^']*'|\"[^\"]*\"|[\w$]+)(?:\s*,\s*(?:'[^']*'|\"[^\"]*\"|[\w$]+))*)",
                       _strip_comments(header), re.I)
        path = [x.strip().strip('\'"').lower() for x in sp.group(1).split(',')] if sp else None
        out.append(('create', name, types, header, sql[body_m.end():close], lang.group(1).lower() if lang else None, path))
    return out


def _strip_comments(s):
    return re.sub(r'--[^\n]*|/\*.*?\*/', ' ', s, flags=re.S)


def latest(directory=ROOT / 'migrations'):
    """{(name, types): (migration file, language, search_path, body)} for the definition each function has after the whole chain."""
    state = {}
    for path in sorted(Path(directory).glob('[0-9][0-9][0-9]_*.sql')):
        for kind, name, types, _, body, lang, sp in functions(path.read_text(encoding='utf-8')):
            if kind == 'drop':
                state.pop((name, types), None)
            else:
                state[(name, types)] = (path.name, lang, sp, body)
    return state


_REF = re.compile(r'(?<![\w$."])(' + '|'.join(sorted(CATALOG_RELATIONS, key=len, reverse=True)) + r')\b(?!\s*\()', re.I)
_REGCLASS = re.compile(r"'(?:pg_catalog\.)?(pg_\w+)'\s*::\s*regclass", re.I)


def shadowable_reads(body):
    """The pg_catalog relations body names unqualified (sorted, lower case)."""
    hits = {m.group(1).lower() for m in _REF.finditer(_mask(body))}
    hits |= {m.group(1).lower() for m in _REGCLASS.finditer(_strip_comments(body)) if m.group(1).lower() in CATALOG_RELATIONS
             and not re.search(r"'pg_catalog\.", m.group(0), re.I)}
    return sorted(hits)


# LANGUAGE sql functions with the exposure, known and reported on #111 (follow-up card); exact, so it can neither grow nor go stale.
KNOWN_SQL = ['org.timezone_known(text) [050_business_hierarchy.sql, search_path=pg_catalog] reads pg_timezone_names unqualified']


def violations(state, languages=('plpgsql',)):
    out = []
    for (name, types), (mig, lang, sp, body) in sorted(state.items()):
        if lang not in languages or sp is None or 'pg_temp' in sp:
            continue
        reads = shadowable_reads(body)
        if reads:
            out.append('%s(%s) [%s, search_path=%s] reads %s unqualified' % (name, types, mig, ', '.join(sp), ', '.join(reads)))
    return out


class SearchPathPgTemp(unittest.TestCase):
    def test_no_shadowable_catalog_read(self):
        found = violations(latest())
        self.assertEqual(found, [], 'functions whose search_path lacks pg_temp read pg_catalog relations unqualified (a TEMP view shadows '
                                    'them); pin search_path=pg_catalog, pg_temp and write pg_catalog.<relation>:\n' + '\n'.join(found))

    def test_sql_functions_known_list(self):
        self.assertEqual(violations(latest(), ('sql',)), KNOWN_SQL)

    def test_card_111_functions_pin_pg_temp(self):
        state = latest()
        for fn in CARD_111:
            defs = [(k, v) for k, v in state.items() if k[0] == fn]
            self.assertEqual(len(defs), 1, fn)
            (_, (mig, lang, sp, body)), = defs
            self.assertEqual(lang, 'plpgsql', fn)
            self.assertEqual(sp, ['pg_catalog', 'pg_temp'], fn)
            self.assertEqual(shadowable_reads(body), [], fn)

    def test_scanner_finds_functions(self):
        # no vacuous pass: the chain has hundreds of pinned plpgsql functions and the scanner reads their headers
        state = latest()
        pinned = [v for v in state.values() if v[1] == 'plpgsql' and v[2]]
        self.assertGreater(len(pinned), 300)
        self.assertIn(('iam.grantable_action_check', 'uuid,text'), state)

    def test_detector(self):
        sql = '''
CREATE FUNCTION a.bad() RETURNS int LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RETURN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace); END $$;
CREATE FUNCTION a.ok_qualified() RETURNS int LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RETURN (SELECT count(*) FROM pg_catalog.pg_proc); END $$;
CREATE FUNCTION a.ok_temp(p_x text DEFAULT 'pg_class') RETURNS int LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $f$
BEGIN RETURN (SELECT count(*) FROM pg_class); END $f$;
CREATE FUNCTION a.ok_noise() RETURNS int LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
-- FROM pg_class in a comment
BEGIN PERFORM pg_advisory_xact_lock(1); RAISE NOTICE 'pg_roles %', 'pg_type'; RETURN 1; END $$;
CREATE FUNCTION a.bad_sql() RETURNS bigint LANGUAGE sql SET search_path=pg_catalog AS $$ SELECT count(*) FROM pg_roles $$;
CREATE FUNCTION a.bad_regclass() RETURNS oid LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN RETURN 'pg_class'::regclass; END $$;
CREATE FUNCTION a.later(p_tenant uuid, p_action text) RETURNS int LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RETURN (SELECT count(*) FROM pg_trigger); END $$;
CREATE OR REPLACE FUNCTION a.later(p_tenant uuid, p_action text) RETURNS int LANGUAGE plpgsql SET search_path=pg_catalog, pg_temp AS $$
BEGIN RETURN (SELECT count(*) FROM pg_trigger); END $$;
CREATE FUNCTION a.dropped() RETURNS int LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN RETURN (SELECT count(*) FROM pg_type); END $$;
DROP FUNCTION a.dropped();
CREATE FUNCTION a.unpinned() RETURNS int LANGUAGE plpgsql AS $$ BEGIN RETURN (SELECT count(*) FROM pg_type); END $$;
'''
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            Path(d, '001_x.sql').write_text(sql, encoding='utf-8')
            state = latest(d)
        self.assertEqual(sorted(k[0] for k in state), ['a.bad', 'a.bad_regclass', 'a.bad_sql', 'a.later', 'a.ok_noise', 'a.ok_qualified',
                                                      'a.ok_temp', 'a.unpinned'])
        found = violations(state)
        self.assertEqual([f.split('(')[0] for f in found], ['a.bad', 'a.bad_regclass'], found)
        self.assertEqual([f.split('(')[0] for f in violations(state, ('sql',))], ['a.bad_sql'])
        self.assertIn('reads pg_namespace, pg_proc unqualified', found[0])
        self.assertEqual(state[('a.ok_temp', 'text')][2], ['pg_catalog', 'pg_temp'])


if __name__ == '__main__':
    unittest.main()
