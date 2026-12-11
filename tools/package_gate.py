#!/usr/bin/env python3
"""CORE 10 package gate: one lock on every package door (admission and exit), B03 to B12.

Owner instruction 2026-12-07 (recorded verbatim by the Lead; sha256 e98ca6e21dd2e7d971dc178bee80823f8759bfb96cd32cbf9b68f981123eddf0):
  "প্রতিটা প্যাকেজের দরজায় একই মূল তালা চাই। এটা মাস্টার থেকেই বানাবে, নতুন রোডম্যাপ নয়। ... তালা শুধু দেখবে "সিদ্ধান্ত আছে কি না";
   কারণসহ পিছিয়ে রাখা record হলে পাস করবে। ... এটা শুধু check বানানো; কোনো প্যাকেজ admission নয়।"

WHAT IT READS
  Master    an extract of the pinned Master sources, embedded below (MASTER_EXTRACT, pinned by MASTER_EXTRACT_SHA256): the build DAG
            (04_CURRENT_BUILD_DAG_AND_AUTHORIZATION.json), the cross-package foreign keys of the table design, the command design (every
            routed action is a designed command), the 32 workflow contracts, the 25 Definition-of-Done clauses, the held-contract routing and
            the forward-edge (FE) rows of the Lane C register. `verify-extract` re-derives it from the source files and checks every pin.
  Repo      everything else at the CURRENT COMMIT (git HEAD, never the working tree): governance/<package>.json of the package and of its
            predecessors (their 'package_gate' and 'downstream_admission_preconditions' sections), the tables created by migrations/*.sql,
            the schedules declared in product files (workflows in any YAML form, cron trigger lists, pg_cron/node-cron jobs, CronJobs;
            tests, docs and governance excluded) and the evidence files named by an exit record.

ADMISSION <pkg> fails when (Owner items 1-7):
  A1 a predecessor (DAG depends_on) has no exit receipt: package_exit is not true, or package_gate.exit_receipt has no commit that is
     the current commit or an ancestor of it, or evidence that is not a file at HEAD (or a Drive receipt link), or the predecessor's
     own EXIT check (below) does not pass at the current commit, or the receipt is not one of the pinned legacy technical exits of the
     MC04 final ruling 2026-12-11 transition rule (LEGACY_TECHNICAL_EXITS: B02 as it is; B03 labelled LEGACY_SCOPED_TECHNICAL_EXIT,
     synthetic_complete false, UI_CATCHUP_OPEN, with a predecessor_bridge that this admission acknowledges in
     package_gate.admission.predecessor_transition; each pin admits only its named successor: B02 -> B03, B03 -> B04); any other
     predecessor fails until a current-policy final exit gate exists;
  A2 a table of this package has a foreign key to a table of an EARLIER package that no migration has created, and no decision.
     Comments, strings and function bodies create nothing; DROP TABLE, ALTER TABLE .. RENAME TO / SET SCHEMA and DROP SCHEMA remove
     tables wherever they appear, ALTER SCHEMA .. RENAME removes its schema's tables; a CREATE TABLE or a removal the parser cannot
     read exactly (quoted, unqualified, built by format()/||, DROP OWNED), a SELECT .. INTO, a CREATE inside a body, any table
     removal inside a function or DO body (a function runs when called, not where defined), a top-level string that is a DROP/ALTER
     statement (handed to an EXECUTE helper; COMMENT texts and RAISE messages are prose), a psql meta-command such as backslash-gexec or backslash-i,
     and a file name the migration chain refuses are findings (fail closed); a migration that is not UTF-8 is a tool error;
  A3 a foreign key goes to a LATER (or unrouted) package's table that does not exist yet, and neither the Lane C register (an FE row
     whose disposition is in its accepted form, e.g. "CLOSED_OPTIONAL_LINK APPROVED C10-DEC-nnnn", and a HELD one with a real
     re-entry) nor the admission record holds a
     disposition. Only a register snapshot equal to the pinned Lane C register (REGISTER_SNAPSHOT_SHA256) is read;
  A4 a record of the carried list (downstream_admission_preconditions items due at or before this package) has no state. The
     list of every ancestor package (depends_on, transitively) is always read, and a record listed more than once (in one list or
     several files) is due at its EARLIEST due point; a successor copy that drops any of its records
     or changes its due package fails (DAP-R2); a due point naming no package is due now; a list section or key the gate does not know
     is a tool error, so no record is skipped;
  A5 the exit-gate parts, the DoD clauses or the command test list are not prepared in advance (a test list is a non-empty list of
     real names: no placeholder, no empty or one-letter name);
  A6 there is no Owner approval Decision ID: a C10-DEC-nnnn ID, or exactly a registered Owner standing decision ID (STANDING_DECISIONS)
     whose standing record is unaltered at the current commit (digest of its owner_verbatim text and of the whole record) and that the
     admission's owner_decision_verification binds: decision_id the same ID, verified_by "MC04", ruling a Drive file link
     (https://drive.google.com/file/d/<id>/view), scope exactly "<pkg> synthetic package admission";
  A7 a mandatory rule is not ON (security, tenant isolation, truthful accounting, synthetic only, external connections off, no unauthorized
     schedule), or a product file at the current commit declares a schedule (judged by file kind: workflow YAML, SQL code outside
     comments, JS/TS/Python/shell code, YAML/JSON/TOML config) that no Owner decision authorizes.
EXIT <pkg> fails when:
  E1 a part of the exit gate has no evidence in the current commit (each named file exists at HEAD; the evidence commit is HEAD or an
     ancestor of it);
  E2 a workflow that spans this package and a later one has no record in the fixed form (see DECISIONS); free text such as
     "PARTIAL: B03 adds the rest" is no record;
  E3 a HELD item has no record in the fixed form in package_gate.exit.held_reentry (HELD or DEFERRED_WITH_REASON need a reason and
     a re-entry condition). Items: every string or object
     in a list under a key containing 'held', every object with HELD or স্থগিত in one of its own text fields, every other text with
     HELD or স্থগিত (keyed by its path; list positions carry the element's id, so duplicates never collapse), the DAG held contracts,
     and this package's HELD rows of the Lane C register, which is read only when it equals the pinned register (B02 must carry it).
     Not read for HELD items: the register snapshot itself and the gate's own records (package_gate.admission/exit/exit_receipt).

DECISIONS (Owner decision 2026-12-07, paste-ready C10-DEC-0016). The gate reads no free text. Every record it decides on is an
object whose "state" is exactly one of APPROVED, CLOSED, HELD, DEFERRED_WITH_REASON. APPROVED and CLOSED carry "evidence" (a filled text
or a list of filled texts); HELD and DEFERRED_WITH_REASON carry "reason" and "re_entry" (filled texts); any record may also carry
"evidence" and a "decision_id" (C10-DEC-nnnn). Any other state, any other field, a text instead of an object, or an empty field
blocks. The gate checks that the fields are there and filled (not empty, not exactly a placeholder value such as n/a, TBD, পরে); what they say is MC04's review. Malformed governance (a governance file
or section of the wrong shape, nested too deep, not UTF-8) is a tool error (exit 2), never a crash and never a pass. Free text is still
read only where it can add work, never where it could pass: HELD and স্থগিত words anywhere in governance make more HELD items (E3),
and a carried record's due point is the first package its "needed_before" names, or now when it names none (A4).

RECORD SHAPE (governance/<pkg>.json; nothing here creates it):
  "package_gate": {
    "admission": {"owner_decision_id": "C10-DEC-nnnn" or a registered standing ID,
                  "owner_decision_verification": {"decision_id": "<the standing ID>", "verified_by": "MC04",
                                                  "ruling": "https://drive.google.com/file/d/<id>/view", "scope": "<pkg> synthetic package admission"},
                  "earlier_table_decisions": {"<schema.table>": <decision>},
                  "forward_fk_dispositions": {"<src.table>.<cols>-><target.table>": <decision>},
                  "carried_records": {"<record key>": <decision>},
                  "exit_gate_plan": {"<pkg>-EG-nn": {"tests": ["..."]}},
                  "dod_plan": {"<DoD id>": <decision>},
                  "command_tests": {"<Action>": ["..."]},
                  "mandatory_controls": {"SECURITY": "ON", ...},
                  "authorized_schedules": {"<workflow file>": "C10-DEC-nnnn"}},
    "exit": {"exit_gate_evidence": {"<pkg>-EG-nn": {"evidence": ["<path at HEAD>"], "commit": "<sha>"}},
             "workflows": {"<WF-ID>": <decision>},
             "held_reentry": {"<held key>": <decision>}},
    "exit_receipt": {"commit": "<sha>", "evidence": ["..."]}}
  <decision> = {"state": "APPROVED|CLOSED", "evidence": "..." or ["..."], "decision_id"?: "C10-DEC-nnnn"}
             or {"state": "HELD|DEFERRED_WITH_REASON", "reason": "...", "re_entry": "...", "evidence"?: ..., "decision_id"?: ...}

USAGE
  python3 tools/package_gate.py admission B03        report; exit 0 PASS, 1 BLOCKED, 2 tool error
  python3 tools/package_gate.py exit B02             report; exit 0 PASS, 1 BLOCKED, 2 tool error
  python3 tools/package_gate.py show B02:exit B03:admission   the same reports; exit 0 whatever the verdict (CI demonstration)
  python3 tools/package_gate.py self-test            synthetic cases for every check; exit 0 only if all pass
  python3 tools/package_gate.py verify-extract --master DIR --lane-c FILE
  python3 tools/package_gate.py dump-extract
It writes nothing, admits nothing and changes no file.
"""
import csv
import hashlib
import io
import json
import re
import subprocess
import sys
from pathlib import Path

PACKAGES = ['B%02d' % i for i in range(13)]
ORDER = {p: i for i, p in enumerate(PACKAGES)}
DECISION_ID = re.compile(r'C10-DEC-\d{4}')
# A6 only (MC04 B02 exit ruling 2026-12-08, Part C A6): an Owner STANDING decision is accepted as the admission Decision ID only when it is
# one of these exact IDs, its standing record is present unaltered (sha256 of the UTF-8 owner_verbatim text, whose first 12 hex digits end
# the ID; and sha256 of the whole record as canonical JSON, sort_keys, no spaces, so the Lead's written application of the instruction is
# bound too) and the admission carries an MC04 verification bound to that ID and to this package's synthetic admission scope. Nothing else
# changes: legacy C10-DEC-nnnn IDs are accepted as before; record decision_id fields and schedule authorization (A7) take C10-DEC-nnnn only.
STANDING_DECISIONS = {
    'C10-OWNER-STANDING-2026-12-08-70361b8e188f': {
        'file': 'governance/B02.json', 'path': ('foundation_closure_register', 'owner_standing_instruction_2026_12_08'),
        'owner_verbatim_sha256': '70361b8e188f2b995872e9fe372153c0dbc0b346cea9ae03d18388f5e11d74cd',
        'record_sha256': '97dcdf4bf7ad5e89435124537118318eed3da100ce01d8fce06798f408d456e0'}}
# A1 only (MC04 final ruling 2026-12-11, MC04-FINAL-B03EXIT-B04-20261211, section 0 transition rule; versioned, closed list). package_exit
# and package_gate.exit_receipt keep the meaning they always had in this gate: the TECHNICAL exit gate (EXIT E1-E3 below) for the scope
# admitted then. Under CR-OWNER-SYNTHETIC-COMPLETE-20261211 that is not the current-policy final exit (real synthetic positives, all due
# screens, protected preview evidence), which no gate checks yet. So a predecessor's receipt is accepted only as one of these pinned
# legacy technical exits: sha256 of the receipt as canonical JSON (snapshot_digest), so receipt history is immutable and successors are
# appended elsewhere; each pin names the one successor it may admit. B02's receipt predates the rule and is pinned as it is (unlabelled). B03's must carry the labels below and a
# predecessor_bridge naming the admitted successor and its catch-up obligations, and that successor's admission must acknowledge them
# (package_gate.admission.predecessor_transition). No other package may use this grandfathered transition; any other predecessor fails A1
# until a current-policy final exit gate exists.
LEGACY_SCOPE = 'LEGACY_SCOPED_TECHNICAL_EXIT'
LEGACY_TRANSITION_RULING = 'https://drive.google.com/file/d/1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI/view'
LEGACY_LABELS = {'exit_scope': LEGACY_SCOPE, 'synthetic_complete': False, 'ui_catchup': 'UI_CATCHUP_OPEN', 'transition_ruling': LEGACY_TRANSITION_RULING}
LEGACY_TECHNICAL_EXITS = {
    'B02': {'receipt_sha256': '68cc354bb1d86c5ac29de903f69b2c0637571229908e3a8de082e5d5c666865b', 'labelled': False, 'successor': 'B03'},
    'B03': {'receipt_sha256': 'd40067e8920260cb36c9d9c174379440e672a4aae363cd4aece5dde5c4700d9a', 'labelled': True, 'successor': 'B04'},
}
STANDING_ID = re.compile(r'C10-OWNER-STANDING-(\d{4}-\d{2}-\d{2})-([0-9a-f]{12})')
MC04_RULING = re.compile(r'https://drive\.google\.com/file/d/(?=[A-Za-z0-9_-]*[A-Za-z0-9][A-Za-z0-9_-]*[A-Za-z0-9])[A-Za-z0-9_-]{20,}/view')
# The gate checks the link's form, not that the Drive file is MC04's ruling: as with a C10-DEC ID, MC04's own readback is the check.
COMMIT = re.compile(r'[0-9a-f]{40}')
MANDATORY_CONTROLS = {
    'SECURITY': 'security (নিরাপত্তা)',
    'TENANT_ISOLATION': 'tenant isolation (tenant আলাদা রাখা)',
    'TRUTHFUL_ACCOUNTING': 'truthful accounting (সত্যিকারের হিসাব)',
    'SYNTHETIC_ONLY': 'synthetic data only (শুধু synthetic)',
    'EXTERNAL_CONNECTIONS_OFF': 'external connections off (বাইরের সংযোগ OFF)',
    'NO_UNAUTHORIZED_SCHEDULE': 'no unauthorized schedule (অনুমতিহীন schedule নেই)',
}
# What counts as a decision (second review of 843ce45): a state is ONE accepted word, optionally followed by its Decision ID; a Lane C FE
# disposition is one accepted disposition word, optionally APPROVED/ACCEPTED and a Decision ID. Every other word (PROPOSED,
# AWAIT_DECISION, NEEDS_OWNER_FLAG, TODO, IN_REVIEW, Bengali text ...) is not a decision. Free text (a reason, a re-entry condition, a
# test name) must not be a placeholder.
DISPOSITION_FORM = re.compile(r'(CLOSED_OPTIONAL_LINK|PULL_FORWARD|REROUTE|HELD|NOT_APPLICABLE|DEFERRED)(?: (?:APPROVED|ACCEPTED))?(?: C10-DEC-\d{4})?')
# Placeholder markers are written in capitals (TBD, AWAIT_DECISION ...); in lower case they are ordinary words inside real names
# ("tests/b03-unknown-vs-measured-zero.test.mjs"), so only the capital marker counts, plus a whole text that is a placeholder word.
PLACEHOLDER_TOKENS = re.compile(r'(?<![A-Za-z0-9])(TBD|TBA|TBC|TODO|WIP|UNDECIDED|UNKNOWN|TO_BE_DECIDED|NOT_DECIDED|AWAIT[A-Z_]*|NEEDS_[A-Z_]+)(?![A-Za-z0-9])')
PLACEHOLDER_WORDS = {'NA', 'NONE', 'NULL', 'NIL', 'PENDING', 'LATER', 'PLACEHOLDER', 'WIP', 'TBC', 'TBD', 'TBA', 'TODO', 'UNKNOWN', 'UNDECIDED',
                     'SOON', 'EMPTY', 'FIXME', 'XXX', 'DUMMY', 'SAMPLE', 'TEST', 'NOTHING'}
PLACEHOLDER_PHRASES = {'to be decided', 'to be determined', 'to be confirmed', 'to be defined', 'pending decision', 'decision pending',
                       'not yet', 'not yet decided', 'not decided', 'not decided yet', 'decide later', 'will decide later', 'later on', 'tbd later',
                       'no decision', 'no reason', 'n a', 'not applicable', 'see later', 'coming soon', 'in progress',
                       'পরে', 'বাকি', 'নেই', 'নাই', 'অজানা', 'পরে দেখা হবে', 'পরে জানানো হবে', 'পরে ঠিক হবে', 'এখনো ঠিক হয়নি', 'ঠিক হয়নি'}
# a text made only of these words says nothing ("পরে হবে", "বাকি আছে", "সিদ্ধান্ত: পরে", "not yet decided")
FILLER_WORDS = {'পরে', 'হবে', 'বাকি', 'আছে', 'সিদ্ধান্ত', 'নেই', 'নাই', 'এখনো', 'এখনও', 'ঠিক', 'হয়নি', 'হয়নি', 'দেখা', 'জানানো', 'অজানা', 'হবে।',
                'to', 'be', 'decided', 'determined', 'confirmed', 'later', 'pending', 'decision', 'not', 'yet', 'tbd', 'tbc', 'none', 'n', 'a',
                'na', 'soon', 'will', 'decide', 'see', 'unknown', 'undecided', 'open', 'wip', 'todo'}
PLACEHOLDER_BN = ('প্রস্তাবিত', 'অনির্ধারিত', 'সিদ্ধান্ত বাকি')
HELD_WORD = re.compile(r'(?:^|[^A-Z])HELD(?:$|[^A-Z])')
HELD_BN = 'স্থগিত'
# The Lane C register snapshot that governance/B02.json carries; equal to tools/b02_gates.py DAP_SNAPSHOT_SHA256. A snapshot with any
# other digest gives no credit (A3).
REGISTER_SNAPSHOT_SHA256 = 'b0a1e3790543c26c224de7a0c40da75a8b95e07811bdb669cd3756189d24cb3e'
# Schedules in product files (A7), judged by the kind of file. Tests, docs and governance hold no runnable schedule and are not read.
WORKFLOW_SCHEDULE = re.compile(r'''(?:^|[\s{,\[])["']?schedule["']?\s*:''', re.M)
SQL_SCHEDULE = re.compile(r'(?:\b|")cron"?\s*\.\s*"?(?:schedule\w*|job)\b|\bCREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?"?pg_cron\b', re.I)
# tenth review: inside a string literal only a call (cron.schedule(...), INSERT INTO cron.job) or CREATE EXTENSION pg_cron schedules;
# a note that names cron.schedule is prose
LITERAL_SCHEDULE = re.compile(r'(?:\b|")cron"?\s*\.\s*"?(?:schedule\w*|alter_job|unschedule)"?\s*\(|\b(?:INSERT\s+INTO|UPDATE)\s+"?cron"?\s*\.'
                              r'|\bCREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?"?pg_cron\b', re.I)
CODE_SCHEDULE = re.compile(r'\bcron\s*\.\s*schedule\s*\(|\bDeno\s*\.\s*cron\s*\(|\bnew\s+CronJob\s*\(|\bschedule\s*\.\s*every\s*\('
                           r'|\bscheduleJob\s*\(|\bagenda\s*\.\s*every\s*\(|\badd_job\s*\([^)]*["\']cron["\']|@Cron\s*\('
                           r'|\bscheduled\s*\(\s*_?(?:event|controller|evt|ev|e)\b|\bscheduled\s*:\s*(?:async\b|function\b|\()'
                           r'|\basync\s+scheduled\s*\(|addEventListener\s*\(\s*["\']scheduled["\']'
                           r'|\bscheduled\s*\(\s*(?:event|controller)|\bconfig\s*=\s*\{[^}]*\bschedule\s*:')
CONFIG_SCHEDULE = re.compile(r'''["']?crons?["']?\s*[:=]\s*\[\s*["'{]|^\s*schedule\s*=\s*["']|\bkind\s*:\s*["']?CronJob\b''', re.M | re.I)

# Source files of the extract, by basename, with their sha256. The DAG, table and command pins equal governance/B02.json selected_sources.
SOURCE_PINS = {
    '04_CURRENT_BUILD_DAG_AND_AUTHORIZATION.json': '7577c99d6c50ec285b15413511838bd8d322f1a2f17fe65df0ce6ced9ea77042',
    '01_TABLE_DESIGN_CANDIDATE.json': 'cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df',
    '02_COMMAND_DESIGN_CANDIDATE.json': 'e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897',
    '03_ALL_32_WORKFLOW_PACKAGE_CONTRACTS.json': '82ddaf9595dade8d034862ddafc70bed77825d2a1b22aec1f83f428ecc0f6137',
    '06_FEATURE_LEVEL_TEST_AND_DOD_ASSIGNMENTS.json': '3b2ed933eaba2538ca01ea05d1fbbd48b653e13fc4f48ba2981d71c1ee928290',
    '12_DEFINITION_OF_DONE_REGISTER.csv': '5341894ae74a9d9f605799a9d69a08475786c286c2ea012fbfa25a554ed8e10f',
    '01_HELD_CONTRACT_PACKAGE_ROUTING.csv': 'e813f4f71904717eb66d55f44e6cbfdfe69a8e8025973b79705e475a2adc2002',
}
# Lane C register (C10-LC-MC04-CORRECTION-ADOPTION-20261207-01): the 194 normalized rows, as pinned in governance/B02.json
# downstream_admission_preconditions.source.normalized_rows_sha256 (row lines, markdown backslash escapes removed, joined by newline).
LANE_C_ROWS_SHA256 = 'a94ea39747532cdd9acf1118b370724bd3221750dfde92912551bb86989a463f'


class GateError(Exception):
    """The tool itself cannot run faithfully (a pin or an input is wrong). Never a verdict."""


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), ensure_ascii=True)


def sha256_text(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


# ------------------------------------------------------------------ the Master extract (derivation)
def fk_cols(columns):
    cols = [c for c in columns if c != 'tenant_id']
    return ','.join(cols) if cols else 'tenant_id'


def lane_c_rows(text):
    rows = []
    for line in text.split('\n'):
        line = re.sub(r'\\(.)', r'\1', line.rstrip('\r'))
        if re.match(r'(C10-IA-C\d{3}|FE-\d{3}) \|', line):
            rows.append(line)
    return rows


def derive_extract(files):
    """files: basename -> bytes for every SOURCE_PINS file, plus 'LANE_C' -> register text. Every pin is checked first."""
    for name, pin in SOURCE_PINS.items():
        if name not in files:
            raise GateError('Master source missing: ' + name)
        got = hashlib.sha256(files[name]).hexdigest()
        if got != pin:
            raise GateError('Master source %s has sha256 %s, pinned %s' % (name, got, pin))
    rows = lane_c_rows(files['LANE_C'])
    if len(rows) != 194 or sha256_text('\n'.join(rows)) != LANE_C_ROWS_SHA256:
        raise GateError('Lane C register rows do not match the pinned normalized digest')
    dag = json.loads(files['04_CURRENT_BUILD_DAG_AND_AUTHORIZATION.json'])
    tables = json.loads(files['01_TABLE_DESIGN_CANDIDATE.json'])['tables']
    commands = {c['command'] for c in json.loads(files['02_COMMAND_DESIGN_CANDIDATE.json'])['commands']}
    workflows = json.loads(files['03_ALL_32_WORKFLOW_PACKAGE_CONTRACTS.json'])
    features = json.loads(files['06_FEATURE_LEVEL_TEST_AND_DOD_ASSIGNMENTS.json'])
    dod = list(csv.DictReader(io.StringIO(files['12_DEFINITION_OF_DONE_REGISTER.csv'].decode('utf-8-sig'))))
    held = list(csv.DictReader(io.StringIO(files['01_HELD_CONTRACT_PACKAGE_ROUTING.csv'].decode('utf-8-sig'))))
    if [p['package_id'] for p in dag] != PACKAGES:
        raise GateError('DAG packages are not B00..B12 in order')
    packages, owner = {}, {}
    for p in dag:
        pid = p['package_id']
        for t in p['table_refs']:
            if t in owner:
                raise GateError('table routed twice: ' + t)
            owner[t] = pid
        missing = sorted(set(p['action_refs']) - commands)
        if missing:
            raise GateError('%s routes actions that the command design lacks: %s' % (pid, missing))
        packages[pid] = {
            'depends_on': p['depends_on'], 'exit_gate': p['exit_gate'], 'tables': sorted(p['table_refs']),
            'actions': sorted(p['action_refs']), 'workflows': sorted(p['workflow_refs']),
            'held_contracts': sorted('%s@%s' % (h['action'], h['version']) for h in p['held_contract_refs'])}
    # cross-check: every feature-test assignment and every held-routing row names the package the DAG routes the action to
    for f in features:
        if f['command'] not in packages[f['package']]['actions']:
            raise GateError('feature assignment %s/%s disagrees with the DAG' % (f['package'], f['command']))
    for h in held:
        if '%s@%s' % (h['action'], h['version']) not in packages[h['package']]['held_contracts']:
            raise GateError('held routing %s@%s/%s disagrees with the DAG' % (h['action'], h['version'], h['package']))
    names = {t['table'] for t in tables}
    if names != set(owner):
        raise GateError('table design and DAG table routing differ')
    fk_cross = {}
    for t in tables:
        d = t['definition']
        for fk in (d.get('foreign_keys') or []) + (d.get('normalized_fk_design') or []):
            target = fk['target']
            if owner.get(target) == owner[t['table']]:
                continue
            cols = fk_cols(fk['columns']) if fk.get('columns') else fk['column']
            edge = [cols, target]
            if edge not in fk_cross.setdefault(t['table'], []):
                fk_cross[t['table']].append(edge)
    for v in fk_cross.values():
        v.sort()
    fe_edges = {}
    for row in rows:
        if not row.startswith('FE-'):
            continue
        m = re.search(r'old=T/(\d+)/definition/(foreign_keys|normalized_fk_design) column\(s\) (.+?) → T/(\d+) \(([a-z_.]+)\)', row)
        if not m or tables[int(m.group(4))]['table'] != m.group(5):
            raise GateError('FE row not parsable: ' + row[:40])
        fe_edges[row[:6]] = [tables[int(m.group(1))]['table'], m.group(3), m.group(5)]
    return {
        'sources': dict(SOURCE_PINS, LANE_C_NORMALIZED_ROWS=LANE_C_ROWS_SHA256),
        'packages': packages,
        'fk_cross': fk_cross,
        'workflows': {w['workflow']: [w['owning_package'], sorted(w['required_packages'])] for w in workflows},
        'dod_ids': [r['id'] for r in dod],
        'fe_edges': fe_edges,
    }


def render_extract(ext):
    """Readable, deterministic text form of the extract (one table or FE row per line). Its pin is over canonical(), not this text."""
    out = ['{']
    keys = sorted(ext)
    for i, k in enumerate(keys):
        v = ext[k]
        tail = ',' if i < len(keys) - 1 else ''
        if isinstance(v, dict) and k in ('packages', 'fk_cross', 'fe_edges', 'workflows'):
            out.append(' %s: {' % json.dumps(k))
            sub = sorted(v)
            for j, s in enumerate(sub):
                out.append('  %s: %s%s' % (json.dumps(s), canonical(v[s]), ',' if j < len(sub) - 1 else ''))
            out.append(' }' + tail)
        else:
            out.append(' %s: %s%s' % (json.dumps(k), canonical(v), tail))
    out.append('}')
    return '\n'.join(out)


def load_master(text=None, pin=None):
    text = MASTER_EXTRACT if text is None else text
    pin = MASTER_EXTRACT_SHA256 if pin is None else pin
    ext = json.loads(text)
    if hashlib.sha256(canonical(ext).encode()).hexdigest() != pin:
        raise GateError('embedded Master extract does not match its pin')
    return ext


# ------------------------------------------------------------------ the current commit
class NotText(Exception):
    """A file at HEAD that is not UTF-8 text (an image, a font). Not a GateError: only a caller that may skip such a file catches it."""


class Repo:
    """A read-only view of git HEAD."""

    def __init__(self, root='.'):
        self.root = str(root)
        self.head = self._git('rev-parse', 'HEAD').strip()
        self.files = set(self._git('ls-tree', '-r', '-z', '--name-only', 'HEAD').split('\0')) - {''}

    def _git(self, *args, check=True):
        r = subprocess.run(['git', '-C', self.root, *args], capture_output=True, text=True)
        if check and r.returncode != 0:
            raise GateError('git %s failed: %s' % (' '.join(args), r.stderr.strip()))
        return r.stdout

    def read(self, path):
        if path not in self.files:
            return None
        r = subprocess.run(['git', '-C', self.root, 'show', 'HEAD:' + path], capture_output=True)
        if r.returncode != 0:
            raise GateError('git show HEAD:%s failed' % path)
        try:
            return r.stdout.decode('utf-8')
        except UnicodeDecodeError:
            raise NotText('%s is not UTF-8 text' % path)

    def is_ancestor(self, commit):
        if not isinstance(commit, str) or not COMMIT.fullmatch(commit):
            return False
        return subprocess.run(['git', '-C', self.root, 'merge-base', '--is-ancestor', commit, 'HEAD'], capture_output=True).returncode == 0


def governance(repo, pkg):
    try:
        text = repo.read('governance/%s.json' % pkg)
    except NotText as e:
        raise GateError(str(e))
    if text is None:
        return None
    if isinstance(text, bytes):
        raise GateError('governance/%s.json is not UTF-8 text' % pkg)
    try:
        g = json.loads(text)
    except RecursionError:
        raise GateError('malformed governance: governance/%s.json is nested too deep' % pkg)
    except ValueError as e:
        raise GateError('governance/%s.json is not JSON: %s' % (pkg, e))
    if not isinstance(g, dict):
        raise GateError('malformed governance: governance/%s.json is not a JSON object' % pkg)
    return g


def sql_lex(text, keep_idents=False, strings=None):
    """Split SQL into (code, bodies): code is the text with comments, string literals and dollar-quoted bodies blanked (newlines kept, so
    offsets keep their line numbers; the inside of a quoted identifier is blanked too, its quotes kept, unless keep_idents); bodies is [(offset, body text with its comments blanked, strings kept)].
    Raises GateError on an unterminated comment, string, quoted identifier or body."""
    out, bodies, i, n = list(text), [], 0, len(text)

    def blank(a, b):
        for k in range(a, b):
            if out[k] != '\n':
                out[k] = ' '
    while i < n:
        c = text[i]
        if text.startswith('--', i):
            j = text.find('\n', i)
            j = n if j < 0 else j
            blank(i, j)
            i = j
        elif text.startswith('/*', i):
            depth, j = 1, i + 2
            while depth and j < n:
                if text.startswith('/*', j):
                    depth, j = depth + 1, j + 2
                elif text.startswith('*/', j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            if depth:
                raise GateError('unterminated block comment')
            blank(i, j)
            i = j
        elif c == "'":
            esc = i > 0 and text[i - 1] in 'eE' and (i < 2 or not (text[i - 2].isalnum() or text[i - 2] == '_'))
            j = i + 1
            while True:
                if j >= n:
                    raise GateError('unterminated string literal')
                if esc and text[j] == '\\':
                    j += 2
                    continue
                if text[j] == "'":
                    if text.startswith("''", j):
                        j += 2
                        continue
                    break
                j += 1
            if strings is not None:
                strings.append((i, text[i + 1:j], esc))
            blank(i, j + 1)
            i = j + 1
        elif c == '$' and not (i > 0 and (text[i - 1].isalnum() or text[i - 1] == '_')):
            m = re.match(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$', text[i:])
            if not m:
                i += 1
                continue
            tag = m.group(0)
            j = text.find(tag, i + len(tag))
            if j < 0:
                raise GateError('unterminated dollar-quoted body ' + tag)
            bodies.append((i, text[i + len(tag):j]))
            blank(i, j + len(tag))
            i = j + len(tag)
        elif c == '"':
            j = i + 1
            while True:
                if j >= n:
                    raise GateError('unterminated quoted identifier')
                if text[j] == '"':
                    if text.startswith('""', j):
                        j += 2
                        continue
                    break
                j += 1
            if not keep_idents:
                blank(i + 1, j)
            i = j + 1
        else:
            i += 1
    return ''.join(out), bodies


def strip_comments_keep_strings(text):
    """Blank -- and /* */ comments of a body but keep its strings (EXECUTE 'DROP TABLE ...' runs)."""
    out, i, n, quote = list(text), 0, len(text), None
    while i < n:
        if quote:
            if text[i] == quote:
                quote = None
            i += 1
        elif text[i] in '\'"':
            quote = text[i]
            i += 1
        elif text.startswith('--', i):
            j = text.find('\n', i)
            j = n if j < 0 else j
            for k in range(i, j):
                out[k] = ' '
            i = j
        elif text.startswith('/*', i):
            j = text.find('*/', i + 2)
            j = n if j < 0 else j + 2
            for k in range(i, j):
                if out[k] != '\n':
                    out[k] = ' '
            i = j
        else:
            i += 1
    return ''.join(out)


IDENT = r'(?:[a-z_][a-z0-9_$]*|"(?:[^"]|"")+")'
QNAME = IDENT + r'(?:\s*\.\s*' + IDENT + r')?'
ANY_CREATE_TABLE = re.compile(r'\bCREATE\s+(?:(?:GLOBAL|LOCAL|TEMP|TEMPORARY|UNLOGGED|FOREIGN)\s+)*TABLE\b', re.I)
PLAIN_CREATE_TABLE = re.compile(r'CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)(?=[\s(])', re.I)
SELECT_INTO = re.compile(r'\bSELECT\b(?:(?!\b(?:INSERT|MERGE|COPY)\b)[^;])*?\bINTO\b', re.I)
REMOVALS = re.compile(r'\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?P<drop>[^;]+)'
                      r'|\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?P<alter>' + QNAME + r')\s+(?:RENAME\s+TO|SET\s+SCHEMA)\b'
                      r'|\bDROP\s+SCHEMA\s+(?:IF\s+EXISTS\s+)?(?P<schema>[^;]+)'
                      r'|\bALTER\s+SCHEMA\s+(?P<schema_rename>"[^"]*"|[^;\s]+)\s+RENAME\s+TO\b'
                      r'|\bDROP\s+OWNED\b(?P<owned>)', re.I)
SAFE_OBJECTS = ('TRIGGER', 'POLICY', 'FUNCTION', 'PROCEDURE', 'INDEX', 'VIEW', 'CONSTRAINT', 'ROLE', 'TYPE', 'SEQUENCE', 'COLUMN',
                'DEFAULT', 'NOT', 'RULE', 'IDENTITY', 'EXPRESSION', 'ATTRIBUTE', 'AGGREGATE', 'OPERATOR', 'DOMAIN', 'CAST', 'EXTENSION', 'PUBLICATION', 'SUBSCRIPTION', 'STATISTICS')
# Inside a body (fourth review): a DROP whose object type is not one known to leave tables alone (so DROP TABLE/SCHEMA/OWNED, or a
# type built by format()/||), an ALTER whose object type is not written out, and any RENAME TO or SET SCHEMA cannot be placed.
# ALTER TABLE %s ENABLE/FORCE ROW LEVEL SECURITY and DROP TRIGGER/POLICY/FUNCTION remove no table.
UNREAD_DDL = re.compile(r'\bDROP\b(?!\s+(?:%s)\b)|\bALTER\b(?!\s+(?:%s|TABLE|SCHEMA)\b)|\bRENAME\s+TO\b|\bSET\s+SCHEMA\b'
                        % ('|'.join(SAFE_OBJECTS), '|'.join(SAFE_OBJECTS)), re.I)
# any psql meta-command outside strings and comments (\\gexec, \\i, \\set, \\if ...): a migration needs none, and the chain runner
# (tools/migrate.py) wraps each file in its own \\if guard
PSQL_META = re.compile(r'\\[A-Za-z!]+')
# a string that reads as a DROP/ALTER statement: the verb with trailing space (a piece of 'DROP ' || ...), a format() placeholder, or
# an object type followed by a name, a placeholder or trailing space; a bare 'DROP' or 'ALTER TABLE' (an enum label, a CHECK value) is not
DDL_STRING = re.compile(r'\s*(?:DROP|ALTER)(?:\s+$|\s+%%|\s+(?:TABLE|SCHEMA|OWNED|MATERIALIZED|FOREIGN|%s)(?:\s+$|\s+[%%A-Za-z_"]))'
                        % '|'.join(SAFE_OBJECTS), re.I)
RAISE_TEXT = re.compile(r"\b(?:RAISE|ASSERT)\b(?:'(?:[^']|'')*'|[^;'])*", re.I)


def decode_literal(lit, esc):
    """The text of a string literal: '' is a quote; in an E'' string, backslash escapes are decoded (\\t, \\n, \\r, others literal)."""
    lit = lit.replace("''", "'")
    if esc:
        lit = re.sub(r'\\(.)', lambda m: {'t': '\t', 'n': '\n', 'r': '\r', 'b': ' ', 'f': ' '}.get(m.group(1), m.group(1)), lit, flags=re.S)
    return lit


def text_before(code, off):
    """The last 60 characters of code before off, trailing whitespace (blanked comments included) skipped: linear in that space only."""
    i = off
    while i > 0 and code[i - 1].isspace():
        i -= 1
    return code[max(0, i - 60):i]


# ninth review: RENAME TO / SET SCHEMA counts only as SQL: in a text that also holds ALTER, or as a bare upper-case piece
# (' RENAME TO ', 'RENAME TO q_old', ' SET SCHEMA archive'); "Rename to a new account name" is prose
RENAME_WORDS = re.compile(r'\bRENAME\s+TO\b|\bSET\s+SCHEMA\b', re.I)
RENAME_ONLY_PIECE = re.compile(r'\s*(?:RENAME\s+TO|SET\s+SCHEMA)(?:\s+(?:[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?|"[^"]*"?|%[ILs]))?\s*;?\s*')
# tenth review: a RENAME TO / SET SCHEMA piece (any case) in the same statement as a piece that starts with ALTER is one statement
# built from pieces ('alter table s2.' || t || ' set schema archive;')
ALTER_PIECE = re.compile(r'\s*ALTER\s', re.I)
# twelfth review: through variables (a body that EXECUTEs) only an ALTER statement head ('alter table s2.') and a bare RENAME TO / SET
# SCHEMA fragment (' rename to q_old', ' set schema archive') count; an 'ALTER TABLE' tag or 'Alter the item' text is data
ALTER_HEAD = re.compile(r'\s*ALTER\s+(?:TABLE|MATERIALIZED\s+VIEW|FOREIGN\s+TABLE|VIEW|SEQUENCE|INDEX)\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?[%A-Za-z_"]', re.I)
RENAME_FRAGMENT = re.compile(RENAME_ONLY_PIECE.pattern, re.I)


def pieces_joined(code, a, r):
    """True when the string at offset a is joined into one text with the string at offset r (a < r): || at the same parenthesis level
    (a call holding piece a counts as one operand), or both are arguments of concat()/concat_ws(). Separate VALUES items or call
    arguments (',' between them) and other statements are not joined (eleventh review)."""
    seg = code[a:r]
    if ';' in seg:
        return False
    concat = bool(re.search(r'\b(?:concat(?:_ws\s*\([^()]*,|\s*\()|format\s*\()$', text_before(code, a - 1 if a and code[a - 1] in 'eE' else a), re.I))
    depth, comma, plus, i = 0, False, False, 0
    while i < len(seg):
        if seg.startswith('||', i):
            plus = plus or depth == 0
            i += 2
            continue
        ch = seg[i]
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
            if depth < 0:
                depth, comma, concat = 0, False, False  # left the call that holds piece a: its result is one operand
        elif ch == ',' and depth == 0:
            comma = True
        i += 1
    return concat or (plus and not comma)


def pieces_rename(code, pieces, execute=False):
    """pieces: (offset in code, text) of the strings that may run as SQL; True when an ALTER piece is joined with a RENAME TO /
    SET SCHEMA piece (tenth and eleventh reviews: 'alter table s2.' || t || ' set schema archive;', concat('alter table ', t, ' rename
    to x')); an 'ALTER TABLE' tag beside a 'rename to' pattern or seed text is data. In a body that EXECUTEs, the pieces may travel
    through variables (stmt := 'alter table s2.' || t; stmt := stmt || ' rename to x'; EXECUTE stmt), so an ALTER statement head and a
    bare RENAME TO / SET SCHEMA fragment anywhere in that body count."""
    alters = [off for off, t in pieces if ALTER_PIECE.match(strip_comments_keep_strings(t))]
    renames = [off for off, t in pieces if RENAME_WORDS.search(strip_comments_keep_strings(t))]
    if execute and any(ALTER_HEAD.match(strip_comments_keep_strings(t)) for _, t in pieces) \
            and any(RENAME_FRAGMENT.fullmatch(strip_comments_keep_strings(t)) and not re.match(r'\s*(?:Rename|Set)\b', t) for _, t in pieces):
        return True
    return any(x < y and pieces_joined(code, x, y) for x in alters for y in renames)


MESSAGE_CONTEXT = re.compile(r'\bRAISE(?:\s+(?:EXCEPTION|NOTICE|WARNING|INFO|LOG|DEBUG))?$|\bUSING\b[^;]*\b(?:MESSAGE|DETAIL|HINT)\s*=$'
                             r'|\bASSERT\b[^;]*,$', re.I)


def statement_text_unreadable(content):
    """A piece of text that may be run as SQL (a string literal, a dollar-quoted piece): one of its statements is a DROP/ALTER the check
    cannot read, or it holds a RENAME TO / SET SCHEMA piece anywhere (eighth review: 'ALTER TABLE s2.' || x || ' RENAME TO ' || y)."""
    content = strip_comments_keep_strings(content)
    if RENAME_WORDS.search(content) and (re.search(r'\bALTER\b', content, re.I) or RENAME_ONLY_PIECE.fullmatch(content)):
        return True
    return any(DDL_STRING.match(seg) and ddl_unreadable(seg) for seg in content.split(';'))


def body_scan(body, depth=0):
    """(creates, unreadable) for a function or DO body, judged like the top level (seventh and eighth reviews): DDL in the body's own
    code; string literals and nested dollar-quoted pieces that may be run as SQL (a RAISE/ASSERT message or USING MESSAGE/DETAIL/HINT
    is prose, a 'DROP' value is data); nested pieces that lex as SQL are read the same way. A body the lexer cannot read is unreadable;
    a nested piece that does not lex as SQL is judged as text only. Nesting past 40 levels is unreadable (never a crash)."""
    if depth > 40:
        return True, True
    lits = []
    try:
        code, inner = sql_lex(body, strings=lits)
    except GateError:
        return bool(ANY_CREATE_TABLE.search(body)), True
    creates = bool(ANY_CREATE_TABLE.search(code))
    unreadable = bool(REMOVALS.search(code)) or ddl_unreadable(code)
    pieces = [(off, decode_literal(lit, esc)) for off, lit, esc in lits] + list(inner)
    prose = set()
    for off, content in pieces:
        if MESSAGE_CONTEXT.search(text_before(code, off - 1 if off and code[off - 1] in 'eE' else off)):
            prose.add(off)
            continue
        creates = creates or bool(ANY_CREATE_TABLE.search(strip_comments_keep_strings(content)))
        unreadable = unreadable or statement_text_unreadable(content)
    unreadable = unreadable or pieces_rename(code, [(off, c) for off, c in pieces if off not in prose], bool(re.search(r'\bEXECUTE\b', code, re.I)))
    for off, piece in inner:
        if off in prose:
            continue
        try:
            sql_lex(piece)
        except GateError:
            continue
        c, u = body_scan(piece, depth + 1)
        creates, unreadable = creates or c, unreadable or u
    return creates, unreadable


def body_unreadable(body):
    return body_scan(body)[1]


def ddl_unreadable(text):
    """True when a body (or a top-level statement string) holds DDL that may remove a table and cannot be read exactly. RAISE and
    ASSERT messages are prose. Inside ALTER TABLE only RENAME TO and SET SCHEMA remove a table (ALTER col / DROP col / DROP IDENTITY
    change columns); any other DROP/ALTER needs an object type known to leave tables alone."""
    for stmt in RAISE_TEXT.sub(' ', text).split(';'):
        stmt = re.sub(r'\bALTER\s+TABLE\b.*', lambda m: 'ALTER TABLE x' + (' RENAME TO' if re.search(r'\bRENAME\s+TO\b|\bSET\s+SCHEMA\b', m.group(0), re.I) else ''),
                      stmt, flags=re.I | re.S)
        if UNREAD_DDL.search(stmt):
            return True
    return False


PLAIN_QNAME = re.compile(r'[a-z_][a-z0-9_$]*\.[a-z_][a-z0-9_$]*', re.I)
PLAIN_IDENT = re.compile(r'[a-z_][a-z0-9_$]*', re.I)


def norm_name(raw):
    parts = re.findall(IDENT, raw.strip(), re.I)
    return '.'.join(p[1:-1].replace('""', '"') if p.startswith('"') else p.lower() for p in parts)


def removal_names(m):
    """(names, plain): the tables (DROP TABLE, ALTER TABLE) or schemas (DROP SCHEMA, ALTER SCHEMA RENAME) a removal names, and whether
    every name is a plain lower-case-foldable identifier (schema.table for tables)."""
    if m.group('owned') is not None:
        return [], False
    if m.group('alter'):
        raw = [m.group('alter')]
        pat = PLAIN_QNAME
    elif m.group('drop'):
        raw = re.sub(r'\b(CASCADE|RESTRICT)\b', '', m.group('drop'), flags=re.I).split(',')
        pat = PLAIN_QNAME
    else:
        raw = re.sub(r'\b(CASCADE|RESTRICT)\b', '', m.group('schema') or m.group('schema_rename'), flags=re.I).split(',')
        pat = PLAIN_IDENT
    names = [re.sub(r'\s*\.\s*', '.', n.strip()) for n in raw]
    if not all(pat.fullmatch(n) for n in names):
        return [], False
    return [n.lower() for n in names], True


def sql_tables(texts):
    """({schema.table: (file, line)}, problems) for the migrations in file order: the tables left created. Comments, strings and function
    bodies create nothing; DROP TABLE, ALTER TABLE .. RENAME TO / SET SCHEMA and DROP SCHEMA remove tables wherever they appear (top
    level or a body), so a removal is never missed. Problems: a CREATE TABLE this parser cannot read exactly (quoted, unqualified,
    FOREIGN/TEMP), a top-level SELECT ... INTO, a CREATE TABLE inside a body (EXECUTE), a file name the migration chain refuses."""
    created, problems = {}, []
    for f in sorted(texts):
        if not re.fullmatch(r'migrations/\d{3}_[a-z0-9_]+\.sql', f):
            problems.append('%s: not a migration file name the chain accepts (NNN_name.sql)' % f)
        strings = []
        code, bodies = sql_lex(texts[f], strings=strings)

        def line(off, code=code):
            return code.count('\n', 0, off) + 1
        events = []
        for m in ANY_CREATE_TABLE.finditer(code):
            pm = PLAIN_CREATE_TABLE.match(code, m.start())
            if pm:
                events.append((m.start(), 0, '%s.%s' % (pm.group(1).lower(), pm.group(2).lower())))
            else:
                problems.append('%s:%d: a CREATE TABLE the check cannot read exactly (quoted, unqualified, FOREIGN or TEMP)' % (f, line(m.start())))
        # fifth review: a psql meta-command (\gexec runs the rows of a query as statements, \i includes a file) and a top-level string
        # that is a DDL statement (handed to an EXECUTE helper) can remove tables the check cannot see; COMMENT ON .. IS texts are prose
        for m in PSQL_META.finditer(code):
            problems.append('%s:%d: a psql meta-command (%s) the check cannot follow' % (f, line(m.start()), m.group(0).strip()))
        sql_pieces = []
        for off, lit, esc in strings:
            before = text_before(code, off - 1 if esc else off)
            content = decode_literal(lit, esc)
            if re.search(r'\b(?:DO|AS)$|\bDO\s+LANGUAGE(?:\s+(?:"[^"]*"|\S+))?$', before, re.I):
                # sixth to eighth reviews: a single-quoted DO (also DO LANGUAGE x / 'x' / "x" '...') or function body is a body like a
                # dollar-quoted one
                creates, unreadable = body_scan(content)
                if creates or unreadable:
                    problems.append('%s:%d: a quoted function or DO body with a CREATE/DROP/RENAME the check cannot place' % (f, line(off)))
                continue
            if re.search(r'\bIS$', before, re.I):
                continue  # COMMENT ON .. IS '...': prose
            sql_pieces.append((off, content))
            if statement_text_unreadable(content):
                problems.append('%s:%d: a string that is a DROP/ALTER statement (run by EXECUTE or \\gexec) the check cannot place' % (f, line(off)))
        if pieces_rename(code, sql_pieces):
            problems.append('%s: strings joined into an ALTER .. RENAME TO / SET SCHEMA statement the check cannot place' % f)
        for m in SELECT_INTO.finditer(code):
            problems.append('%s:%d: a top-level SELECT ... INTO creates a table the check cannot read' % (f, line(m.start())))
        for off, body in bodies:
            creates, unreadable = body_scan(body)
            if creates:
                problems.append('%s:%d: a CREATE TABLE inside a function or DO body' % (f, line(off)))
            # fourth review: a function body runs when it is called, not where it is defined, and EXECUTE builds statements from
            # pieces; so a table removal inside any body, or a DROP/ALTER whose object type is not written out, cannot be placed
            if unreadable:
                problems.append('%s:%d: a DROP/RENAME/SET SCHEMA inside a function or DO body (the check cannot tell when or what it removes)' % (f, line(off)))
        for m in REMOVALS.finditer(code):
            events.append((m.start(), 1, m))
        for off, kind, x in sorted(events, key=lambda e: (e[0], e[1])):
            if kind == 0:
                created[x] = (f, line(off))
                continue
            # third review: a removal whose target is not a plain name (unqualified under a search_path, quoted, built by format()
            # or ||, DROP OWNED) cannot be read exactly: a finding, never a silent "still created"
            names, plain = removal_names(x)
            if not plain:
                problems.append('%s:%d: a DROP/RENAME/SET SCHEMA the check cannot read exactly: %s' % (f, line(off), ' '.join(x.group(0).split())[:80]))
                continue
            if x.group('drop') or x.group('alter'):
                gone = set(names)
            else:
                gone = {t for t in created if t.split('.')[0] in names}
            for t in gone:
                created.pop(t, None)
    return created, problems


def migration_texts(repo):
    out = {}
    for f in repo.files:
        if re.fullmatch(r'migrations/[^/]+\.sql', f):
            try:
                out[f] = repo.read(f)
            except NotText as e:
                raise GateError('malformed migration: %s' % e)
    return out


def created_tables(repo):
    """Tables left created by the migrations at HEAD (sql_tables); a CREATE the parser cannot read counts as not created (fail closed)."""
    return set(sql_tables(migration_texts(repo))[0])


def body_schedules(body, depth=0):
    """SQL text schedules a job: in its code, in a string literal (an EXECUTE or helper string; a COMMENT .. IS text is prose), or in a
    nested body; a text that does not lex as SQL is searched whole. Comments never schedule anything (ninth review)."""
    lits = []
    try:
        code, inner = sql_lex(body, keep_idents=True, strings=lits)
    except GateError:
        return bool(SQL_SCHEDULE.search(body))
    if SQL_SCHEDULE.search(code):
        return True
    for off, lit, esc in lits:
        before = text_before(code, off - 1 if esc else off)
        if re.search(r'\bIS$', before, re.I) or MESSAGE_CONTEXT.search(before):
            continue
        if LITERAL_SCHEDULE.search(strip_comments_keep_strings(decode_literal(lit, esc))):
            return True
    return depth < 40 and any(body_schedules(b, depth + 1) for _, b in inner)


def scheduled_files(repo):
    """Every product file at HEAD that declares a schedule, judged by the kind of file (review R3 and the second review)."""
    out = []
    for f in sorted(repo.files):
        if f == 'tools/package_gate.py' or f.split('/')[0] in ('tests', 'docs', 'governance') or f.endswith('.md'):
            continue
        try:
            text = repo.read(f) or ''
        except NotText:
            continue  # not UTF-8 text (an image, a font): it declares no schedule; any other read failure is a tool error
        if isinstance(text, bytes):
            try:
                text = text.decode('utf-8')
            except UnicodeDecodeError:
                continue
        base = f.rsplit('/', 1)[-1]
        if base == 'crontab' or base.endswith(('.cron', '.timer')) or f.startswith('cron.d/') or '/cron.d/' in f:
            hit = any(x.strip() and not x.strip().startswith('#') for x in text.splitlines())
        elif re.fullmatch(r'\.github/workflows/[^/]+\.ya?ml', f):
            hit = WORKFLOW_SCHEDULE.search(text)
        elif f.endswith('.sql'):
            hit = body_schedules(text)
        elif re.search(r'\.([cm]?[jt]sx?|py|sh)$', f) or re.search(r'(^|/)Dockerfile$', f):
            hit = CODE_SCHEDULE.search(text) or re.search(r'\bcrontab\b', text)
        elif re.search(r'\.(ya?ml|jsonc?|toml)$', f):
            hit = CONFIG_SCHEDULE.search(text)
        else:
            hit = None
        if hit:
            out.append(f)
    return out


def snapshot_digest(snap):
    return hashlib.sha256(json.dumps(snap, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()).hexdigest()


def is_real_text(text):
    """A text that says something: not only punctuation, not one character repeated (xxx), not a placeholder word as the whole text
    (n/a, none, pending, later, WIP ... in any case), no capital placeholder marker (TBD, TODO, AWAIT..., NEEDS_...), no Bengali
    'proposed'/'undecided' (third review)."""
    if not isinstance(text, str):
        return False
    core = ''.join(ch for ch in text if ch.isalnum() or '\u0980' <= ch <= '\u09ff')
    if len(core) < 2 or len(set(core.lower())) == 1:
        return False
    words = ' '.join(re.sub(r'[^\w\u0980-\u09ff]+', ' ', text.lower()).split())
    if words in PLACEHOLDER_PHRASES or all(w in FILLER_WORDS for w in words.split()):
        return False
    if core.upper() in PLACEHOLDER_WORDS or re.sub(r'[\s\W_]+', '', text).upper() in PLACEHOLDER_WORDS:
        return False
    return not PLACEHOLDER_TOKENS.search(text) and not any(w in text for w in PLACEHOLDER_BN)


def is_decided_disposition(row):
    d = row.get('disposition') if isinstance(row, dict) else None
    if not (isinstance(d, str) and DISPOSITION_FORM.fullmatch(d.strip())):
        return False
    if d.strip().split()[0] in ('HELD', 'DEFERRED', 'NOT_APPLICABLE'):
        return _filled(row.get('re_entry')) or _filled(row.get('reason'))
    return True


def is_test_list(v):
    return isinstance(v, list) and bool(v) and all(is_real_text(x) and len(x.strip()) >= 3 for x in v)


# ------------------------------------------------------------------ helpers
def gate_parts(pkg, text):
    """The exit gate split into parts exactly as the compass does (on ';' and ','), numbered <pkg>-EG-nn."""
    parts = [p.strip(' .') for p in re.split(r'[;,]', text or '') if p.strip(' .')]
    return [('%s-EG-%02d' % (pkg, i), p) for i, p in enumerate(parts, 1)]


# Owner decision of 2026-12-07 (paste-ready C10-DEC-0016): the gate reads no free text. Every record the gate decides on (earlier table
# decisions, forward FK dispositions, carried records, DoD plan, cross-package workflows, HELD re-entry) is an object whose "state" is
# exactly one of four values; HELD and DEFERRED_WITH_REASON also carry a reason and a re-entry condition, APPROVED and CLOSED carry
# evidence. Any other state, any other field, a text instead of an object, or an empty field blocks. The gate checks that the fields are
# there and filled; what they say is MC04's review, not the gate's.
STATES = ('APPROVED', 'CLOSED', 'HELD', 'DEFERRED_WITH_REASON')
STATE_NEEDS = {'APPROVED': ('evidence',), 'CLOSED': ('evidence',), 'HELD': ('reason', 're_entry'),
               'DEFERRED_WITH_REASON': ('reason', 're_entry')}
STATE_MAY = ('evidence', 'decision_id')


def _filled(v):
    """A filled field: a text with at least two letters or digits, not one character repeated, and not exactly a placeholder value
    (n/a, none, TBD, pending, later, পরে, বাকি ... as the WHOLE value, in any case). Only whole-value equality with this closed list:
    the words of a longer text are not read."""
    if not isinstance(v, str):
        return False
    t = ' '.join(v.split())
    core = ''.join(ch for ch in t if ch.isalnum() or '\u0980' <= ch <= '\u09ff')
    if len(core) < 2 or len(set(core.lower())) == 1:
        return False
    return (t.lower().strip(' .') not in PLACEHOLDER_PHRASES and t.upper().strip(' .') not in PLACEHOLDER_WORDS
            and core.upper() not in PLACEHOLDER_WORDS)


def decided(v):
    """None when v is a record in the fixed form; otherwise the reason it is not."""
    if v is None:
        return 'no record'
    if not isinstance(v, dict):
        return 'a %s, not a record {"state": one of %s}' % (type(v).__name__, '/'.join(STATES))
    st = v.get('state')
    if not (isinstance(st, str) and st in STATES):
        return 'state %r is not one of %s' % (st, '/'.join(STATES))
    other = sorted(str(k) for k in v if k != 'state' and k not in STATE_NEEDS[st] + STATE_MAY)
    if other:
        return '%s record has fields outside its form: %s' % (st, ', '.join(other))
    for k in STATE_NEEDS[st]:
        x = v.get(k)
        ok = _filled(x) or (k == 'evidence' and isinstance(x, list) and bool(x) and all(_filled(e) for e in x))
        if not ok:
            return '%s record without %s' % (st, k)
    ev = v.get('evidence')
    if 'evidence' in v and not (_filled(ev) or (isinstance(ev, list) and ev and all(_filled(e) for e in ev))):
        return '%s record with an empty evidence field' % st
    if 'decision_id' in v and not (isinstance(v['decision_id'], str) and DECISION_ID.fullmatch(v['decision_id'])):
        return '%s record with a decision_id that is not C10-DEC-nnnn' % st
    return None


def record_digest(rec):
    return hashlib.sha256(json.dumps(rec, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()


def standing_decision_findings(oid, pkg, req, repo):
    """A6 for an Owner standing decision ID: registered exactly, standing record unaltered at the current commit, MC04 verification bound."""
    reg = STANDING_DECISIONS.get(oid)
    if reg is None:
        return ['%s is not a registered Owner standing decision' % oid]
    if STANDING_ID.fullmatch(oid).group(2) != reg['owner_verbatim_sha256'][:12]:
        return ['%s does not end with the first 12 hex digits of its standing record digest' % oid]
    f = []
    text = repo.read(reg['file'])
    rec = None
    if text is not None:
        try:
            rec = section(json.loads(text), *reg['path'])
        except ValueError:
            rec = None
    verbatim = rec.get('owner_verbatim') if isinstance(rec, dict) else None
    if not isinstance(verbatim, str):
        f.append('standing record %s#%s is absent' % (reg['file'], '.'.join(reg['path'])))
    elif hashlib.sha256(verbatim.encode('utf-8')).hexdigest() != reg['owner_verbatim_sha256']:
        f.append('standing record %s#%s is altered (owner_verbatim digest differs)' % (reg['file'], '.'.join(reg['path'])))
    elif record_digest(rec) != reg['record_sha256']:
        f.append('standing record %s#%s is altered (record digest differs)' % (reg['file'], '.'.join(reg['path'])))
    v = req.get('owner_decision_verification')
    scope = '%s synthetic package admission' % pkg
    if not isinstance(v, dict):
        f.append('no MC04 verification of the standing decision (owner_decision_verification)')
    else:
        if v.get('decision_id') != oid:
            f.append('the MC04 verification is not bound to %s' % oid)
        if v.get('verified_by') != 'MC04':
            f.append('the standing decision is not verified by MC04')
        if not (isinstance(v.get('ruling'), str) and MC04_RULING.fullmatch(v['ruling'])):
            f.append('the MC04 verification has no ruling link (https://drive.google.com/file/d/<id>/view)')
        if v.get('scope') != scope:
            f.append('the MC04 verification scope is not exactly %r' % scope)
    return f


def first_package(text):
    """The first package a due point names (any case). A due point that names none is due now (B00): it is never skipped."""
    m = re.search(r'(?<![A-Za-z0-9])B(0\d|1[0-2])(?!\d)', text or '', re.I)
    return m.group(0).upper() if m else 'B00'


DAP_GROUPS = ('before_b02_exit', 'before_b03_admission', 'before_b04_admission', 'later')
DAP_SUBS = (('records', ''), ('approved_proposals', ''), ('b04_parts', '#B04-part'), ('parts', '#print-part'))
DAP_OTHER = ('record', 'source', 'scope', 'rules', 'note', 'register_snapshot', 'fe_links')


def carried_items(dap):
    """Every record of a downstream_admission_preconditions section, keyed, with the package before which it is due."""
    items = {}
    if not isinstance(dap, dict):
        return items
    unknown = sorted(k for k in dap if k not in DAP_GROUPS + DAP_OTHER)
    if unknown:
        raise GateError('downstream_admission_preconditions has sections this gate does not read (records there would be skipped): ' + ', '.join(unknown))
    for group in DAP_GROUPS:
        g = dap.get(group) or {}
        if not isinstance(g, dict):
            raise GateError('downstream_admission_preconditions.%s is not an object' % group)
        unknown = sorted(k for k in g if k not in [x for x, _ in DAP_SUBS] + ['note'])
        if unknown:
            raise GateError('downstream_admission_preconditions.%s has keys this gate does not read: %s' % (group, ', '.join(unknown)))
        for sub, suffix in DAP_SUBS:
            rows = g.get(sub) or []
            if not isinstance(rows, list):
                raise GateError('downstream_admission_preconditions.%s.%s is not a list' % (group, sub))
            for r in rows:
                if not isinstance(r, dict) or not isinstance(r.get('id'), str) or not r['id'].strip():
                    raise GateError('downstream_admission_preconditions.%s.%s has a record without an id' % (group, sub))
                # fourth review: an id listed twice keeps its EARLIEST due point (a later copy cannot postpone it)
                merge_due(items, r['id'] + suffix, first_package(r.get('needed_before')))
    links = dap.get('fe_links') or {}
    if not isinstance(links, dict):
        raise GateError('downstream_admission_preconditions.fe_links is not an object')
    for fe, link in links.items():
        merge_due(items, fe, first_package(link.get('disposition_before_migration_of') if isinstance(link, dict) else None))
    return items


def merge_due(items, key, due):
    """Record key as due at `due` unless it is already due earlier (fifth review: across lists, sections and files)."""
    if key not in items or ORDER[due] < ORDER[items[key]]:
        items[key] = due


def ancestors(pkg, master):
    """Every package this one depends on, directly or through others, nearest first (DAG depends_on)."""
    out, todo = [], list(master['packages'][pkg]['depends_on'])
    while todo:
        d = todo.pop(0)
        if d not in out:
            out.append(d)
            todo.extend(master['packages'].get(d, {}).get('depends_on', []))
    return out


def owner_of(master):
    return {t: p for p, d in master['packages'].items() for t in d['tables']}


def section(gov, *path):
    cur = gov
    for i, k in enumerate(path):
        if cur is not None and not isinstance(cur, dict):
            raise GateError('malformed governance: %s is not an object' % ('.'.join(path[:i]) or 'the file'))
        cur = cur.get(k) if isinstance(cur, dict) else None
    if cur is not None and not isinstance(cur, dict):
        raise GateError('%s is not an object' % '.'.join(path))
    return cur if cur is not None else {}


def check(cid, title, findings, **counts):
    return {'id': cid, 'title': title, 'ok': not findings, 'findings': findings, **counts}


# ------------------------------------------------------------------ admission
UNLABELLED_LEGACY = ('B02',)


def _legacy_transition(pkg, dep, rc, req, pins):
    """A1 transition rule (MC04 final ruling 2026-12-11 section 0; see LEGACY_TECHNICAL_EXITS): the findings for one predecessor receipt."""
    out = []
    pin = pins.get(dep)
    if pin is None:
        if rc.get('exit_scope') == LEGACY_SCOPE:
            labelled = sorted(k for k, v in pins.items() if isinstance(v, dict) and v.get('labelled') is True)
            out.append(('%s: the legacy scoped technical exit is grandfathered for %s only; no later package may use it' % (dep, '/'.join(labelled))) if labelled
                       else ('%s: the legacy scoped technical exit is not grandfathered for any package; no later package may use it' % dep))
        else:
            out.append('%s: no current-policy final exit gate exists yet (real synthetic positives, all due screens, protected preview evidence); '
                       'a technical exit receipt alone does not admit a successor' % dep)
        return out
    if not isinstance(pin, dict):
        out.append('%s: its legacy pin is malformed (not an object); no current-policy final exit gate exists yet' % dep)
        return out
    if pin.get('successor') != pkg:
        out.append('%s: its legacy receipt admits only %s, not %s' % (dep, pin.get('successor'), pkg))
    if snapshot_digest(rc) != pin.get('receipt_sha256'):
        out.append('%s: its exit receipt differs from the pinned legacy receipt (receipt history is immutable; append successor records instead)' % dep)
    if pin.get('labelled') is not True:
        if dep not in UNLABELLED_LEGACY:
            out.append('%s: an unlabelled legacy receipt is accepted only for %s, whose receipt predates the transition rule' % (dep, '/'.join(UNLABELLED_LEGACY)))
        return out
    for key, value in LEGACY_LABELS.items():
        if not (type(rc.get(key)) is type(value) and rc.get(key) == value):
            out.append('%s: its legacy receipt must say %s = %s' % (dep, key, json.dumps(value)))
    br = rc.get('predecessor_bridge')
    obligations = [o.get('id') for o in br.get('catch_up_obligations', [])] if isinstance(br, dict) and isinstance(br.get('catch_up_obligations'), list) \
        and all(isinstance(o, dict) for o in br['catch_up_obligations']) else None
    if not isinstance(br, dict) or br.get('successor') != pkg or not obligations or not all(isinstance(i, str) and is_real_text(i) for i in obligations) \
            or len(set(obligations)) != len(obligations):
        out.append('%s: its legacy receipt has no predecessor_bridge naming %s and its catch-up obligations (unique ids)' % (dep, pkg))
        return out
    ack = (req.get('predecessor_transition') or {}).get(dep) if isinstance(req.get('predecessor_transition'), dict) else None
    want = {'receipt_scope': LEGACY_SCOPE, 'receipt_sha256': pin.get('receipt_sha256'), 'catch_up_obligations': obligations}
    if ack != want:
        out.append('%s: the admission does not acknowledge the legacy transition and every catch-up obligation of the bridge '
                   '(package_gate.admission.predecessor_transition.%s = %s)' % (dep, dep, json.dumps(want)))
    return out


def _admission(pkg, master, repo):
    if pkg not in master['packages'] or ORDER[pkg] < 3:
        raise GateError('admission is checked for B03..B12 only, not ' + str(pkg))
    P = master['packages'][pkg]
    gov = governance(repo, pkg)
    req = section(gov, 'package_gate', 'admission')
    absent = [] if req else ['no admission request: governance/%s.json %s' % (pkg, 'has no package_gate.admission' if gov else 'does not exist')]
    owner = owner_of(master)
    made, sql_problems = sql_tables(migration_texts(repo))
    checks = []

    f = []
    for dep in P['depends_on']:
        dg = governance(repo, dep)
        if dg is None:
            f.append('%s: governance/%s.json does not exist' % (dep, dep)); continue
        if dg.get('package_exit') is not True:
            f.append('%s: package_exit is not true' % dep)
        rc = section(dg, 'package_gate', 'exit_receipt')
        if not rc:
            f.append('%s: no package_gate.exit_receipt' % dep)
        else:
            if not repo.is_ancestor(rc.get('commit')):
                f.append('%s: exit receipt commit is not the current commit or an ancestor of it' % dep)
            ev = rc.get('evidence')
            ev = [ev] if isinstance(ev, str) else ev
            if not isinstance(ev, list) or not ev:
                f.append('%s: exit receipt has no evidence' % dep)
            else:
                gone = [x for x in ev if not (isinstance(x, str) and (x.split('#')[0] in repo.files or x.startswith('https://drive.google.com/')))]
                if gone:
                    f.append('%s: exit receipt evidence not in the current commit: %s' % (dep, ', '.join(map(str, gone))))
            f.extend(_legacy_transition(pkg, dep, rc, req, master.get('legacy_technical_exits', LEGACY_TECHNICAL_EXITS)))
        # review R7: the receipt counts only while the predecessor's own exit gate passes at the current commit
        if dep in master['packages'] and ORDER[dep] >= 2:
            er = exit_(dep, master, repo)
            if er['status'] != 'PASS':
                f.append('%s: its exit gate does not pass at the current commit (%s)' % (dep, ', '.join(c['id'] for c in er['checks'] if not c['ok'])))
    checks.append(check('A1', 'predecessor exit receipt', f))

    f, need = [], {}
    for src in P['tables']:
        for cols, target in master['fk_cross'].get(src, []):
            tp = owner.get(target)
            if tp and ORDER[tp] < ORDER[pkg] and target not in made:
                need.setdefault(target, []).append('%s.%s' % (src, cols))
    dec = req.get('earlier_table_decisions') or {}
    for target in sorted(need):
        why = decided(dec.get(target))
        if why:
            f.append('%s (%s, needed by %s) is not created and has %s' % (target, owner[target], ', '.join(sorted(need[target])), why))
    # second review: a migration the parser cannot read exactly fails closed, never counted as creating or not creating
    f += ['migrations: ' + x for x in sql_problems]
    checks.append(check('A2', 'earlier tables this package depends on', f, earlier_tables_not_created=len(need)))

    f, n, fe_disp = [], 0, {}
    snap, pin = {}, master.get('register_snapshot_sha256', REGISTER_SNAPSHOT_SHA256)
    for name, g in [(pkg, gov)] + [(d, governance(repo, d)) for d in ancestors(pkg, master)]:
        s = section(g, 'downstream_admission_preconditions', 'register_snapshot')
        if s and snapshot_digest(s) != pin:
            f.append('governance/%s.json register_snapshot is not the pinned Lane C register; its dispositions give no credit' % name)
        elif s:
            snap.update(s.get('FE') or {})
    for fe, (src, cols, target) in master['fe_edges'].items():
        row = snap.get(fe) or {}
        # reviews R1 and 2: a disposition is a decision only in its accepted form; a deferral (HELD) also needs a real re-entry
        if is_decided_disposition(row):
            fe_disp[(src, cols, target)] = fe
    dec = req.get('forward_fk_dispositions') or {}
    for src in P['tables']:
        for cols, target in master['fk_cross'].get(src, []):
            tp = owner.get(target)
            if (tp is None or ORDER[tp] > ORDER[pkg]) and target not in made:
                n += 1
                key = '%s.%s->%s' % (src, cols, target)
                if (src, cols, target) in fe_disp:
                    continue
                why = decided(dec.get(key))
                if why:
                    f.append('%s (to %s) has no decided Lane C FE disposition and the admission record has %s' % (key, tp or 'an unrouted table', why))
    checks.append(check('A3', 'foreign keys to later packages', f, forward_fks_to_absent_tables=n))

    f, items = [], {}
    own = carried_items(section(gov, 'downstream_admission_preconditions'))
    # third review: every ancestor's list is read (B04 is due records that only B02 carries), not only the direct predecessors'
    for d in ancestors(pkg, master):
        theirs = carried_items(section(governance(repo, d), 'downstream_admission_preconditions'))
        # review R2: the predecessor's list is always read; a successor copy must carry every record of it (DAP-R2, verbatim)
        lost = sorted(k for k in theirs if own and k not in own)
        if lost:
            f.append('governance/%s.json carried list drops %d record(s) of %s: %s' % (pkg, len(lost), d, ', '.join(lost)))
        # second review: a successor copy may not move a predecessor record's due package (postponing it past this admission)
        moved = sorted(k for k in theirs if k in own and own[k] != theirs[k])
        if moved:
            f.append('governance/%s.json carried list changes the due package of %d record(s) of %s: %s' % (
                pkg, len(moved), d, ', '.join('%s (%s -> %s)' % (k, theirs[k], own[k]) for k in moved)))
    for src in [own] + [carried_items(section(governance(repo, d), 'downstream_admission_preconditions')) for d in ancestors(pkg, master)]:
        for k, due in src.items():
            merge_due(items, k, due)
    if not items:
        f.append('no carried list: downstream_admission_preconditions is in neither governance/%s.json nor its predecessors' % pkg)
    due = sorted(k for k, p in items.items() if p and ORDER[p] <= ORDER[pkg])
    rec = req.get('carried_records') or {}
    missing = [k for k in due if decided(rec.get(k))]
    if missing:
        f.append('%d of %d carried records have no stated state: %s' % (len(missing), len(due), ', '.join(missing)))
    checks.append(check('A4', 'carried list states', absent + f, carried_due=len(due)))

    f = []
    plan = req.get('exit_gate_plan') or {}
    for pid, text in gate_parts(pkg, P['exit_gate']):
        if not (isinstance(plan.get(pid), dict) and is_test_list(plan[pid].get('tests'))):
            f.append('exit gate part %s has no planned tests: %s' % (pid, text))
    dod = req.get('dod_plan') or {}
    bad = ['%s (%s)' % (i, decided(dod.get(i))) for i in master['dod_ids'] if decided(dod.get(i))]
    if bad:
        f.append('DoD clauses not prepared: ' + ', '.join(bad))
    tests = req.get('command_tests') or {}
    bad = [a for a in P['actions'] if not is_test_list(tests.get(a))]
    if bad:
        f.append('%d of %d commands have no test list: %s' % (len(bad), len(P['actions']), ', '.join(bad)))
    checks.append(check('A5', 'exit gate, DoD and command test lists prepared', absent + f,
                        exit_gate_parts=len(gate_parts(pkg, P['exit_gate'])), dod_clauses=len(master['dod_ids']), commands=len(P['actions'])))

    oid = req.get('owner_decision_id')
    if not req:
        f = []
    elif isinstance(oid, str) and DECISION_ID.fullmatch(oid):
        f = []
    elif isinstance(oid, str) and STANDING_ID.fullmatch(oid):
        f = standing_decision_findings(oid, pkg, req, repo)
    else:
        f = ['no Owner approval Decision ID (C10-DEC-nnnn, or a registered Owner standing decision)']
    checks.append(check('A6', 'Owner approval Decision ID', absent + f))

    f = []
    mc = req.get('mandatory_controls') or {}
    for k, label in MANDATORY_CONTROLS.items():
        if mc.get(k) != 'ON':
            f.append('mandatory rule %s is %s' % (label, 'not declared' if k not in mc else 'not ON (%r)' % mc.get(k)))
    auth = req.get('authorized_schedules') or {}
    for wf in scheduled_files(repo):
        if not (isinstance(auth.get(wf), str) and DECISION_ID.fullmatch(auth[wf])):
            f.append('%s has a schedule that no Owner decision authorizes' % wf)
    checks.append(check('A7', 'mandatory rules ON', absent + f if req else absent + [x for x in f if 'schedule that' in x]))
    return report('admission', pkg, repo, checks)


# ------------------------------------------------------------------ exit
def _exit(pkg, master, repo):
    if pkg not in master['packages'] or ORDER[pkg] < 2:
        raise GateError('exit is checked for B02..B12 only, not ' + str(pkg))
    P = master['packages'][pkg]
    gov = governance(repo, pkg)
    if gov is None:
        raise GateError('governance/%s.json does not exist at the current commit' % pkg)
    rec = section(gov, 'package_gate', 'exit')
    checks = []

    f = []
    ev = rec.get('exit_gate_evidence') or {}
    for pid, text in gate_parts(pkg, P['exit_gate']):
        e = ev.get(pid)
        if not isinstance(e, dict) or not isinstance(e.get('evidence'), list) or not e['evidence']:
            f.append('%s has no exit-gate evidence recorded in package_gate.exit: %s' % (pid, text)); continue
        gone = [x for x in e['evidence'] if not isinstance(x, str) or x.split('#')[0] not in repo.files]
        if gone:
            f.append('%s evidence not in the current commit: %s' % (pid, ', '.join(map(str, gone))))
        if not repo.is_ancestor(e.get('commit')):
            f.append('%s evidence commit is not the current commit or an ancestor of it' % pid)
    checks.append(check('E1', 'exit gate evidence at the current commit', f, exit_gate_parts=len(gate_parts(pkg, P['exit_gate']))))

    f, cross = [], []
    marks = rec.get('workflows') or {}
    for wf, (own, required) in sorted(master['workflows'].items()):
        if pkg in required and any(ORDER[r] > ORDER[pkg] for r in required):
            cross.append(wf)
            # Owner decision 2026-12-07: the workflow's record has a fixed state; free text ("PARTIAL: ...") is no record
            why = decided(marks.get(wf))
            if why:
                f.append('%s (owner %s, packages %s) has %s' % (wf, own, '/'.join(required), why))
    checks.append(check('E2', 'cross-package workflows have a fixed-state record', f, cross_package_workflows=len(cross)))

    f, held = [], held_items(gov)
    for h in P['held_contracts']:
        held['held_contract:' + h] = None
    snap = section(gov, 'downstream_admission_preconditions', 'register_snapshot')
    pin = master.get('register_snapshot_sha256', REGISTER_SNAPSHOT_SHA256)
    # third review: the register is read only as the pinned Lane C register (as A3 does); B02 carries it, so it may not go missing
    if snap and snapshot_digest(snap) != pin:
        f.append('governance/%s.json register_snapshot is not the pinned Lane C register (%s); its HELD rows cannot be read' % (pkg, pin[:12]))
    elif not snap and pkg == 'B02':
        f.append('governance/B02.json has no register_snapshot: the Lane C register it carries is missing')
    for kind, field in (('C', 'state'), ('FE', 'disposition')):
        for rid, r in (snap.get(kind) or {}).items():
            src = (r.get('pkg') or '').split('→')[0]
            if pkg in src.split('/') and HELD_WORD.search(str(r.get(field, '')).upper()):
                held[rid] = r.get('re_entry')
    re_entry = rec.get('held_reentry') or {}
    if not isinstance(re_entry, dict):
        raise GateError('malformed governance: package_gate.exit.held_reentry is not an object')
    for k in sorted(held):
        why = decided(re_entry.get(k))
        if why:
            f.append('HELD item %s has %s' % (k, why))
    checks.append(check('E3', 'HELD items have a fixed-state record with re-entry', f, held_items=len(held)))
    return report('exit', pkg, repo, checks)


def _guarded(fn, pkg, master, repo):
    """A governance record of the wrong shape (a list where an object belongs, a number where a text belongs) is a tool error (exit 2),
    never a crash and never a PASS (second review)."""
    try:
        return fn(pkg, master, repo)
    except GateError:
        raise
    except (AttributeError, KeyError, TypeError, IndexError, ValueError, RecursionError) as e:
        raise GateError('malformed governance for %s: %s: %s' % (pkg, type(e).__name__, e))


def admission(pkg, master, repo):
    return _guarded(_admission, pkg, master, repo)


def exit_(pkg, master, repo):
    return _guarded(_exit, pkg, master, repo)


REENTRY_FIELDS = ('re_entry', 're_entry_condition', 'reentry')
LABEL_FIELDS = ('id', 'action', 'task_id', 'name')


def has_held(s):
    return isinstance(s, str) and (bool(HELD_WORD.search(s.upper())) or HELD_BN in s)


def is_held_key(k):
    """A key that names held things: 'held', 'held_ids', 'HELD', 'held_actions', 'স্থগিত' ... (not 'withheld')."""
    words = re.findall(r'[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+', str(k))
    return any(w.lower() == 'held' for w in words) or HELD_BN in str(k)


PACKAGE_GATE_RECORDS = ('admission', 'exit', 'exit_receipt')


def held_items(gov):
    """Every HELD item the governance file records, wherever it is written (second and third reviews):
    - under a held key ('held', 'held_ids', 'held_actions', 'স্থগিত' ...): every string, every list element and every entry of an object
      is an item (top-level 'held' strings keep the string itself as their key);
    - an object with HELD or স্থগিত in one of its own text fields, or with a HELD key, is one item; its condition is its re_entry field;
    - any other text carrying HELD or স্থগিত is an item keyed by its path.
    Only two places are not read here: the Lane C register snapshot of downstream_admission_preconditions (read in E3, pinned and filtered
    to this package) and the records this gate itself reads in package_gate (admission, exit, exit_receipt). List positions carry the
    element's id/action/task_id/name, and a repeated key gets #2, #3, so no item is ever hidden behind another."""
    out = {}

    def label(o, i):
        if isinstance(o, dict):
            name = next((o[k] for k in LABEL_FIELDS if isinstance(o.get(k), str) and o[k].strip()), None)
            if name:
                return '%d:%s' % (i, name)
        return str(i)

    def put(key, cond):
        k, n = key, 2
        while k in out:
            k, n = '%s#%d' % (key, n), n + 1
        out[k] = cond

    def cond_of(o):
        return next((o[k] for k in REENTRY_FIELDS if isinstance(o.get(k), str)), None) if isinstance(o, dict) else None

    def skip(path, k):
        return (path == ['downstream_admission_preconditions'] and k == 'register_snapshot') or (path == ['package_gate'] and k in PACKAGE_GATE_RECORDS)

    def walk(o, path, under_held=False):
        if isinstance(o, dict):
            own = [k for k, v in o.items() if (k not in REENTRY_FIELDS and has_held(v)) or has_held(str(k)) and not is_held_key(k)]
            if own and path:
                put('.'.join(path), cond_of(o))
            elif own:
                for k in own:
                    put(str(k), cond_of(o))
            for k, v in o.items():
                if skip(path, k) or (k in own and isinstance(v, str)) or (k in REENTRY_FIELDS and isinstance(v, str)):
                    continue
                p = path + [str(k)]
                if under_held:
                    put('.'.join(p), cond_of(v))
                walk(v, p, is_held_key(k))
        elif isinstance(o, list):
            for i, v in enumerate(o):
                p = path + [label(v, i)]
                if under_held and isinstance(v, str):
                    put(v if path == ['held'] else '.'.join(path + [str(i)]) + ':' + v, None)
                    continue
                if under_held:
                    put('.'.join(p), cond_of(v))
                walk(v, p, False)
        elif isinstance(o, str) and path:
            if under_held:
                put('.'.join(path) + ':' + o, None)
            elif has_held(o):
                put('.'.join(path), None)
        elif under_held and path and o not in (None, False, 0):
            put('.'.join(path), None)
    if not isinstance(gov, dict):
        raise GateError('malformed governance: the file is not a JSON object')
    walk(gov, [])
    return out


def report(gate, pkg, repo, checks):
    return {'gate': gate, 'package': pkg, 'commit': repo.head, 'master_extract_sha256': MASTER_EXTRACT_SHA256,
            'status': 'PASS' if all(c['ok'] for c in checks) else 'BLOCKED', 'checks': checks,
            'note': 'A check only; it admits nothing and changes nothing.'}


def summary(r, limit=6):
    lines = ['%s %s at %s: %s' % (r['package'], r['gate'], r['commit'][:12], r['status'])]
    for c in r['checks']:
        extra = ', '.join('%s=%s' % (k, v) for k, v in c.items() if k not in ('id', 'title', 'ok', 'findings'))
        lines.append('  %s %-4s %s%s' % (c['id'], 'ok' if c['ok'] else 'FAIL', c['title'], ' (%s)' % extra if extra else ''))
        for x in c['findings'][:limit]:
            lines.append('       - ' + (x if len(x) <= 220 else x[:217] + '...'))
        if len(c['findings']) > limit:
            lines.append('       - ... %d more' % (len(c['findings']) - limit))
    return '\n'.join(lines)


# ------------------------------------------------------------------ self-test (synthetic; no Master file, no git)
class FakeRepo:
    def __init__(self, files, ancestors=()):
        self.head = 'f' * 40
        self.files_text = dict(files)
        self.files = set(files)
        self.ancestors = set(ancestors) | {self.head}

    def read(self, path):
        return self.files_text.get(path)

    def is_ancestor(self, commit):
        return commit in self.ancestors


def _fixture():
    """A three-package synthetic Master (B02 -> B03 -> B04) and a repo in which B03 admission and B02 exit both PASS."""
    m = {'packages': {p: {'depends_on': [], 'exit_gate': '', 'tables': [], 'actions': [], 'workflows': [], 'held_contracts': []} for p in PACKAGES},
         'fk_cross': {'s3.a': [['p_id', 's2.p'], ['q_id', 's2.q'], ['x_id', 's4.x'], ['y_id', 's4.y'], ['z_id', 's4.z']]},
         'workflows': {'WF-ONE': ['B02', ['B02']], 'WF-SPAN': ['B02', ['B02', 'B03']], 'WF-LATER': ['B04', ['B02', 'B04']]},
         'dod_ids': ['1', '2'], 'fe_edges': {'FE-901': ['s3.a', 'x_id', 's4.x']}, 'sources': {}}
    m['packages']['B02'].update(depends_on=['B01'], exit_gate='alpha, beta; gamma.', tables=['s2.p', 's2.q'], held_contracts=['HeldThing@v1'])
    m['packages']['B03'].update(depends_on=['B02'], exit_gate='one, two', tables=['s3.a'], actions=['DoA', 'DoB'])
    m['packages']['B04'].update(depends_on=['B03'], tables=['s4.x', 's4.y', 's4.z'])
    ok = {'state': 'CLOSED', 'evidence': 'tests/e.mjs'}
    dap = {'before_b02_exit': {'records': [{'id': 'C900', 'needed_before': 'B02 exit'}]},
           'before_b03_admission': {'records': [{'id': 'C901', 'needed_before': 'B03 admission'}],
                                    'approved_proposals': [{'id': 'AP-90', 'needed_before': 'B03 admission'}]},
           'before_b04_admission': {'records': [{'id': 'C902', 'needed_before': 'B04 admission'}], 'b04_parts': [{'id': 'C901', 'needed_before': 'B04 admission'}]},
           'later': {'records': [{'id': 'C903', 'needed_before': 'B11'}], 'parts': [{'id': 'C904', 'needed_before': 'each (B05/B06)'}]},
           'fe_links': {'FE-901': {'disposition_before_migration_of': 'B03'}, 'FE-902': {'disposition_before_migration_of': 'B04'}},
           'register_snapshot': {'C': {'C900': {'state': 'HELD x', 'pkg': 'B02/B03', 're_entry': 'B03 first use'}},
                                 'FE': {'FE-901': {'disposition': 'HELD', 'pkg': 'B03→B04', 're_entry': 'B04 parent'}}}}
    b02 = {'package_exit': True, 'held': ['writers'], 'downstream_admission_preconditions': dap,
           'package_gate': {'exit_receipt': {'commit': 'a' * 40, 'evidence': ['tests/e.mjs']},
                            'exit': {'exit_gate_evidence': {i: {'evidence': ['tests/e.mjs'], 'commit': 'a' * 40} for i in ('B02-EG-01', 'B02-EG-02', 'B02-EG-03')},
                                     'workflows': {'WF-SPAN': {'state': 'DEFERRED_WITH_REASON', 'reason': 'GL posting is B03', 're_entry': 'B03 admission'},
                                                   'WF-LATER': {'state': 'DEFERRED_WITH_REASON', 'reason': 'stock is B04', 're_entry': 'B04 admission'}},
                                     'held_reentry': {'writers': {'state': 'HELD', 'reason': 'needs authority', 're_entry': 'after their dependency'},
                                                      'held_contract:HeldThing@v1': {'state': 'HELD', 'reason': 'contract v1', 're_entry': 'B05 admission'},
                                                      'C900': {'state': 'HELD', 'reason': 'register row', 're_entry': 'B03 first use'}}}}}
    b03 = {'package_gate': {'admission': {
        'owner_decision_id': 'C10-DEC-0099',
        'earlier_table_decisions': {'s2.q': {'state': 'DEFERRED_WITH_REASON', 'reason': 'built in slice later', 're_entry': 'FK added then'}},
        'forward_fk_dispositions': {'s3.a.y_id->s4.y': {'state': 'DEFERRED_WITH_REASON', 'reason': 'optional link', 're_entry': 'B04 adds s4.y'}},
        'carried_records': {k: dict(ok) for k in ('C900', 'C901', 'AP-90', 'FE-901')},
        'exit_gate_plan': {'B03-EG-01': {'tests': ['tests/one.mjs']}, 'B03-EG-02': {'tests': ['tests/two.mjs']}},
        'dod_plan': {'1': dict(ok), '2': {'state': 'DEFERRED_WITH_REASON', 'reason': 'no UI', 're_entry': 'first UI package'}},
        'command_tests': {'DoA': ['tests/one.mjs'], 'DoB': ['tests/two.mjs']},
        'mandatory_controls': {k: 'ON' for k in MANDATORY_CONTROLS}}}}
    files = {'governance/B02.json': b02, 'governance/B03.json': b03, 'tests/e.mjs': 'x',
             'migrations/001_a.sql': 'CREATE TABLE s2.p (id int); CREATE TABLE IF NOT EXISTS s4.z (id int);',
             '.github/workflows/ci.yml': 'on:\n  push:\n'}
    m['register_snapshot_sha256'] = snapshot_digest(dap['register_snapshot'])
    m['legacy_technical_exits'] = {'B02': {'receipt_sha256': snapshot_digest(b02['package_gate']['exit_receipt']), 'labelled': False, 'successor': 'B03'}}
    return m, files


def _repin(m, d):
    """Re-pin the fixture snapshot after a case edits it, so the case tests its own point and not the pin."""
    m['register_snapshot_sha256'] = snapshot_digest(d['governance/B02.json']['downstream_admission_preconditions']['register_snapshot'])


def _run(gate, pkg, m, files, ancestors=('a' * 40,)):
    text = {k: (json.dumps(v) if isinstance(v, (dict, list)) else v) for k, v in files.items()}
    r = (admission if gate == 'admission' else exit_)(pkg, m, FakeRepo(text, ancestors))
    return r['status'], sorted(c['id'] for c in r['checks'] if not c['ok'])


def self_test():
    import copy
    cases = []

    def case(name, gate, pkg, mutate, expect, ancestors=('a' * 40,)):
        m, files = _fixture()
        mutate(m, files)
        got = _run(gate, pkg, m, files, ancestors)
        cases.append((name, got == expect, got, expect))

    adm = lambda d: d['governance/B03.json']['package_gate']['admission']
    ext = lambda d: d['governance/B02.json']['package_gate']['exit']
    P, B = 'PASS', 'BLOCKED'
    case('admission: complete request passes', 'admission', 'B03', lambda m, d: None, (P, []))
    case('A1 predecessor package_exit false', 'admission', 'B03', lambda m, d: d['governance/B02.json'].update(package_exit=False), (B, ['A1']))
    case('A1 predecessor receipt commit not an ancestor', 'admission', 'B03', lambda m, d: None, (B, ['A1']), ancestors=())
    case('A1 predecessor receipt missing', 'admission', 'B03', lambda m, d: d['governance/B02.json']['package_gate'].pop('exit_receipt'), (B, ['A1']))
    case('A1 predecessor governance missing (its carried list and FE register go too)', 'admission', 'B03', lambda m, d: d.pop('governance/B02.json'), (B, ['A1', 'A3', 'A4']))
    case('A2 earlier table not created, no decision', 'admission', 'B03', lambda m, d: adm(d)['earlier_table_decisions'].clear(), (B, ['A2']))
    case('A2 deferred without a reason', 'admission', 'B03', lambda m, d: adm(d)['earlier_table_decisions']['s2.q'].pop('reason'), (B, ['A2']))
    case('A2 created by a migration needs no decision', 'admission', 'B03',
         lambda m, d: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', 'create table s2.q (id int);')), (P, []))
    case('A3 forward FK without any disposition', 'admission', 'B03', lambda m, d: adm(d)['forward_fk_dispositions'].clear(), (B, ['A3']))
    case('A3 FE disposition removed from the register', 'admission', 'B03',
         lambda m, d: (d['governance/B02.json']['downstream_admission_preconditions']['register_snapshot']['FE']['FE-901'].update(disposition=''), _repin(m, d)), (B, ['A3']))
    case('A3 target already created needs no disposition', 'admission', 'B03',
         lambda m, d: (adm(d)['forward_fk_dispositions'].clear(), d.__setitem__('migrations/003_c.sql', 'CREATE TABLE s4.y (id int);')), (P, []))
    case('A3 unrouted target needs a disposition', 'admission', 'B03', lambda m, d: m['fk_cross']['s3.a'].append(['w_id', 'zz.unrouted']), (B, ['A3']))
    case('A4 carried record missing', 'admission', 'B03', lambda m, d: adm(d)['carried_records'].pop('AP-90'), (B, ['A4']))
    case('A4 carried state without evidence', 'admission', 'B03', lambda m, d: adm(d)['carried_records']['C900'].pop('evidence'), (B, ['A4']))
    case('A4 carried record deferred with a reason passes', 'admission', 'B03',
         lambda m, d: adm(d)['carried_records'].__setitem__('C901', {'state': 'DEFERRED_WITH_REASON', 'reason': 'B04 part', 're_entry': 'B04 admission'}), (P, []))
    case('A4 later records are not due yet', 'admission', 'B03', lambda m, d: [adm(d)['carried_records'].pop(k, None) for k in ('C902', 'C903', 'FE-902')], (P, []))
    case('A5 exit gate part without tests', 'admission', 'B03', lambda m, d: adm(d)['exit_gate_plan'].pop('B03-EG-02'), (B, ['A5']))
    case('A5 DoD N/A without a reason', 'admission', 'B03', lambda m, d: adm(d)['dod_plan']['2'].pop('reason'), (B, ['A5']))
    case('A5 command without a test list', 'admission', 'B03', lambda m, d: adm(d)['command_tests'].__setitem__('DoB', []), (B, ['A5']))
    case('A6 no Owner decision id', 'admission', 'B03', lambda m, d: adm(d).pop('owner_decision_id'), (B, ['A6']))
    case('A6 malformed decision id', 'admission', 'B03', lambda m, d: adm(d).__setitem__('owner_decision_id', 'C10-DEC-12'), (B, ['A6']))
    # A6 standing decision (MC04 B02 exit ruling Part C A6). A synthetic standing entry is registered for these cases only.
    std_txt = 'synthetic standing instruction text'
    std_sha = hashlib.sha256(std_txt.encode('utf-8')).hexdigest()
    std_id = 'C10-OWNER-STANDING-2000-01-01-' + std_sha[:12]
    std_ruling = 'https://drive.google.com/file/d/' + 'M' * 33 + '/view'

    std_rec = {'owner_verbatim': std_txt, 'application': ['synthetic application']}

    def standing(d, oid=std_id, text=std_txt, verification=True, scope='B03 synthetic package admission', vid=None, by='MC04', ruling=std_ruling):
        d['governance/B02.json']['foundation_closure_register'] = {'standing_test': dict(std_rec, owner_verbatim=text)}
        adm(d)['owner_decision_id'] = oid
        if verification:
            adm(d)['owner_decision_verification'] = {'decision_id': vid or oid, 'verified_by': by, 'ruling': ruling, 'scope': scope}

    STANDING_DECISIONS[std_id] = {'file': 'governance/B02.json', 'path': ('foundation_closure_register', 'standing_test'), 'owner_verbatim_sha256': std_sha,
                                  'record_sha256': record_digest(std_rec)}
    try:
        case('A6 standing decision: exact ID, verified record, MC04 binding', 'admission', 'B03', lambda m, d: standing(d), (P, []))
        case('A6 standing decision: unregistered ID of the standing form', 'admission', 'B03',
             lambda m, d: standing(d, oid='C10-OWNER-STANDING-2000-01-01-' + 'f' * 12), (B, ['A6']))
        case('A6 standing decision: registered ID, other date', 'admission', 'B03',
             lambda m, d: standing(d, oid='C10-OWNER-STANDING-2000-01-02-' + std_sha[:12]), (B, ['A6']))
        case('A6 standing decision: record altered', 'admission', 'B03', lambda m, d: standing(d, text=std_txt + '.'), (B, ['A6']))
        case('A6 standing decision: written application altered (owner text unchanged)', 'admission', 'B03',
             lambda m, d: (standing(d), d['governance/B02.json']['foundation_closure_register']['standing_test'].__setitem__('application', ['widened'])), (B, ['A6']))
        case('A6 standing decision: placeholder ruling link', 'admission', 'B03',
             lambda m, d: standing(d, ruling='https://drive.google.com/file/d/' + '_' * 33 + '/view'), (B, ['A6']))
        case('A6 standing decision: record absent', 'admission', 'B03',
             lambda m, d: (standing(d), d['governance/B02.json'].pop('foundation_closure_register')), (B, ['A6']))
        case('A6 standing decision: no MC04 verification', 'admission', 'B03', lambda m, d: standing(d, verification=False), (B, ['A6']))
        case('A6 standing decision: verification for another ID', 'admission', 'B03',
             lambda m, d: standing(d, vid='C10-OWNER-STANDING-2000-01-01-' + 'e' * 12), (B, ['A6']))
        case('A6 standing decision: verification not by MC04', 'admission', 'B03', lambda m, d: standing(d, by='Lead'), (B, ['A6']))
        case('A6 standing decision: verification without a ruling link', 'admission', 'B03', lambda m, d: standing(d, ruling='TBD'), (B, ['A6']))
        case('A6 standing decision: scope altered', 'admission', 'B03', lambda m, d: standing(d, scope='B03 package admission'), (B, ['A6']))
        case('A6 standing decision: scope of another package', 'admission', 'B03', lambda m, d: standing(d, scope='B04 synthetic package admission'), (B, ['A6']))
        case('A6 legacy ID still passes with a standing verification present', 'admission', 'B03',
             lambda m, d: (standing(d), adm(d).__setitem__('owner_decision_id', 'C10-DEC-0099')), (P, []))
        case('A7 a schedule authorized by a standing ID is still refused', 'admission', 'B03',
             lambda m, d: (standing(d), d.__setitem__('.github/workflows/ci.yml', 'on:\n  schedule:\n'),
                           adm(d).__setitem__('authorized_schedules', {'.github/workflows/ci.yml': std_id})), (B, ['A7']))
        case('E3 a record decision_id that is a standing ID is still refused', 'exit', 'B02',
             lambda m, d: ext(d)['held_reentry']['writers'].__setitem__('decision_id', std_id), (B, ['E3']))
    finally:
        STANDING_DECISIONS.pop(std_id, None)
    for sid, reg in STANDING_DECISIONS.items():
        mt = STANDING_ID.fullmatch(sid)
        cases.append(('A6 registry: %s is a standing ID ending with its record digest prefix' % sid,
                      bool(mt) and mt.group(2) == reg['owner_verbatim_sha256'][:12] and len(reg.get('record_sha256', '')) == 64, None, None))
    case('A7 mandatory rule OFF', 'admission', 'B03', lambda m, d: adm(d)['mandatory_controls'].__setitem__('SYNTHETIC_ONLY', 'OFF'), (B, ['A7']))
    case('A7 mandatory rule missing', 'admission', 'B03', lambda m, d: adm(d)['mandatory_controls'].pop('TENANT_ISOLATION'), (B, ['A7']))
    case('A7 unauthorized schedule', 'admission', 'B03', lambda m, d: d.__setitem__('.github/workflows/ci.yml', 'on:\n  schedule:\n    - cron: "0 0 * * *"\n'), (B, ['A7']))
    case('A7 schedule authorized by an Owner decision', 'admission', 'B03',
         lambda m, d: (d.__setitem__('.github/workflows/ci.yml', 'on:\n  schedule:\n'), adm(d).__setitem__('authorized_schedules', {'.github/workflows/ci.yml': 'C10-DEC-0099'})), (P, []))
    case('no admission request at all', 'admission', 'B03', lambda m, d: d.pop('governance/B03.json'), (B, ['A2', 'A3', 'A4', 'A5', 'A6', 'A7']))
    case('exit: complete record passes', 'exit', 'B02', lambda m, d: None, (P, []))
    case('E1 exit gate part without evidence', 'exit', 'B02', lambda m, d: ext(d)['exit_gate_evidence'].pop('B02-EG-03'), (B, ['E1']))
    case('E1 evidence file not in the current commit', 'exit', 'B02', lambda m, d: d.pop('tests/e.mjs'), (B, ['E1']))
    case('E1 evidence commit not an ancestor', 'exit', 'B02', lambda m, d: None, (B, ['E1']), ancestors=())
    case('E2 cross-package workflow without a record', 'exit', 'B02', lambda m, d: ext(d)['workflows'].pop('WF-SPAN'), (B, ['E2']))
    case('E3 governance HELD item without re-entry', 'exit', 'B02', lambda m, d: ext(d)['held_reentry'].pop('writers'), (B, ['E3']))
    case('E3 held contract without re-entry', 'exit', 'B02', lambda m, d: ext(d)['held_reentry'].pop('held_contract:HeldThing@v1'), (B, ['E3']))
    case('E3 register HELD row with empty re-entry', 'exit', 'B02',
         lambda m, d: d['governance/B02.json']['downstream_admission_preconditions']['register_snapshot']['C']['C900'].update(re_entry=''), (B, ['E3']))
    # review findings of 245b128 (failing first): each is a way the gate said PASS or "ok" where the Owner's rule says fail
    b02 = lambda d: d['governance/B02.json']
    snapfe = lambda d: b02(d)['downstream_admission_preconditions']['register_snapshot']['FE']
    case('R1 A3 a PROPOSED register disposition is not a decision', 'admission', 'B03',
         lambda m, d: (snapfe(d)['FE-901'].update(disposition='CLOSED_OPTIONAL_LINK PROPOSED / AWAIT_DECISION'), _repin(m, d)), (B, ['A3']))
    case('R1 A3 a HELD register disposition without its re-entry is not a decision', 'admission', 'B03',
         lambda m, d: (snapfe(d)['FE-901'].update(re_entry=''), _repin(m, d)), (B, ['A3']))
    case('R1 A3 a decided register disposition passes', 'admission', 'B03',
         lambda m, d: (snapfe(d)['FE-901'].update(disposition='CLOSED_OPTIONAL_LINK'), _repin(m, d)), (P, []))
    # (third review: an unpinned register also fails the predecessor's E3, so A1 fails with A3)
    case('R1 A3 a register snapshot that is not the pinned register is not read', 'admission', 'B03',
         lambda m, d: b02(d)['downstream_admission_preconditions']['register_snapshot'].__setitem__('C', {}), (B, ['A1', 'A3']))
    case('R2 A4 the successor list cannot drop the predecessor records', 'admission', 'B03',
         lambda m, d: d['governance/B03.json'].__setitem__('downstream_admission_preconditions', {'later': {'records': [{'id': 'C999', 'needed_before': 'B11'}]}})
         or adm(d)['carried_records'].pop('C901'), (B, ['A4']))
    case('R2 A4 an AWAIT_DECISION state is not a decision', 'admission', 'B03',
         lambda m, d: adm(d)['carried_records'].__setitem__('C901', {'state': 'AWAIT_DECISION', 'evidence': 'tests/e.mjs'}), (B, ['A4']))
    case('R3 A7 flow-style workflow schedule', 'admission', 'B03',
         lambda m, d: d.__setitem__('.github/workflows/ci.yml', 'on: { schedule: [ { cron: "0 0 * * *" } ] }\n'), (B, ['A7']))
    case('R3 A7 quoted schedule key', 'admission', 'B03',
         lambda m, d: d.__setitem__('.github/workflows/ci.yml', '"on":\n  "schedule":\n    - "cron": "0 0 * * *"\n'), (B, ['A7']))
    case('R3 A7 worker cron trigger', 'admission', 'B03',
         lambda m, d: d.__setitem__('deploy/worker/wrangler.jsonc', '{ "triggers": { "crons": ["0 0 * * *"] } }'), (B, ['A7']))
    case('R3 A7 database cron job', 'admission', 'B03',
         lambda m, d: d.__setitem__('migrations/009_job.sql', "SELECT cron.schedule('nightly', '0 0 * * *', 'SELECT 1');"), (B, ['A7']))
    case('R4 A2 a commented-out CREATE TABLE creates nothing', 'admission', 'B03',
         lambda m, d: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', '-- CREATE TABLE s2.q (id int);\n/* CREATE TABLE s2.q (x int); */')), (B, ['A2']))
    case('R4 A2 a dropped table is not created', 'admission', 'B03',
         lambda m, d: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', 'CREATE TABLE s2.q (id int);'),
                       d.__setitem__('migrations/003_c.sql', 'DROP TABLE s2.q;')), (B, ['A2']))
    case('R6 E3 a HELD foundation action without re-entry', 'exit', 'B02',
         lambda m, d: b02(d).__setitem__('foundation_closure_register', {'actions': {'ChangeEntitlement': {'milestone': 'HELD B-14 writer', 'reason': 'needs B-14'}}}), (B, ['E3']))
    case('R6 E3 an ACTIVATION_HELD class without re-entry', 'exit', 'B02',
         lambda m, d: b02(d).__setitem__('foundation_closure_register', {'actions': {'IssuePlatformInvoice': {'class': 'ACTIVATION_HELD'}}}), (B, ['E3']))
    case('R6 E3 held_ids without re-entry', 'exit', 'B02', lambda m, d: b02(d).__setitem__('rt1_resolution', {'held_ids': ['RT-1-OFFBOARD']}), (B, ['E3']))
    case('R6 E3 a register row whose state contains HELD later in the word', 'exit', 'B02',
         lambda m, d: b02(d)['downstream_admission_preconditions']['register_snapshot']['C'].__setitem__(
             'C905', {'state': 'RESIDUAL_HELD_IF_UNAPPROVED', 'pkg': 'B02', 're_entry': ''}), (B, ['E3']))
    case('R7 A1 the predecessor exit gate must pass at the current commit', 'admission', 'B03',
         lambda m, d: b02(d)['package_gate']['exit']['workflows'].pop('WF-SPAN'), (B, ['A1']))
    case('R7 A1 receipt evidence must exist at the current commit', 'admission', 'B03',
         lambda m, d: (b02(d)['package_gate']['exit_receipt'].__setitem__('evidence', ['no/such/file.md']),
                       m['legacy_technical_exits']['B02'].__setitem__('receipt_sha256', snapshot_digest(b02(d)['package_gate']['exit_receipt']))), (B, ['A1']))
    # second review (843ce45), failing first
    case('S1 A4 a successor copy cannot postpone a predecessor record', 'admission', 'B03',
         lambda m, d: d['governance/B03.json'].__setitem__('downstream_admission_preconditions', dict(
             copy.deepcopy(b02(d)['downstream_admission_preconditions']),
             before_b03_admission={'records': [{'id': 'C901', 'needed_before': 'B11'}], 'approved_proposals': [{'id': 'AP-90', 'needed_before': 'later'}]}))
         or [adm(d)['carried_records'].pop(k) for k in ('C901', 'AP-90')], (B, ['A4']))
    for label, state in (('NEEDS_OWNER_FLAG', 'NEEDS_OWNER_FLAG'), ('TODO', 'TODO'), ('Bengali proposed', 'প্রস্তাবিত'), ('IN_REVIEW', 'IN_REVIEW')):
        case('S4 A4 state %s is not a decision' % label, 'admission', 'B03',
             lambda m, d, state=state: adm(d)['carried_records'].__setitem__('C901', {'state': state, 'evidence': 'tests/e.mjs'}), (B, ['A4']))
    case('S3 E3 a placeholder re-entry is no condition', 'exit', 'B02', lambda m, d: ext(d)['held_reentry'].__setitem__('writers', 'TBD'), (B, ['E3']))
    case('S3 E3 AWAIT_DECISION re-entry is no condition', 'exit', 'B02', lambda m, d: ext(d)['held_reentry'].__setitem__('writers', 'AWAIT_DECISION'), (B, ['E3']))
    case('S3 E3 HELD in any field', 'exit', 'B02', lambda m, d: b02(d).__setitem__('x', {'items': [{'id': 'X1', 'decision': 'HELD until B05'}]}), (B, ['E3']))
    case('S3 E3 a held_actions list', 'exit', 'B02', lambda m, d: b02(d).__setitem__('held_actions', ['ChangeEntitlement']), (B, ['E3']))
    case('S3 E3 Bengali held', 'exit', 'B02', lambda m, d: b02(d).__setitem__('x', {'note': 'ফ্র্যাঞ্চাইজ কাজ স্থগিত'}), (B, ['E3']))
    case('S3 E3 HELD inside free text of a record', 'exit', 'B02',
         lambda m, d: b02(d).__setitem__('owner_decision_ap', {'approved': 'AP-01 RT-2 franchise actions HELD; phased exit'}), (B, ['E3']))
    case('S3 E3 duplicate ids do not hide a missing re-entry', 'exit', 'B02',
         lambda m, d: b02(d).__setitem__('x', {'items': [{'id': 'X1', 'state': 'HELD'}, {'id': 'X1', 'state': 'HELD', 're_entry': 'B05 admission'}]}), (B, ['E3']))
    for label, fname, text in (('line comment hiding a block opener', 'migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\n-- legacy /* note\nDROP TABLE s2.q;\n-- */'),
                               ('rename', 'migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\nALTER TABLE s2.q RENAME TO q_old;'),
                               ('set schema', 'migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\nALTER TABLE IF EXISTS s2.q SET SCHEMA old;'),
                               ('drop schema cascade', 'migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\nDROP SCHEMA s2 CASCADE;'),
                               ('create inside a function body', 'migrations/002_b.sql', "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $f$ CREATE TABLE s2.q (id int) $f$;"),
                               ('create inside a string', 'migrations/002_b.sql', "COMMENT ON SCHEMA s2 IS 'CREATE TABLE s2.q (id int)';"),
                               ('drop in a file the name filter skipped', 'migrations/0005_r.sql', 'DROP TABLE s2.p;')):
        case('S5 A2 %s' % label, 'admission', 'B03',
             (lambda m, d, f=fname, t=text: d.__setitem__(f, t)) if 'skipped' in label else
             (lambda m, d, f=fname, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__(f, t))), (B, ['A2']))
    case('S7 A5 placeholder test list', 'admission', 'B03', lambda m, d: adm(d)['exit_gate_plan'].__setitem__('B03-EG-02', {'tests': 'TBD'}), (B, ['A5']))
    case('S7 A5 empty test name', 'admission', 'B03', lambda m, d: adm(d)['command_tests'].__setitem__('DoB', ['']), (B, ['A5']))
    for label, fname, text in (('Deno.cron', 'src/job.ts', "Deno.cron('nightly', '0 0 * * *', () => {});"),
                               ('npm CronJob', 'src/job.mjs', "new CronJob('0 0 * * *', run).start();"),
                               ('cron.job insert', 'migrations/009_job.sql', "INSERT INTO cron.job (schedule, command) VALUES ('0 0 * * *', 'SELECT 1');"),
                               ('pg_cron extension', 'migrations/009_job.sql', 'CREATE EXTENSION IF NOT EXISTS pg_cron;'),
                               ('netlify schedule', 'netlify.toml', '[functions."nightly"]\nschedule = "@daily"\n')):
        case('S8 A7 %s' % label, 'admission', 'B03', lambda m, d, f=fname, t=text: d.__setitem__(f, t), (B, ['A7']))
    for label, fname, text in (('a SQL comment naming pg_cron', 'migrations/009_c.sql', '-- pg_cron is not used; no cron.schedule here\nSELECT 1;'),
                               ('a roster YAML schedule key', 'deploy/roster.yml', 'staff:\n  schedule: weekdays\n'),
                               ('an empty cron list', 'src/x.ts', 'const crons = [];\n')):
        case('S8 A7 not a schedule: %s' % label, 'admission', 'B03', lambda m, d, f=fname, t=text: d.__setitem__(f, t), (P, []))
    # third review (d0c6968), failing first
    for text in ('n/a', 'na', '--', '—', '??', 'none', 'pending', 'later', 'xxx', 'placeholder', 'WIP', 'null'):
        case('T1 A2 placeholder reason %r' % text, 'admission', 'B03',
             lambda m, d, t=text: adm(d)['earlier_table_decisions']['s2.q'].__setitem__('reason', t), (B, ['A2']))
    for text in ('n/a', '???', 'xxx', '---', 'tbc'):
        case('T1 A5 placeholder test name %r' % text, 'admission', 'B03', lambda m, d, t=text: adm(d)['command_tests'].__setitem__('DoB', [t]), (B, ['A5']))
    case('T1 A4 placeholder evidence', 'admission', 'B03', lambda m, d: adm(d)['carried_records']['C900'].__setitem__('evidence', 'n/a'), (B, ['A4']))
    for label, mutate in (('top-level HELD text', lambda d: b02(d).__setitem__('status', 'HELD pending B-14')),
                          ('a string under a held key', lambda d: b02(d).__setitem__('rt1', {'held_ids': 'RT-1-OFFBOARD'})),
                          ('a dict under a held key', lambda d: b02(d).__setitem__('held_actions', {'ChangeEntitlement': {'why': 'needs B-14'}})),
                          ('a dict of strings under a held key', lambda d: b02(d).__setitem__('held_actions', {'ChangeEntitlement': 'needs B-14'})),
                          ('a Bengali held key', lambda d: b02(d).__setitem__('স্থগিত', ['ChangeEntitlement'])),
                          ('HELD as a key', lambda d: b02(d).__setitem__('actions', {'X': {'HELD': True}})),
                          ('a nested register_snapshot key', lambda d: b02(d).__setitem__('notes', {'register_snapshot': {'x': 'HELD until B05'}})),
                          ('a nested reentry key', lambda d: b02(d).__setitem__('notes', {'reentry': {'actions': [{'id': 'X', 'state': 'HELD'}]}})),
                          ('HELD notes inside package_gate', lambda d: b02(d)['package_gate'].__setitem__('notes', {'held': ['X'], 'y': 'HELD'}))):
        case('T3 E3 %s' % label, 'exit', 'B02', lambda m, d, f=mutate: f(d), (B, ['E3']))
    case('T3 E3 a withheld key is not a held key', 'exit', 'B02', lambda m, d: b02(d).__setitem__('withheld_fields', ['x']), (P, []))
    case('T4 E3 an unpinned register row (HELD turned DONE)', 'exit', 'B02',
         lambda m, d: b02(d)['downstream_admission_preconditions']['register_snapshot']['C']['C900'].update(state='DONE', re_entry=''), (B, ['E3']))
    case('T4 E3 a deleted register row', 'exit', 'B02', lambda m, d: b02(d)['downstream_admission_preconditions']['register_snapshot']['C'].pop('C900'), (B, ['E3']))
    case('T4 E3 B02 without its register snapshot', 'exit', 'B02', lambda m, d: b02(d)['downstream_admission_preconditions'].pop('register_snapshot'), (B, ['E3']))

    def b04_admission(m, d):
        d['governance/B03.json']['package_exit'] = True
        d['governance/B03.json']['package_gate']['exit_receipt'] = {'commit': 'a' * 40, 'evidence': ['tests/e.mjs']}
        d['governance/B03.json']['package_gate']['exit'] = {'exit_gate_evidence': {i: {'evidence': ['tests/e.mjs'], 'commit': 'a' * 40} for i in ('B03-EG-01', 'B03-EG-02')}}
        m['packages']['B04']['depends_on'] = ['B03']
        d['governance/B04.json'] = {'downstream_admission_preconditions': {'later': {'records': [{'id': 'X1', 'needed_before': 'B04 admission'}]}},
                                    'package_gate': {'admission': dict(copy.deepcopy(adm(d)), carried_records={'X1': {'state': 'DONE', 'evidence': 'tests/e.mjs'}},
                                                                       exit_gate_plan={}, command_tests={}, earlier_table_decisions={}, forward_fk_dispositions={})}}
    m4, f4 = _fixture()
    b04_admission(m4, f4)
    got = _run('admission', 'B04', m4, f4)
    cases.append(('T5 A4 B04 admission reads the carried list of B02 (an ancestor, not a direct predecessor)', 'A4' in got[1], got, 'A4 in the failed checks'))
    for label, text in (('a dynamic DROP in a DO body', "CREATE TABLE s2.q (id int);\nDO $$ BEGIN EXECUTE format('DROP TABLE %I.%I','s2','q'); END $$;"),
                        ('ALTER SCHEMA RENAME', 'CREATE TABLE s2.q (id int);\nALTER SCHEMA s2 RENAME TO s2_old;'),
                        ('an unqualified DROP under search_path', 'CREATE TABLE s2.q (id int);\nSET search_path = s2; DROP TABLE q;'),
                        ('an unqualified RENAME under search_path', 'CREATE TABLE s2.q (id int);\nSET search_path = s2; ALTER TABLE q RENAME TO q2;'),
                        ('DROP OWNED', 'CREATE TABLE s2.q (id int);\nDROP OWNED BY someone CASCADE;'),
                        ('a CREATE inside a quoted identifier', 'SELECT 1 AS "x CREATE TABLE s2.q (id int)";')):
        case('T6 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', t)), (B, ['A2']))
    case('T6 A2 WITH .. INSERT INTO is not SELECT INTO', 'admission', 'B03',
         lambda m, d: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\nWITH a AS (SELECT 1) INSERT INTO s2.q SELECT * FROM a;')), (P, []))
    case('T8 A7 a binary file is no crash and no schedule', 'admission', 'B03', lambda m, d: d.__setitem__('web/logo.png', b'\x89PNG\r\n\x1a\n\xff\xfe'), (P, []))
    for label, fname, text in (('vercel crons objects', 'vercel.json', '{"crons":[{"path":"/api/x","schedule":"0 5 * * *"}]}'),
                               ('quoted cron.schedule', 'migrations/009_job.sql', "SELECT \"cron\".\"schedule\"('n', '0 0 * * *', 'SELECT 1');"),
                               ('node-schedule', 'src/job.js', "schedule.scheduleJob('0 0 * * *', run);"),
                               ('agenda', 'src/job.js', "agenda.every('1 day', 'x');"),
                               ('APScheduler cron', 'src/job.py', "sched.add_job(run, 'cron', hour=0)"),
                               ('NestJS @Cron', 'src/job.ts', "@Cron('0 0 * * *')\nrun() {}"),
                               ('Worker scheduled(_event', 'src/worker.ts', 'export default { async scheduled(_event, env, ctx) {} }'),
                               ('a crontab file', 'deploy/crontab', '0 0 * * * /bin/run\n'),
                               ('a systemd timer', 'deploy/job.timer', '[Timer]\nOnCalendar=daily\n')):
        case('T9 A7 %s' % label, 'admission', 'B03', lambda m, d, f=fname, t=text: d.__setitem__(f, t), (B, ['A7']))
    for label, value in (('a test name containing unknown', ['tests/b03-unknown-vs-measured-zero.test.mjs']),
                         ('a test name containing awaited', ['tests/awaited-receipt.test.mjs']),
                         ('a test name containing todo', ['tests/todo_list.test.mjs'])):
        case('T10 A5 real %s' % label, 'admission', 'B03', lambda m, d, v=value: adm(d)['command_tests'].__setitem__('DoB', v), (P, []))
    case('T10 A2 a real reason containing the word unknown', 'admission', 'B03',
         lambda m, d: adm(d)['earlier_table_decisions']['s2.q'].__setitem__('reason', 'B03 records unknown values; FK added in B04 slice'), (P, []))
    for label, mutate in (('records under an unknown sub-key', lambda d: b02(d)['downstream_admission_preconditions']['before_b03_admission'].__setitem__('items', [{'id': 'C950', 'needed_before': 'B03 admission'}])),
                          ('an unknown group', lambda d: b02(d)['downstream_admission_preconditions'].__setitem__('before_b03_entry', {'records': [{'id': 'C951', 'needed_before': 'B03 admission'}]})),
                          ('a due point without a package', lambda d: b02(d)['downstream_admission_preconditions']['later']['records'].append({'id': 'C952', 'needed_before': 'before the first writer is admitted'})),
                          ('a lowercase due package', lambda d: b02(d)['downstream_admission_preconditions']['later']['records'].append({'id': 'C953', 'needed_before': 'b03 admission'}))):
        m, files = _fixture()
        mutate(files)
        _repin(m, files)
        try:
            got = _run('admission', 'B03', m, files)
        except GateError:
            got = 'GateError'
        cases.append(('T11 A4 %s is not ignored' % label, got == 'GateError' or 'A4' in got[1], got, 'A4 or a tool error'))
    for name, mutate in (('package_gate as a list', lambda d: d['governance/B03.json'].__setitem__('package_gate', [1])),
                         ('downstream_admission_preconditions as a list', lambda d: b02(d).__setitem__('downstream_admission_preconditions', [1])),
                         ('governance nested 5000 deep', lambda d: d.__setitem__('governance/B03.json', '[' * 5000 + ']' * 5000))):
        m, files = _fixture()
        mutate(files)
        try:
            got = _run('admission', 'B03', m, files)
        except GateError:
            got = 'GateError'
        except BaseException as e:  # noqa: BLE001 - the case is that it must not crash
            got = 'crash: %s' % type(e).__name__
        cases.append(('T12 malformed %s is a tool error' % name, got == 'GateError', got, 'GateError'))
    case('T13 A3 a DEFERRED register disposition without a reason is not a decision', 'admission', 'B03',
         lambda m, d: (snapfe(d)['FE-901'].update(disposition='DEFERRED', re_entry=''), _repin(m, d)), (B, ['A3']))
    # fourth review (23f2fdb), failing first
    case('U1 A2 a quoted ALTER SCHEMA rename', 'admission', 'B03',
         lambda m, d: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\nALTER SCHEMA "s2" RENAME TO s2_old;')), (B, ['A2']))
    for text in ('x', 'a', '1', 'x.', 'to be decided', 'pending decision', 'not yet', 'পরে', 'বাকি', 'নেই'):
        case('U3 A2 placeholder reason %r' % text, 'admission', 'B03',
             lambda m, d, t=text: adm(d)['earlier_table_decisions']['s2.q'].__setitem__('reason', t), (B, ['A2']))
    case('U3 E3 a one-letter re-entry', 'exit', 'B02', lambda m, d: ext(d)['held_reentry'].__setitem__('writers', 'x'), (B, ['E3']))
    for label, text in (('format DROP %s', "CREATE TABLE s2.q (id int);\nDO $$BEGIN EXECUTE format('DROP %s %I.%I','TABLE','s2','q'); END$$;"),
                        ('DROP built by ||', "CREATE TABLE s2.q (id int);\nDO $$BEGIN EXECUTE 'DROP ' || 'TABLE s2.q'; END$$;"),
                        ('a function body that drops a table created later', "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ DROP TABLE s2.q $$;\nCREATE TABLE s2.q (id int);\nSELECT f();")):
        case('U5 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', t)), (B, ['A2']))
    case('U5 A2 a dynamic DROP TRIGGER is not a table removal', 'admission', 'B03',
         lambda m, d: d.__setitem__('migrations/002_b.sql', "DO $$BEGIN EXECUTE format('DROP TRIGGER IF EXISTS t ON %I.%I', 's2', 'p'); END$$;"), (P, []))
    for key in ('heldItems', 'HeldContracts'):
        case('U6 E3 camelCase held key %s' % key, 'exit', 'B02', lambda m, d, k=key: b02(d).__setitem__(k, ['importers']), (B, ['E3']))
    case('V1 A4 a duplicate id cannot postpone its earlier due point', 'admission', 'B03',
         lambda m, d: (b02(d)['downstream_admission_preconditions']['later']['records'].append({'id': 'AP-90', 'needed_before': 'B11'}),
                       adm(d)['carried_records'].pop('AP-90')), (B, ['A4']))
    for label, fname, text in (('scheduled: async', 'src/worker.js', 'export default { scheduled: async (ev, env) => {} }'),
                               ('addEventListener scheduled', 'src/worker.js', "addEventListener('scheduled', (e) => e.waitUntil(run()));"),
                               ('async scheduled(ev', 'src/worker.ts', 'export default { async scheduled(ev, env, ctx) {} }')):
        case('V5 A7 %s' % label, 'admission', 'B03', lambda m, d, f=fname, t=text: d.__setitem__(f, t), (B, ['A7']))
    # U2: a file with a non-ASCII name at a real git HEAD is read (git ls-tree quotes such names unless -z)
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        wf = Path(tmp) / '.github' / 'workflows'
        wf.mkdir(parents=True)
        (wf / 'নাইটলি.yml').write_text('on:\n  schedule:\n    - cron: "0 0 * * *"\n', encoding='utf-8')
        (Path(tmp) / 'logo.png').write_bytes(b'\x89PNG\r\n\x1a\n\xff\xfe')
        for args in (['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 't']):
            subprocess.run(['git', '-C', tmp, *args], check=True, capture_output=True)
        try:
            got = scheduled_files(Repo(tmp))
        except GateError as e:
            got = 'GateError: %s' % e
        cases.append(('U2 A7 a workflow with a non-ASCII file name at a real HEAD is seen (a binary file is skipped)',
                      got == ['.github/workflows/নাইটলি.yml'], got, ['.github/workflows/নাইটলি.yml']))
    # fifth review (c0d66fb), failing first
    for label, text in (('psql \\gexec of a format()ed DROP', "CREATE TABLE s2.q (id int);\nSELECT format('DROP TABLE %I.%I','s2','q') \\gexec"),
                        ('psql \\gexec of a DROP string', "CREATE TABLE s2.q (id int);\nSELECT 'DROP TABLE s2.q' \\gexec"),
                        ('an EXECUTE helper called with a DROP', "CREATE TABLE s2.q (id int);\nCREATE FUNCTION run_sql(cmd text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE cmd; END $$;\nSELECT run_sql('DROP TABLE s2.q');"),
                        ('a procedure called with a RENAME', "CREATE TABLE s2.q (id int);\nCREATE PROCEDURE p(t text) LANGUAGE plpgsql AS $$ BEGIN EXECUTE t; END $$;\nCALL p('ALTER TABLE s2.q RENAME TO gone');")):
        case('W2 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', t)), (B, ['A2']))
    for label, text in (('a RAISE message saying drop', "CREATE FUNCTION g() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'cannot drop a posted row; no ALTER here'; END $$;"),
                        ('ALTER TABLE .. ALTER without COLUMN', "DO $$ BEGIN EXECUTE format('ALTER TABLE %I.%I ALTER id SET NOT NULL', 's2', 'p'); END $$;"),
                        ('ALTER TABLE .. DROP IDENTITY and DROP without COLUMN', "DO $$ BEGIN EXECUTE 'ALTER TABLE s2.p ALTER id DROP IDENTITY'; EXECUTE 'ALTER TABLE s2.p DROP c'; END $$;"),
                        ('a seed text that mentions drop', "INSERT INTO s2.p (id) SELECT 1 WHERE 'drop shipment' IS NOT NULL;")):
        case('W4 A2 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/002_b.sql', t), (P, []))
    for text in ('পরে হবে', 'বাকি আছে', 'সিদ্ধান্ত: পরে'):
        # Owner decision 2026-12-07: the words of a reason are not read; only an exact placeholder value blocks (MC04 reviews meaning)
        case('W5 A2 a reason in words is not read: %r' % text, 'admission', 'B03',
             lambda m, d, t=text: adm(d)['earlier_table_decisions']['s2.q'].__setitem__('reason', t), (P, []))
    for text in ('UI নেই', 'B05', 'যৌথ মালিকানা পরে B05-এ'):
        case('W5 A2 real short reason %r' % text, 'admission', 'B03',
             lambda m, d, t=text: adm(d)['earlier_table_decisions']['s2.q'].__setitem__('reason', t), (P, []))

    def copy_postpones(m, d):
        b04_admission(m, d)
        d['governance/B04.json'].pop('downstream_admission_preconditions')
        d['governance/B04.json']['package_gate']['admission']['carried_records'] = {k: {'state': 'DONE', 'evidence': 'tests/e.mjs'} for k in ('C900', 'C901', 'C902', 'FE-901', 'FE-902', 'C901#B04-part')}
        d['governance/B03.json']['downstream_admission_preconditions'] = {'later': {'approved_proposals': [{'id': 'AP-90', 'needed_before': 'B11'}]}}
    m5, f5 = _fixture()
    copy_postpones(m5, f5)
    got = _run('admission', 'B04', m5, f5)
    cases.append(('W3 A4 a copy in another file cannot postpone a carried record (earliest due point wins)', 'A4' in got[1], got, 'A4 in the failed checks'))
    m6, f6 = _fixture()
    f6['governance/B02.json']['downstream_admission_preconditions']['before_b03_admission']['records'].append({'id': 'FE-901', 'needed_before': 'B03 admission'})
    f6['governance/B02.json']['downstream_admission_preconditions']['fe_links']['FE-901'] = {'disposition_before_migration_of': 'B11'}
    _repin(m6, f6)
    f6['governance/B03.json']['package_gate']['admission']['carried_records'].pop('FE-901')
    got = _run('admission', 'B03', m6, f6)
    cases.append(('W3 A4 an fe_links copy cannot postpone a record of the same id', 'A4' in got[1], got, 'A4 in the failed checks'))
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / 'migrations').mkdir()
        (Path(tmp) / 'migrations' / '001_a.sql').write_bytes(b'-- caf\xe9\nCREATE TABLE s2.p (id int);\n')
        for args in (['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 't']):
            subprocess.run(['git', '-C', tmp, *args], check=True, capture_output=True)
        try:
            migration_texts(Repo(tmp))
            got = 'read'
        except GateError:
            got = 'GateError'
        except BaseException as e:  # noqa: BLE001
            got = 'crash: %s' % type(e).__name__
        cases.append(('W1 a migration that is not UTF-8 is a tool error, not a crash', got == 'GateError', got, 'GateError'))
    # sixth review (ff392e1), failing first
    for label, text in (('an enum label DROP', "CREATE TYPE s2.delivery_mode AS ENUM ('PICKUP','DROP');"),
                        ('a CHECK list with ALTER', "CREATE TABLE s2.k (kind text CHECK (kind IN ('SEW','ALTER','REPAIR')));"),
                        ('a CHECK list of DDL tags', "CREATE TABLE s2.t (tag text CHECK (tag IN ('CREATE TABLE','ALTER TABLE','DROP TABLE')));"),
                        ('an E-string COMMENT', "COMMENT ON TABLE s2.p IS E'Drop table rows only via archive.\\nNever by hand.';"),
                        ('a COMMENT after a long line comment', "COMMENT ON TABLE s2.p IS -- a long explanatory line comment that runs past forty characters\n'Drop table rows only via archive.';")):
        case('X1 A2 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(),
             d.__setitem__('migrations/001_a.sql', d['migrations/001_a.sql'] + '\nCREATE TABLE s2.q (id int);\n' + t)), (P, []))
    for label, text in (('a single-quoted DO body', "CREATE TABLE s2.q (id int);\nDO 'BEGIN DROP TABLE s2.q; END';"),
                        ('an E-quoted DO body with EXECUTE', "CREATE TABLE s2.q (id int);\nDO E'BEGIN EXECUTE ''DROP TABLE s2.q''; END';"),
                        ('a helper string with a second statement', "CREATE TABLE s2.q (id int);\nSELECT run_sql('SET search_path = s2; DROP TABLE q');"),
                        ('a helper string starting with a comment', "CREATE TABLE s2.q (id int);\nSELECT run_sql(' /* x */ DROP TABLE s2.q');"),
                        ('a helper E-string with a tab escape', "CREATE TABLE s2.q (id int);\nSELECT run_sql(E'DROP\\tTABLE s2.q');"),
                        ('psql \\set variable', "CREATE TABLE s2.q (id int);\n\\set d DROP\n:d TABLE s2.q;")):
        case('X4 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', t)), (B, ['A2']))
    # seventh review (b53ca08), failing first
    for label, text in (('DO LANGUAGE plpgsql with a quoted body', "CREATE TABLE s2.q (id int);\nDO LANGUAGE plpgsql 'BEGIN DROP TABLE s2.q; END';"),
                        ('DO LANGUAGE plpgsql with an E-quoted body', "CREATE TABLE s2.q (id int);\nDO LANGUAGE plpgsql E'BEGIN\\n DROP TABLE s2.q;\\nEND';")):
        case('Y1 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', t)), (B, ['A2']))
    for label, text in (('a DROP label in a plpgsql body', "CREATE FUNCTION s2.fee(m text) RETURNS int LANGUAGE plpgsql AS $$BEGIN IF m = 'DROP' THEN RETURN 1; END IF; RETURN 0; END$$;"),
                        ('an ALTER label in a CASE', "CREATE FUNCTION s2.k(k text) RETURNS int LANGUAGE sql AS $$ SELECT CASE k WHEN 'SEW' THEN 7 WHEN 'ALTER' THEN 2 ELSE 3 END $$;"),
                        ('a label in a single-quoted body', "CREATE FUNCTION s2.l() RETURNS text LANGUAGE sql AS 'SELECT ''Drop-off point''::text';")):
        case('Y2 A2 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/002_b.sql', t), (P, []))
    # eighth review (47f110d), failing first
    for label, text in (('a RENAME built with || in a body', "CREATE TABLE s2.q (id int);\nDO $$ BEGIN EXECUTE 'ALTER TABLE s2.' || quote_ident('q') || ' RENAME TO ' || quote_ident('q_old'); END $$;"),
                        ('a SET SCHEMA built with || in a body', "CREATE TABLE s2.q (id int);\nDO $$ BEGIN EXECUTE 'ALTER TABLE s2.q' || ' SET SCHEMA archive'; END $$;"),
                        ('a RENAME built with concat() in a body', "CREATE TABLE s2.q (id int);\nDO $$ BEGIN EXECUTE concat('ALTER TABLE s2.q ', 'RENAME TO q_old'); END $$;"),
                        ('a RENAME built with || at the top level', "CREATE TABLE s2.q (id int);\nSELECT run_sql('ALTER TABLE s2.q' || ' RENAME TO q_old');"),
                        ('DO LANGUAGE with a quoted language name', "CREATE TABLE s2.q (id int);\nDO LANGUAGE 'plpgsql' 'BEGIN DROP TABLE s2.q; END';"),
                        ('DO LANGUAGE with a double-quoted language name', "CREATE TABLE s2.q (id int);\nDO LANGUAGE \"plpgsql\" 'BEGIN DROP TABLE s2.q; END';")):
        case('Z1 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', t)), (B, ['A2']))
    for label, text in (('dollar-quoted RAISE text with an apostrophe', "CREATE FUNCTION s2.note(msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE $n$Owner's note: %$n$, msg; RAISE NOTICE '--------'; END $$;"),
                        ("an E'' string with an escaped quote", "CREATE FUNCTION s2.n2(name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE E'Can\\'t find %', name; RAISE NOTICE '-- end --'; END $$;"),
                        ('a RAISE message starting with DROP', "CREATE FUNCTION s2.g() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'DROP TABLE is not allowed'; END $$;"),
                        ('a RAISE USING MESSAGE', "CREATE FUNCTION s2.h() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION USING MESSAGE = 'Drop materialized view refused'; END $$;")):
        case('Z2 A2 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/002_b.sql', t), (P, []))
    try:
        got = sql_tables({'migrations/001_a.sql': 'DO ' + ''.join('$t%d$ ' % i for i in range(1200)) + ''.join(' $t%d$' % i for i in reversed(range(1200))) + ';'})
        got = 'ok' if isinstance(got, tuple) else got
    except GateError:
        got = 'GateError'
    except BaseException as e:  # noqa: BLE001
        got = 'crash: %s' % type(e).__name__
    cases.append(('Z4 deeply nested bodies are no crash', got in ('ok', 'GateError'), got, 'ok or GateError'))
    # ninth review (4cf2533), failing first
    for label, text in (('a seed label "Rename to ..."', "INSERT INTO s2.p (id) SELECT 1 WHERE 'Rename to a new account name' IS NOT NULL;"),
                        ('a seed label "Set schema defaults"', "INSERT INTO s2.p (id) SELECT 1 WHERE 'Set schema defaults' IS NOT NULL;"),
                        ('a body message "rename to"', "CREATE FUNCTION s2.m() RETURNS text LANGUAGE plpgsql AS $$ DECLARE msg text := 'Please rename to a unique code'; BEGIN RETURN msg; END $$;"),
                        ('an ASSERT message', "CREATE FUNCTION s2.a(n int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN ASSERT n > 0, 'Drop table guard failed'; END $$;"),
                        ('a dollar-quoted RAISE text that reads as SQL', "CREATE FUNCTION s2.r() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE $m$drop table s2.q refused$m$; END $$;")):
        case('AA2 A2 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/002_b.sql', t), (P, []))
    case('AA2 A2 a variable named message hides no removal', 'admission', 'B03',
         lambda m, d: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', "CREATE TABLE s2.q (id int);\nDO $$ DECLARE message text; BEGIN message = 'DROP TABLE s2.q'; EXECUTE message; END $$;")), (B, ['A2']))
    for label, text in (('a pg_cron schedule string in a body', "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN EXECUTE format('SELECT cron.schedule(%L, %L, %L)', 'close-day', '5 0 * * *', 'CALL s2.close_day()'); END IF; END $$;"),
                        ('CREATE EXTENSION pg_cron in an EXECUTE string', "DO $$ BEGIN EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron'; END $$;"),
                        ('a top-level helper string scheduling a job', "SELECT run_sql('SELECT cron.schedule(''x'', ''0 0 * * *'', ''SELECT 1'')');")):
        case('AA3 A7 %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/009_job.sql', t), (B, ['A7']))
    # tenth review (5d604a6), failing first
    for label, text in (('a SET SCHEMA piece with a trailing semicolon', "DO $$ DECLARE r record; BEGIN FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='s2' LOOP EXECUTE 'ALTER TABLE s2.' || quote_ident(r.tablename) || ' SET SCHEMA archive;'; END LOOP; END $$;"),
                        ('a RENAME TO piece with a trailing semicolon', "DO $$ BEGIN EXECUTE 'ALTER TABLE s2.q' || ' RENAME TO s2_q_backup;'; END $$;"),
                        ('an E-string RENAME TO piece with a newline', "DO $$ DECLARE t text := 'q'; BEGIN EXECUTE 'ALTER TABLE s2.' || t || E' RENAME TO q_old;\\n'; END $$;"),
                        ('a RENAME TO piece opening a quoted name', "DO $$ DECLARE t text := 'q'; BEGIN EXECUTE 'ALTER TABLE s2.' || quote_ident(t) || ' RENAME TO \"' || t || '_archive\"'; END $$;"),
                        ('lower-case set schema pieces', "DO $$ DECLARE t text := 'q'; BEGIN EXECUTE 'alter table s2.' || t || ' set schema archive'; END $$;"),
                        ('lower-case rename to pieces', "DO $$ BEGIN EXECUTE 'alter table s2.q' || ' rename to q_old'; END $$;"),
                        ('a top-level helper with SET SCHEMA pieces', "SELECT s2.run_ddl('ALTER TABLE s2.q' || ' SET SCHEMA archive;');")):
        case('AB1 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\n' + t)), (B, ['A2']))
    for label, text in (('a RAISE message naming cron.schedule', "DO $$ BEGIN RAISE NOTICE 'pg_cron not installed; skipping cron.schedule'; END $$;"),
                        ('a seed text naming cron.schedule', "INSERT INTO s2.p (code, note) VALUES ('CLOSE_DAY', 'scheduled outside the DB; never via cron.schedule');")):
        case('AB4 A7 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/009_job.sql', t), (P, []))
    # eleventh review (4543dec), failing first
    for label, text in (('an event-trigger guard on ALTER TABLE renames', "CREATE FUNCTION s2.guard() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN IF tg_tag = 'ALTER TABLE' AND current_query() ~* 'rename to|set schema' THEN RAISE EXCEPTION 'renames are blocked'; END IF; END $$;"),
                        ('a DDL policy seed row', "INSERT INTO s2.ddl_policy(command_tag, rule_text) VALUES ('ALTER TABLE', 'RENAME TO and SET SCHEMA are blocked on posted ledgers');"),
                        ('UI text seed rows', "INSERT INTO s2.ui_text(key, en) VALUES ('act.alter','Alter the item'), ('act.rename','Rename to a new item name');"),
                        ('a change-log call', "SELECT s2.log_change('alter price list', 'set schema defaults for new branch');")):
        case('AC1 A2 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/002_b.sql', t), (P, []))
    case('AC1 A2 concat() pieces of a rename', 'admission', 'B03',
         lambda m, d: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', "CREATE TABLE s2.q (id int);\nDO $$ BEGIN EXECUTE concat('alter table s2.', 'q', ' rename to q_old'); END $$;")), (B, ['A2']))
    for label, text in (('rename pieces carried in a variable', "DO $$ DECLARE t text := 'q'; stmt text; BEGIN stmt := 'alter table s2.' || t; stmt := stmt || ' rename to q_old'; EXECUTE stmt; END $$;"),
                        ('an ALTER piece in a declared variable', "DO $$ DECLARE t text := 'q'; pre text := 'alter table s2.'; BEGIN EXECUTE pre || t || ' set schema archive'; END $$;"),
                        ('a RENAME piece in a declared variable', "DO $$ DECLARE t text := 'q'; v text := ' rename to '; BEGIN EXECUTE 'ALTER TABLE s2.' || t || v || 'q_old'; END $$;")):
        case('AC4 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\n' + t)), (B, ['A2']))
    # twelfth review (90292e0), failing first
    guard = ("CREATE FUNCTION s2.block_ledger_moves() RETURNS event_trigger LANGUAGE plpgsql AS $$\nDECLARE r record;\nBEGIN\n"
             "  FOR r IN SELECT * FROM pg_event_trigger_ddl_commands() LOOP\n    IF r.command_tag = 'ALTER TABLE' AND current_query() ~* 'rename to|set schema' THEN\n"
             "      %s\n      RAISE EXCEPTION 'ledger table %% cannot be renamed or moved', r.object_identity;\n    END IF;\n  END LOOP;\nEND $$;")
    for label, text in (('an event-trigger guard that EXECUTEs an audit insert', guard % "EXECUTE format('INSERT INTO s2.ddl_audit(obj, q) VALUES (%L, %L)', r.object_identity, current_query());"),
                        ('an event-trigger guard that EXECUTEs SET LOCAL', guard % "EXECUTE 'SET LOCAL search_path = s2';"),
                        ('a DO block seeding UI text and EXECUTing a GRANT', "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM s2.ui_text) THEN INSERT INTO s2.ui_text(key,en) VALUES ('act.alter','Alter the item'),('act.rename','Rename to a new name'); END IF; EXECUTE 'GRANT SELECT ON s2.ui_text TO erp_reader'; END $$;")):
        case('AD1 A2 harmless SQL: %s' % label, 'admission', 'B03', lambda m, d, t=text: d.__setitem__('migrations/002_b.sql', t), (P, []))
    for label, text in (('format() arguments joined into a schema move', "SELECT s2.run_ddl(format('alter table s2.q %s', 'set schema archive'));"),
                        ('format() arguments in a body', "DO $$ BEGIN PERFORM s2.run_ddl(format('alter table s2.q %s', 'set schema archive')); END $$;")):
        case('AD2 A2 %s' % label, 'admission', 'B03',
             lambda m, d, t=text: (adm(d)['earlier_table_decisions'].clear(), d.__setitem__('migrations/002_b.sql', 'CREATE TABLE s2.q (id int);\n' + t)), (B, ['A2']))
    # thirteenth review (a6652d3), failing first
    case('AE3 A2 harmless SQL: a body EXECUTing ADD COLUMN and seeding Title-case labels', 'admission', 'B03',
         lambda m, d: d.__setitem__('migrations/002_b.sql', "DO $$ BEGIN EXECUTE 'ALTER TABLE s2.gl_entry ADD COLUMN note text'; INSERT INTO s2.ui_text(key, en) VALUES ('dlg.rename.title','Rename to'), ('dlg.move.title','Set schema'); END $$;"),
         (P, []))
    # fourteenth review (3e69887), failing first
    # fifteenth review (cb004c2), failing first

    # sixteenth review (2b010b4), failing first
    # seventeenth review (8a16f44), failing first
    # eighteenth review (1626038), failing first
    # nineteenth review (748d948), failing first
    # twentieth review (7b6febc), failing first
    # twenty-first review (d33b20e), failing first
    # Owner decision 2026-12-07 (paste-ready C10-DEC-0016): every record has a fixed state; free text and any other value block
    kinds = (('A2', 'admission', 'B03', lambda d: adm(d)['earlier_table_decisions'], 's2.q'),
             ('A3', 'admission', 'B03', lambda d: adm(d)['forward_fk_dispositions'], 's3.a.y_id->s4.y'),
             ('A4', 'admission', 'B03', lambda d: adm(d)['carried_records'], 'C901'),
             ('A5', 'admission', 'B03', lambda d: adm(d)['dod_plan'], '2'),
             ('E2', 'exit', 'B02', lambda d: ext(d)['workflows'], 'WF-SPAN'),
             ('E3', 'exit', 'B02', lambda d: ext(d)['held_reentry'], 'writers'))
    ev = 'tests/e.mjs'
    bad = (('free text', 'PARTIAL: B03 adds GL posting'), ('a bare state word', 'CLOSED'), ('a list', ['CLOSED']), ('a number', 42),
           ('the old word DONE', {'state': 'DONE', 'evidence': ev}), ('the old word DEFERRED', {'state': 'DEFERRED', 'reason': 'GL posting', 're_entry': 'B03'}),
           ('the old word NOT_APPLICABLE', {'state': 'NOT_APPLICABLE', 'reason': 'no UI'}), ('a lower-case state', {'state': 'closed', 'evidence': ev}),
           ('a state with its decision id', {'state': 'APPROVED C10-DEC-0016', 'evidence': ev}), ('a state with a space', {'state': ' CLOSED', 'evidence': ev}),
           ('a state with a note', {'state': 'HELD until B05', 'reason': 'needs B05', 're_entry': 'B05 admission'}),
           ('a state that is a list', {'state': ['CLOSED'], 'evidence': ev}), ('no state', {'evidence': ev}), ('a null state', {'state': None, 'evidence': ev}),
           ('DEFERRED_WITH_REASON without re_entry', {'state': 'DEFERRED_WITH_REASON', 'reason': 'GL posting is B03'}),
           ('DEFERRED_WITH_REASON without reason', {'state': 'DEFERRED_WITH_REASON', 're_entry': 'B03 admission'}),
           ('HELD without re_entry', {'state': 'HELD', 'reason': 'needs authority'}), ('HELD with an empty re_entry', {'state': 'HELD', 'reason': 'needs authority', 're_entry': ' '}),
           ('HELD with a TBD re_entry', {'state': 'HELD', 'reason': 'needs authority', 're_entry': 'TBD'}),
           ('DEFERRED_WITH_REASON with an n/a reason', {'state': 'DEFERRED_WITH_REASON', 'reason': 'n/a', 're_entry': 'B03 admission'}),
           ('a re_entry that is not text', {'state': 'HELD', 'reason': 'needs authority', 're_entry': ['B05']}),
           ('CLOSED without evidence', {'state': 'CLOSED'}), ('CLOSED with an empty evidence list', {'state': 'CLOSED', 'evidence': []}),
           ('CLOSED with an empty evidence entry', {'state': 'CLOSED', 'evidence': [ev, '']}), ('APPROVED with evidence n/a', {'state': 'APPROVED', 'evidence': 'n/a'}),
           ('a field outside the form', {'state': 'CLOSED', 'evidence': ev, 'note': 'see notes'}),
           ('a reason on a CLOSED record', {'state': 'CLOSED', 'evidence': ev, 'reason': 'done in slice A'}),
           ('a malformed decision_id', {'state': 'APPROVED', 'evidence': ev, 'decision_id': 'C10-DEC-12'}),
           ('a DEFERRED_WITH_REASON record with empty evidence', {'state': 'DEFERRED_WITH_REASON', 'reason': 'GL posting', 're_entry': 'B03 admission', 'evidence': ''}),
           ('a DEFERRED_WITH_REASON record with null evidence', {'state': 'DEFERRED_WITH_REASON', 'reason': 'GL posting', 're_entry': 'B03 admission', 'evidence': None}))
    for cid, gate, pkg, get, key in kinds:
        for label, value in bad:
            case('FS1 %s %s is no record' % (cid, label), gate, pkg, lambda m, d, g=get, k=key, v=value: g(d).__setitem__(k, copy.deepcopy(v)), (B, [cid]))
        for label, value in (('APPROVED with evidence and decision', {'state': 'APPROVED', 'evidence': ev, 'decision_id': 'C10-DEC-0016'}),
                             ('CLOSED with an evidence list', {'state': 'CLOSED', 'evidence': [ev]}),
                             ('HELD with reason and re-entry', {'state': 'HELD', 'reason': 'needs authority', 're_entry': 'after slice B'}),
                             ('DEFERRED_WITH_REASON with evidence', {'state': 'DEFERRED_WITH_REASON', 'reason': 'GL posting is B03', 're_entry': 'B03 admission', 'evidence': ev})):
            case('FS2 %s %s passes' % (cid, label), gate, pkg, lambda m, d, g=get, k=key, v=value: g(d).__setitem__(k, copy.deepcopy(v)), (P, []))
    case('FS3 E3 a HELD register row needs its own record (its free-text re_entry is not read)', 'exit', 'B02', lambda m, d: ext(d)['held_reentry'].pop('C900'), (B, ['E3']))
    case('FS3 E2 a missing workflow record', 'exit', 'B02', lambda m, d: ext(d)['workflows'].pop('WF-LATER'), (B, ['E2']))
    for name, mutate in (('malformed held_reentry is a tool error', lambda d: b02(d)['package_gate']['exit'].__setitem__('held_reentry', ['writers'])),
                         ('malformed mandatory_controls is a tool error', lambda d: d['governance/B03.json']['package_gate']['admission'].__setitem__('mandatory_controls', ['ON'])),
                         ('a governance file that is a list is a tool error', lambda d: d.__setitem__('governance/B03.json', [1]))):
        m, files = _fixture()
        mutate(files)
        try:
            got = _run('admission', 'B03', m, files)
        except GateError:
            got = 'GateError'
        except Exception as e:  # noqa: BLE001
            got = 'crash: %s' % type(e).__name__
        cases.append((name, got == 'GateError', got, 'GateError'))
    for name, mutate in (('malformed admission section is a tool error', lambda d: d['governance/B03.json']['package_gate'].__setitem__('admission', 'yes')),
                         ('carried record without an id is a tool error', lambda d: b02(d)['downstream_admission_preconditions']['later']['records'].append({'needed_before': 'B11'}))):
        m, files = _fixture()
        mutate(files)
        try:
            got = _run('admission', 'B03', m, files)
        except GateError:
            got = 'GateError'
        except Exception as e:  # noqa: BLE001 - the case is that it must not crash
            got = 'crash: %s' % type(e).__name__
        cases.append((name, got == 'GateError', got, 'GateError'))
    # MC04 final ruling 2026-12-11 (MC04-FINAL-B03EXIT-B04-20261211) section 0 transition rule, failing first: a predecessor receipt
    # counts only as a pinned legacy technical exit (B02 unlabelled, B03 labelled LEGACY_SCOPED_TECHNICAL_EXIT with its B04 bridge, which
    # the admission acknowledges); no later package may use the grandfathered transition, and no current-policy final exit gate exists yet
    def a1(m, d, pkg):
        text = {k: (json.dumps(v) if isinstance(v, (dict, list)) else v) for k, v in d.items()}
        r = admission(pkg, m, FakeRepo(text, ('a' * 40,)))
        return next(c['findings'] for c in r['checks'] if c['id'] == 'A1')

    def legacy_b04(m, d, labelled=True, ack=True):
        b04_admission(m, d)
        rc = {'commit': 'a' * 40, 'evidence': ['tests/e.mjs'], 'exit_scope': LEGACY_SCOPE, 'synthetic_complete': False,
              'ui_catchup': 'UI_CATCHUP_OPEN', 'transition_ruling': LEGACY_TRANSITION_RULING,
              'predecessor_bridge': {'successor': 'B04', 'catch_up_obligations': [{'id': 'UI-B03-1'}, {'id': 'TR-A'}]}}
        d['governance/B03.json']['package_gate']['exit_receipt'] = rc
        m['legacy_technical_exits'] = dict(m['legacy_technical_exits'], B03={'receipt_sha256': snapshot_digest(rc), 'labelled': labelled, 'successor': 'B04'})
        if ack:
            d['governance/B04.json']['package_gate']['admission']['predecessor_transition'] = {
                'B03': {'receipt_scope': LEGACY_SCOPE, 'receipt_sha256': snapshot_digest(rc), 'catch_up_obligations': ['UI-B03-1', 'TR-A']}}
        return rc

    def lcase(name, mutate, expect_fragment):
        m, d = _fixture()
        mutate(m, d)
        got = a1(m, d, 'B04' if 'governance/B04.json' in d else 'B03')
        ok = (got == []) if expect_fragment is None else any(expect_fragment in x for x in got)
        cases.append(('L ' + name, ok, got, expect_fragment or []))

    lcase('A1 the pinned unlabelled B02 legacy receipt passes', lambda m, d: None, None)
    lcase('A1 a changed B02 legacy receipt (history is immutable)',
          lambda m, d: b02(d)['package_gate']['exit_receipt'].__setitem__('note', 'appended in place'), 'differs from the pinned legacy receipt')
    lcase('A1 a predecessor without a legacy pin and without a final exit gate',
          lambda m, d: m.__setitem__('legacy_technical_exits', {}), 'no current-policy final exit gate')
    lcase('A1 the labelled B03 legacy receipt with its acknowledged bridge passes', lambda m, d: legacy_b04(m, d), None)
    for key, value in (('exit_scope', 'TECHNICAL_EXIT'), ('synthetic_complete', True), ('ui_catchup', 'UI_CATCHUP_CLOSED'),
                       ('transition_ruling', 'https://drive.google.com/file/d/0000000000000000000000000000/view')):
        def mut(m, d, k=key, v=value):
            rc = legacy_b04(m, d)
            rc[k] = v
            m['legacy_technical_exits']['B03']['receipt_sha256'] = snapshot_digest(rc)
            d['governance/B04.json']['package_gate']['admission']['predecessor_transition']['B03']['receipt_sha256'] = snapshot_digest(rc)
        lcase('A1 a labelled legacy receipt with a wrong %s' % key, mut, key)
    lcase('A1 a labelled legacy receipt without its successor acknowledgement', lambda m, d: legacy_b04(m, d, ack=False), 'does not acknowledge')

    def drop_obligation(m, d):
        legacy_b04(m, d)
        d['governance/B04.json']['package_gate']['admission']['predecessor_transition']['B03']['catch_up_obligations'].pop()
    lcase('A1 an acknowledgement that drops a catch-up obligation', drop_obligation, 'does not acknowledge')

    def wrong_successor(m, d):
        rc = legacy_b04(m, d)
        rc['predecessor_bridge']['successor'] = 'B05'
        m['legacy_technical_exits']['B03']['receipt_sha256'] = snapshot_digest(rc)
        d['governance/B04.json']['package_gate']['admission']['predecessor_transition']['B03']['receipt_sha256'] = snapshot_digest(rc)
    lcase('A1 a bridge to another successor', wrong_successor, 'predecessor_bridge')

    def empty_bridge(m, d):
        rc = legacy_b04(m, d)
        rc['predecessor_bridge']['catch_up_obligations'] = []
        m['legacy_technical_exits']['B03']['receipt_sha256'] = snapshot_digest(rc)
        ack = d['governance/B04.json']['package_gate']['admission']['predecessor_transition']['B03']
        ack.update(receipt_sha256=snapshot_digest(rc), catch_up_obligations=[])
    lcase('A1 a bridge without catch-up obligations', empty_bridge, 'predecessor_bridge')

    def unpinned_labelled(m, d):
        legacy_b04(m, d)
        m['legacy_technical_exits'].pop('B03')
    lcase('A1 the grandfathered transition used by an unpinned package', unpinned_labelled, 'grandfathered')
    lcase('A1 a pin with labelled false cannot pass a labelled receipt unlabelled',
          lambda m, d: (legacy_b04(m, d, labelled=False), d['governance/B03.json']['package_gate']['exit_receipt'].pop('exit_scope'),
                        m['legacy_technical_exits']['B03'].__setitem__('receipt_sha256', snapshot_digest(d['governance/B03.json']['package_gate']['exit_receipt']))),
          'unlabelled legacy receipt')
    real_pins = sorted(LEGACY_TECHNICAL_EXITS)
    cases.append(('L the real legacy pins are exactly B02 (unlabelled) and B03 (labelled)',
                  real_pins == ['B02', 'B03'] and LEGACY_TECHNICAL_EXITS['B02']['labelled'] is False and LEGACY_TECHNICAL_EXITS['B03']['labelled'] is True,
                  real_pins, ['B02', 'B03']))
    # review round 1 of the transition (S1, N1-N3), failing first
    def evidence_gone_pin_kept(m, d):
        rc = b02(d)['package_gate']['exit_receipt']
        rc['evidence'] = ['no/such/file.md']
        m['legacy_technical_exits']['B02']['receipt_sha256'] = snapshot_digest(rc)
    lcase('A1 pinned receipt evidence missing at HEAD is still refused by the evidence check', evidence_gone_pin_kept, 'exit receipt evidence not in the current commit')

    def relabel(key, value, ack_ids=None):
        def mut(m, d):
            rc = legacy_b04(m, d)
            if key == 'obligations':
                rc['predecessor_bridge']['catch_up_obligations'] = [{'id': i} for i in value]
            else:
                rc[key] = value
            m['legacy_technical_exits']['B03']['receipt_sha256'] = snapshot_digest(rc)
            ack = d['governance/B04.json']['package_gate']['admission']['predecessor_transition']['B03']
            ack['receipt_sha256'] = snapshot_digest(rc)
            if ack_ids is not None:
                ack['catch_up_obligations'] = ack_ids
        return mut
    lcase('A1 synthetic_complete 0 is not the label false', relabel('synthetic_complete', 0), 'synthetic_complete')
    lcase('A1 a duplicate catch-up obligation id', relabel('obligations', ['TR-A', 'TR-A'], ['TR-A', 'TR-A']), 'predecessor_bridge')
    lcase('A1 a placeholder catch-up obligation id', relabel('obligations', ['TR-A', 'TBD'], ['TR-A', 'TBD']), 'predecessor_bridge')
    pins = {'B02': {'receipt_sha256': 'x', 'labelled': False, 'successor': 'B03'}, 'B03': {'receipt_sha256': 'y', 'labelled': True, 'successor': 'B04'}}
    got = _legacy_transition('B12', 'B02', {'commit': 'a' * 40}, {}, dict(pins, B02=dict(pins['B02'], receipt_sha256=snapshot_digest({'commit': 'a' * 40}))))
    cases.append(('L A1 an unlabelled legacy pin admits only its named successor', any('admits only B03' in x for x in got), got, 'admits only B03'))
    got = _legacy_transition('B08', 'B07', {'exit_scope': LEGACY_SCOPE}, {}, pins)
    cases.append(('L A1 the grandfathered message names only the labelled pins', any('grandfathered for B03 only' in x for x in got), got, 'grandfathered for B03 only'))
    cases.append(('L the real legacy pins name their successors (B02 -> B03, B03 -> B04)',
                  {k: v.get('successor') for k, v in LEGACY_TECHNICAL_EXITS.items()} == {'B02': 'B03', 'B03': 'B04'},
                  {k: v.get('successor') for k, v in LEGACY_TECHNICAL_EXITS.items()}, {'B02': 'B03', 'B03': 'B04'}))
    # review round 2 of the transition (NIT-1, NIT-2), failing first: malformed bridge / acknowledgement / pin shapes fail closed, never crash
    def safe_lt(*a):
        try:
            return _legacy_transition(*a)
        except Exception as e:  # a crash is a failed case, not a finding
            return ['CRASH %s: %s' % (type(e).__name__, e)]
    rc_ok = {'exit_scope': LEGACY_SCOPE, 'synthetic_complete': False, 'ui_catchup': 'UI_CATCHUP_OPEN', 'transition_ruling': LEGACY_TRANSITION_RULING,
             'predecessor_bridge': {'successor': 'B04', 'catch_up_obligations': [{'id': 'TR-A'}]}}
    for label, bridge_obl, ack, frag in (
            ('obligation entries that are strings', ['TR-A'], None, 'predecessor_bridge'),
            ('obligations that are a string', 'TR-A', None, 'predecessor_bridge'),
            ('obligations that are a number', 5, None, 'predecessor_bridge'),
            ('a predecessor_transition that is a list', None, [], 'does not acknowledge'),
            ('a predecessor_transition that is a non-empty list', None, ['B03'], 'does not acknowledge'),
            ('a predecessor_transition whose B03 entry is a list', None, {'B03': []}, 'does not acknowledge')):
        rcx = json.loads(json.dumps(rc_ok))
        if bridge_obl is not None:
            rcx['predecessor_bridge']['catch_up_obligations'] = bridge_obl
        pinx = {'B03': {'receipt_sha256': snapshot_digest(rcx), 'labelled': True, 'successor': 'B04'}}
        reqx = {'predecessor_transition': ack} if ack is not None else {}
        got = safe_lt('B04', 'B03', rcx, reqx, pinx)
        cases.append(('L A1 %s fails closed' % label, any(frag in x for x in got) and not any(x.startswith('CRASH') for x in got), got, frag))
    for label, bad in (('a string pin', 'x'), ('a list pin', [])):
        got = safe_lt('B04', 'B03', rc_ok, {}, {'B03': bad})
        cases.append(('L A1 %s fails closed' % label, bool(got) and not any(x.startswith('CRASH') for x in got), got, 'a finding, no crash'))
    got = safe_lt('B08', 'B07', {'exit_scope': LEGACY_SCOPE}, {}, {})
    cases.append(('L A1 with no labelled pin the message says not grandfathered for any package',
                  any('is not grandfathered for any package' in x for x in got), got, 'is not grandfathered for any package'))
    # the tool's own integrity: the embedded extract and its pin, and gate splitting as the compass does it
    try:
        load_master(MASTER_EXTRACT.replace('"B03"', '"B33"', 1))
        cases.append(('tampered extract refused', False, 'loaded', 'GateError'))
    except (GateError, ValueError):
        cases.append(('tampered extract refused', True, 'GateError', 'GateError'))
    real = load_master()
    got = [len(gate_parts('B02', real['packages']['B02']['exit_gate'])), len(real['packages']['B03']['tables']), len(real['packages']['B03']['actions']),
           len(real['workflows']), len(real['dod_ids']), len(real['fe_edges'])]
    cases.append(('real extract shape (B02 gate parts, B03 tables/actions, workflows, DoD, FE rows)', got == [9, 31, 16, 32, 25, 145], got, [9, 31, 16, 32, 25, 145]))
    failed = [c for c in cases if not c[1]]
    for name, okc, got, exp in cases:
        print('%s %s%s' % ('ok  ' if okc else 'FAIL', name, '' if okc else '  got %s expected %s' % (got, exp)))
    print('%d cases, %d failed' % (len(cases), len(failed)))
    return not failed


# ------------------------------------------------------------------ CLI
def main(argv):
    if not argv:
        print(__doc__); return 2
    cmd = argv[0]
    try:
        if cmd == 'self-test':
            return 0 if self_test() else 1
        if cmd == 'dump-extract':
            print(render_extract(load_master())); return 0
        if cmd == 'verify-extract':
            a = dict(zip(argv[1::2], argv[2::2]))
            files = {}
            for p in Path(a['--master']).rglob('*'):
                if p.name in SOURCE_PINS:
                    if p.name in files and hashlib.sha256(p.read_bytes()).hexdigest() != hashlib.sha256(files[p.name]).hexdigest():
                        raise GateError('two different copies of ' + p.name)
                    files[p.name] = p.read_bytes()
            files['LANE_C'] = Path(a['--lane-c']).read_text(encoding='utf-8')
            ext = derive_extract(files)
            same = canonical(ext) == canonical(load_master())
            print(json.dumps({'derived_sha256': hashlib.sha256(canonical(ext).encode()).hexdigest(), 'embedded_sha256': MASTER_EXTRACT_SHA256,
                              'identical': same, 'sources': ext['sources']}, indent=1))
            return 0 if same else 1
        master, repo = load_master(), Repo(Path(__file__).resolve().parents[1])
        if cmd in ('admission', 'exit') and len(argv) == 2:
            r = (admission if cmd == 'admission' else exit_)(argv[1], master, repo)
            print(summary(r)); print(json.dumps(r, ensure_ascii=False, indent=1))
            return 0 if r['status'] == 'PASS' else 1
        if cmd == 'show':
            for spec in argv[1:]:
                if not re.fullmatch(r'B\d\d:(admission|exit)', spec):
                    raise GateError('show takes <package>:admission or <package>:exit, not %r' % spec)
                pkg, gate = spec.split(':')
                r = (admission if gate == 'admission' else exit_)(pkg, master, repo)
                print(summary(r, limit=12)); print()
            return 0
    except (GateError, NotText) as e:
        print('package_gate: tool error: %s' % e, file=sys.stderr)
        return 2
    print(__doc__); return 2


MASTER_EXTRACT = r'''
{
 "dod_ids": ["1","2","3","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21","22","23","24","25"],
 "fe_edges": {
  "FE-001": ["sas.franchise_agreement","operator_party_id","mdm.party"],
  "FE-002": ["sas.franchise_outlet","operator_party_id","mdm.party"],
  "FE-003": ["sas.franchise_terms","operator_party_id","mdm.party"],
  "FE-004": ["pol.configuration_assignment_event","preview_id","sim.impact_preview"],
  "FE-005": ["sas.franchise_agreement","agreement_version_id","agr.agreement_version"],
  "FE-006": ["sas.franchise_terms","agreement_version_id","agr.agreement_version"],
  "FE-007": ["sas.migration_receipt","restore_tenant_id,restore_receipt_id","rec.restore_receipt"],
  "FE-008": ["sas.offboarding_case","retention_policy_ref","rec.retention_policy"],
  "FE-009": ["inv.fefo_exception","order_id","com.customer_order"],
  "FE-010": ["inv.recall_affected_delivery","delivery_line_id","com.delivery_line"],
  "FE-011": ["pay.check_slice_reversal","slice_id","com.check_allocation_slice"],
  "FE-012": ["pay.refund_case","remedy_case_id","com.customer_remedy"],
  "FE-013": ["pay.tender_allocation","order_id","com.customer_order"],
  "FE-014": ["pay.tender_allocation_line","order_id","com.customer_order"],
  "FE-015": ["fin.asset_book_version","asset_id","ast.asset"],
  "FE-016": ["fin.asset_effect_basis","asset_id","ast.asset"],
  "FE-017": ["fin.asset_source_event_basis","asset_id","ast.asset"],
  "FE-018": ["pay.payroll_payment","payrun_id","hr.pay_run"],
  "FE-019": ["pay.payroll_payment","worker_id","hr.worker"],
  "FE-020": ["pur.purchase_advance_case","worker_id","hr.worker"],
  "FE-021": ["tre.commitment_purchase_basis","boq_line_id","job.boq_line"],
  "FE-022": ["tre.commitment_purchase_basis","project_budget_id","job.budget"],
  "FE-023": ["tre.commitment_purchase_basis","project_id","job.project"],
  "FE-024": ["fin.tax_posting","rule_version_ref","cmp.tax_rule_version"],
  "FE-025": ["pur.grower_delivery","contract_id","agr.grower_contract"],
  "FE-026": ["pur.trade_shipment","agreement_version_id","agr.agreement_version"],
  "FE-027": ["tre.liquidity_projection","forecast_version_ref","sim.forecast_version"],
  "FE-028": ["tre.restricted_fund","agreement_version_id","agr.agreement_version"],
  "FE-029": ["com.customer_subscription","contract_ref","agr.agreement_version"],
  "FE-030": ["com.dealer_rebate","agreement_version_id","agr.agreement_version"],
  "FE-031": ["mfg.subcontract_issue","contract_id","agr.agreement_version"],
  "FE-032": ["hr.applicant","consent_ref","com.consent_record"],
  "FE-033": ["hr.candidate_decision","consent_ref","com.consent_record"],
  "FE-034": ["ast.lease_terms","agreement_version_id","agr.agreement_version"],
  "FE-035": ["job.boq_version","contract_ref","agr.agreement_version"],
  "FE-036": ["job.project_milestone","contract_version_ref","agr.agreement_version"],
  "FE-037": ["job.project_obligation_line","contract_version_id","agr.agreement_version"],
  "FE-038": ["job.retention_claim","contract_ref","agr.agreement_version"],
  "FE-039": ["pol.configuration_assignment_event","source_member_id","ops.configuration_source_member"],
  "FE-040": ["sas.platform_configuration_source_member","target_tenant_id,com_channel_page_id","com.channel_page"],
  "FE-041": ["sas.activation_scope_registry","adapter_version_id","int.adapter_version"],
  "FE-042": ["sas.platform_configuration_source_member","target_tenant_id,int_provider_connection_id","int.provider_connection"],
  "FE-043": ["sas.offboarding_case","export_receipt_ref","rec.export_job"],
  "FE-044": ["ops.artifact_typed_subject","asset_book_version_id","fin.asset_book_version"],
  "FE-045": ["ops.artifact_typed_subject","inspection_id","inv.quality_inspection"],
  "FE-046": ["ops.artifact_typed_subject","journal_line_id","fin.journal_line"],
  "FE-047": ["ops.artifact_typed_subject","recall_case_id","inv.recall_case"],
  "FE-048": ["ops.artifact_typed_subject","receipt_line_id","pur.receipt_line"],
  "FE-049": ["ops.artifact_typed_subject","supplier_return_id","pur.supplier_return"],
  "FE-050": ["ops.artifact_typed_subject","trade_shipment_id","pur.trade_shipment"],
  "FE-051": ["ops.configuration_source_member","fin_account_plan_id","fin.account_plan"],
  "FE-052": ["ops.configuration_source_member","fin_consolidation_perimeter_id","fin.consolidation_perimeter"],
  "FE-053": ["ops.configuration_source_member","fin_cost_layer_id","fin.cost_layer"],
  "FE-054": ["ops.configuration_source_member","fin_fiscal_period_id","fin.fiscal_period"],
  "FE-055": ["ops.configuration_source_member","fin_fx_rate_version_id","fin.fx_rate_version"],
  "FE-056": ["ops.configuration_source_member","inv_count_adjustment_id","inv.count_adjustment"],
  "FE-057": ["ops.configuration_source_member","inv_count_session_id","inv.count_session"],
  "FE-058": ["ops.configuration_source_member","inv_fefo_exception_id","inv.fefo_exception"],
  "FE-059": ["ops.configuration_source_member","inv_quality_hold_id","inv.quality_hold"],
  "FE-060": ["ops.configuration_source_member","inv_quality_inspection_id","inv.quality_inspection"],
  "FE-061": ["ops.configuration_source_member","inv_stock_lot_id","inv.stock_lot"],
  "FE-062": ["ops.configuration_source_member","pay_cash_shift_id","pay.cash_shift"],
  "FE-063": ["ops.configuration_source_member","pur_supplier_qualification_id","pur.supplier_qualification"],
  "FE-064": ["ops.configuration_source_member","tre_budget_envelope_id","tre.budget_envelope"],
  "FE-065": ["ops.configuration_source_member","tre_credit_policy_id","tre.credit_policy"],
  "FE-066": ["ops.configuration_source_member","tre_restricted_fund_id","tre.restricted_fund"],
  "FE-067": ["ops.effect_binding","clearing_item_id","pay.clearing_item"],
  "FE-068": ["ops.effect_binding","commitment_event_id","tre.commitment_event"],
  "FE-069": ["ops.effect_binding","journal_id","fin.journal"],
  "FE-070": ["ops.effect_binding","movement_id","inv.movement"],
  "FE-071": ["ops.effect_binding","open_item_allocation_id","fin.open_item_allocation"],
  "FE-072": ["ops.effect_binding","open_item_id","fin.open_item"],
  "FE-073": ["ops.effect_binding","recall_closure_event_id","inv.recall_closure_event"],
  "FE-074": ["ops.effect_binding","recall_disposition_event_id","inv.recall_disposition_event"],
  "FE-075": ["ops.effect_binding","recall_open_event_id","inv.recall_open_event"],
  "FE-076": ["ops.effect_binding","recall_scope_revision_id","inv.recall_scope_revision"],
  "FE-077": ["ops.effect_binding","reservation_event_id","inv.reservation_event"],
  "FE-078": ["ops.effect_binding","settlement_id","pay.settlement"],
  "FE-079": ["ops.effect_binding","tender_allocation_line_id","pay.tender_allocation_line"],
  "FE-080": ["ops.effect_binding","tender_id","pay.tender"],
  "FE-081": ["mdm.party_contact","consent_ref","com.consent_record"],
  "FE-082": ["ops.artifact_typed_subject","delivery_serial_id","com.serial_delivery_link"],
  "FE-083": ["ops.artifact_typed_subject","order_id","com.customer_order"],
  "FE-084": ["ops.artifact_typed_subject","quote_id","com.quote"],
  "FE-085": ["ops.configuration_source_member","com_benefit_id","com.benefit"],
  "FE-086": ["ops.configuration_source_member","com_channel_page_id","com.channel_page"],
  "FE-087": ["ops.configuration_source_member","com_consent_record_id","com.consent_record"],
  "FE-088": ["ops.configuration_source_member","com_customer_remedy_id","com.customer_remedy"],
  "FE-089": ["ops.configuration_source_member","com_customer_subscription_id","com.customer_subscription"],
  "FE-090": ["ops.configuration_source_member","com_dealer_rebate_id","com.dealer_rebate"],
  "FE-091": ["ops.configuration_source_member","com_menu_version_id","com.menu_version"],
  "FE-092": ["ops.configuration_source_member","com_order_line_id","com.order_line"],
  "FE-093": ["ops.configuration_source_member","com_price_rule_id","com.price_rule"],
  "FE-094": ["ops.configuration_source_member","com_support_case_id","com.support_case"],
  "FE-095": ["ops.configuration_source_member","mfg_recipe_version_id","mfg.recipe_version"],
  "FE-096": ["mdm.identity_crosswalk_typed_target","ast_asset_id","ast.asset"],
  "FE-097": ["mdm.identity_crosswalk_typed_target","hr_worker_id","hr.worker"],
  "FE-098": ["ops.artifact_typed_subject","asset_id","ast.asset"],
  "FE-099": ["ops.artifact_typed_subject","candidate_decision_id","hr.candidate_decision"],
  "FE-100": ["ops.artifact_typed_subject","folio_id","ast.room_folio"],
  "FE-101": ["ops.artifact_typed_subject","project_id","job.project"],
  "FE-102": ["ops.artifact_typed_subject","recruitment_case_id","hr.recruitment_case"],
  "FE-103": ["ops.artifact_typed_subject","worker_id","hr.worker"],
  "FE-104": ["ops.configuration_source_member","ast_maintenance_plan_id","ast.maintenance_plan"],
  "FE-105": ["ops.configuration_source_member","ast_warranty_claim_id","ast.warranty_claim"],
  "FE-106": ["ops.configuration_source_member","hr_compensation_version_id","hr.compensation_version"],
  "FE-107": ["ops.configuration_source_member","hr_competency_id","hr.competency"],
  "FE-108": ["ops.configuration_source_member","hr_exit_clearance_id","hr.exit_clearance"],
  "FE-109": ["ops.configuration_source_member","hr_leave_policy_version_id","hr.leave_policy_version"],
  "FE-110": ["ops.configuration_source_member","hr_position_id","hr.position"],
  "FE-111": ["ops.configuration_source_member","hr_shift_id","hr.shift"],
  "FE-112": ["ops.configuration_source_member","hr_training_evidence_id","hr.training_evidence"],
  "FE-113": ["ops.configuration_source_member","hr_work_calendar_id","hr.work_calendar"],
  "FE-114": ["ops.configuration_source_member","job_boq_line_id","job.boq_line"],
  "FE-115": ["ops.configuration_source_member","job_boq_version_id","job.boq_version"],
  "FE-116": ["ops.configuration_source_member","job_crop_plan_id","job.crop_plan"],
  "FE-117": ["ops.configuration_source_member","job_retention_claim_id","job.retention_claim"],
  "FE-118": ["ops.effect_binding","payrun_snapshot_event_id","hr.payrun_snapshot_event"],
  "FE-119": ["ops.artifact_typed_subject","scenario_decision_id","sim.decision_version"],
  "FE-120": ["ops.configuration_source_member","agr_agreement_version_id","agr.agreement_version"],
  "FE-121": ["ops.configuration_source_member","agr_marketing_contribution_id","agr.marketing_contribution"],
  "FE-122": ["ops.configuration_source_member","cmp_tax_rule_version_id","cmp.tax_rule_version"],
  "FE-123": ["ops.configuration_source_member","rpt_demand_proposal_id","rpt.demand_proposal"],
  "FE-124": ["ops.configuration_source_member","rpt_metric_definition_id","rpt.metric_definition"],
  "FE-125": ["ops.configuration_source_member","sim_assumption_set_id","sim.assumption_set"],
  "FE-126": ["ops.configuration_source_member","int_ai_invocation_id","int.ai_invocation"],
  "FE-127": ["ops.configuration_source_member","int_provider_connection_id","int.provider_connection"],
  "FE-128": ["ops.artifact_typed_subject","legal_hold_id","rec.legal_hold"],
  "FE-129": ["ops.configuration_source_member","rec_retention_policy_id","rec.retention_policy"],
  "FE-130": ["ops.evidence_artifact","retention_policy_id","rec.retention_policy"],
  "FE-131": ["inv.recall_disposition_event","return_custody_link_id","com.return_line_custody_link"],
  "FE-132": ["pay.refund_case","return_id","com.return_case"],
  "FE-133": ["pay.tender_allocation_line","guest_check_id","com.guest_check"],
  "FE-134": ["fin.asset_source_member","retirement_id","ast.asset_retirement"],
  "FE-135": ["fin.certified_source_line","asset_id","ast.asset"],
  "FE-136": ["inv.quality_inspection","asset_id","ast.asset"],
  "FE-137": ["fin.source_attribution_correction","corrected_marketing_basis_id","agr.marketing_calculation_basis"],
  "FE-138": ["fin.source_attribution_correction","original_fixed_period_slot_id","agr.marketing_fixed_period_slot"],
  "FE-139": ["fin.source_attribution_correction","original_marketing_use_id","agr.marketing_source_consumption"],
  "FE-140": ["tre.funding_plan","forecast_ref","sim.forecast_version"],
  "FE-141": ["pay.payment_attempt","connection_ref","int.provider_connection"],
  "FE-142": ["mfg.trial","scenario_ref","sim.scenario"],
  "FE-143": ["job.certification","contract_version_id","agr.agreement_version"],
  "FE-144": ["job.service_job","contract_ref","agr.agreement_version"],
  "FE-145": ["job.variation","impact_preview_id","sim.impact_preview"]
 },
 "fk_cross": {
  "agr.agreement_version": [["signed_evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "agr.capital_commitment": [["party_id","mdm.party"],["tenant_id","sas.tenant"]],
  "agr.distribution_line": [["offset_allocation_ref","fin.open_item_allocation"],["party_id","mdm.party"],["tenant_id","sas.tenant"]],
  "agr.distribution_proposal": [["certified_close_snapshot_id","fin.close_snapshot"],["period_id","fin.fiscal_period"],["tenant_id","sas.tenant"]],
  "agr.donation_evidence": [["donor_party_id","mdm.party"],["evidence_id","ops.evidence_artifact"],["fund_id","tre.restricted_fund"],["item_id","mdm.item"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["valuation_ref","pol.registered_definition"]],
  "agr.franchise_settlement": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["tenant_id","sas.tenant"],["terms_id","sas.franchise_terms"]],
  "agr.grower_contract": [["field_ref","job.agricultural_field"],["grower_party_id","mdm.party"],["occurrence_id","ops.occurrence"],["rate_rule_id","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "agr.grower_settlement": [["deduction_rule_id","pol.registered_definition"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "agr.investor_interest": [["party_id","mdm.party"],["share_basis_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "agr.marketing_calculation_basis": [["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["restricted_fund_id","tre.restricted_fund"],["rounding_rule_id","pol.registered_definition"],["rule_version_id","pol.registered_definition"],["source_evidence_id","ops.evidence_artifact"],["tenant_id","sas.tenant"],["terms_id","sas.franchise_terms"]],
  "agr.marketing_contribution": [["evidence_id","ops.evidence_artifact"],["marketing_rule_version_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["restricted_fund_id","tre.restricted_fund"],["review_ref","pol.review_decision"],["tenant_id","sas.tenant"],["terms_id","sas.franchise_terms"]],
  "agr.marketing_fixed_period_slot": [["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["receipt_id","ops.command_receipt"],["restricted_fund_id","tre.restricted_fund"],["tenant_id","sas.tenant"],["terms_id","sas.franchise_terms"]],
  "agr.marketing_source_consumption": [["consumption_occurrence_id","ops.occurrence"],["journal_line_id","fin.journal_line"],["recognition_receipt_id","ops.command_receipt"],["restricted_fund_id","tre.restricted_fund"],["tenant_id","sas.tenant"],["terms_id","sas.franchise_terms"]],
  "agr.marketing_source_member": [["certified_source_line_id","fin.certified_source_line"],["classification_version_id","pol.registered_definition"],["journal_line_id","fin.journal_line"],["proof_provenance_id","ops.artifact_provenance"],["source_occurrence_id","ops.occurrence"],["source_receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "agr.partner_settlement_basis": [["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["party_id","mdm.party"],["tenant_id","sas.tenant"]],
  "agr.royalty_calculation": [["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["tenant_id","sas.tenant"],["terms_id","sas.franchise_terms"]],
  "ast.asset": [["capital_basis_ref","pol.registered_definition"],["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "ast.asset_assignment": [["evidence_ref","ops.evidence_artifact"],["location_id","org.location"],["tenant_id","sas.tenant"]],
  "ast.asset_downtime_interval": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "ast.asset_meter_reading": [["calibration_evidence_id","ops.evidence_artifact"],["measurement_evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "ast.asset_retirement": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "ast.facility": [["capacity_uom_id","mdm.unit"],["site_id","org.site"],["tenant_id","sas.tenant"]],
  "ast.folio_charge_line": [["evidence_id","ops.evidence_artifact"],["recognition_occurrence_id","ops.occurrence"],["source_charge_ref","ops.occurrence"],["tenant_id","sas.tenant"]],
  "ast.inspection": [["evidence_ref","ops.evidence_artifact"],["method_version_ref","pol.registered_definition"],["observer_id","iam.principal"],["tenant_id","sas.tenant"]],
  "ast.lease_terms": [["agreement_version_id","agr.agreement_version"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "ast.maintenance_order": [["checklist_revision_id","pol.registered_definition"],["cost_evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"],["verified_by_principal_id","iam.principal"]],
  "ast.maintenance_plan": [["competency_ref","pol.registered_definition"],["interval_rule_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["task_template_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "ast.rental_booking": [["customer_id","mdm.party"],["tenant_id","sas.tenant"]],
  "ast.rental_dispatch": [["condition_ref","pol.registered_definition"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "ast.room_folio": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "ast.room_occupancy_interval": [["evidence_id","ops.evidence_artifact"],["move_occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "ast.vehicle_service": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "ast.warranty_claim": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["warranty_ref","pol.registered_definition"]],
  "ast.warranty_coverage_binding": [["proof_provenance_id","ops.artifact_provenance"],["tenant_id","sas.tenant"],["warranty_version_id","pol.registered_definition"]],
  "aud.audit_record": [["occurrence_id","ops.occurrence"]],
  "aud.discrepancy": [["correction_receipt_ref","ops.command_receipt"]],
  "aud.evidence_receipt": [["artifact_ref","ops.evidence_artifact"]],
  "aud.fixture_manifest": [["expected_artifact_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"]],
  "aud.fixture_reset": [["occurrence_id","ops.occurrence"]],
  "cmp.calculation_run": [["period_id","fin.fiscal_period"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "cmp.compliance_case": [["evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "cmp.customs_status": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["shipment_id","pur.trade_shipment"],["tenant_id","sas.tenant"]],
  "cmp.external_authority": [["source_artifact_id","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "cmp.jurisdiction_policy": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "cmp.obligation": [["entity_id","org.legal_entity"],["period_id","fin.fiscal_period"],["tenant_id","sas.tenant"]],
  "cmp.regulatory_certification": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "cmp.tax_calculation": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "cmp.tax_line_classification": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "cmp.tax_rule_version": [["tenant_id","sas.tenant"]],
  "cmp.tax_workpaper": [["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["reconciliation_ref","aud.evidence_receipt"],["tenant_id","sas.tenant"]],
  "com.audience_version": [["filter_version_id","pol.registered_definition"],["occurrence_id","ops.occurrence"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "com.benefit": [["rule_version_ref","pol.policy_version"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "com.campaign": [["scope_id","iam.scope_registry"],["segment_version_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "com.channel_page": [["catalog_scope_id","iam.scope_registry"],["content_artifact_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "com.check_allocation_slice": [["occurrence_id","ops.occurrence"],["original_allocation_line_id","pay.tender_allocation_line"],["tenant_id","sas.tenant"]],
  "com.check_partition": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "com.consent_record": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["party_id","mdm.party"],["tenant_id","sas.tenant"]],
  "com.customer_entitlement": [["customer_id","mdm.party"],["delivery_evidence_id","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "com.customer_order": [["cash_shift_id","pay.cash_shift"],["customer_id","mdm.party"],["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "com.customer_remedy": [["tenant_id","sas.tenant"]],
  "com.customer_subscription": [["contract_ref","agr.agreement_version"],["customer_id","mdm.party"],["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "com.dealer_rebate": [["agreement_version_id","agr.agreement_version"],["party_id","mdm.party"],["period_id","fin.fiscal_period"],["review_id","pol.review_decision"]],
  "com.delivery_custody_link": [["base_uom_id","mdm.unit"],["conversion_version_id","mdm.conversion"],["lot_id","inv.stock_lot"],["movement_id","inv.movement"],["recognition_receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "com.delivery_line": [["item_id","mdm.item"],["location_id","org.location"],["lot_id","inv.stock_lot"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "com.guest_check": [["tenant_id","sas.tenant"]],
  "com.guest_check_line": [["rounding_version_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "com.guest_check_merge": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "com.guest_check_merge_source": [["tenant_id","sas.tenant"]],
  "com.kitchen_ticket": [["kitchen_scope_id","iam.scope_registry"],["modifier_version_id","pol.registered_definition"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "com.kitchen_ticket_assignment": [["kitchen_scope_id","iam.scope_registry"],["modifier_version_id","pol.registered_definition"],["occurrence_id","ops.occurrence"],["receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "com.kitchen_ticket_line_event": [["actor_principal_id","iam.principal"],["authority_decision_id","iam.scope_decision"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "com.lead": [["contact_ref","mdm.party_contact"],["occurrence_id","ops.occurrence"],["party_id","mdm.party"],["tenant_id","sas.tenant"]],
  "com.menu_item_version_binding": [["item_id","mdm.item"],["kitchen_scope_id","iam.scope_registry"],["modifier_version_id","pol.registered_definition"],["publication_occurrence_id","ops.occurrence"]],
  "com.menu_version": [["modifier_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "com.opportunity": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "com.order_line": [["item_id","mdm.item"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "com.order_line_menu_snapshot": [["kitchen_scope_id","iam.scope_registry"],["modifier_version_id","pol.registered_definition"],["order_occurrence_id","ops.occurrence"]],
  "com.prepared_void": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"],["waste_evidence_id","ops.evidence_artifact"]],
  "com.price_rule": [["proof_ref","ops.evidence_artifact"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "com.quote": [["customer_id","mdm.party"],["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "com.quote_conversion": [["acceptance_evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "com.quote_line": [["conversion_version_ref","mdm.conversion"],["item_or_service_ref","mdm.item"],["rounding_rule_ref","pol.registered_definition"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"],["variant_ref","mdm.item_variant"]],
  "com.quote_line_menu_snapshot": [["kitchen_scope_id","iam.scope_registry"],["modifier_version_id","pol.registered_definition"],["publication_occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "com.restaurant_table": [["site_id","org.site"],["tenant_id","sas.tenant"]],
  "com.return_case": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "com.return_line": [["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "com.return_line_custody_link": [["base_uom_id","mdm.unit"],["conversion_version_id","mdm.conversion"],["movement_id","inv.movement"],["source_receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "com.serial_customer_return_link": [["custody_event_id","inv.serial_custody_event"],["tenant_id","sas.tenant"]],
  "com.serial_delivery_link": [["custody_event_id","inv.serial_custody_event"],["serial_id","inv.serial"],["tenant_id","sas.tenant"]],
  "com.shipment_promise": [["evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "com.support_case": [["occurrence_id","ops.occurrence"],["party_id","mdm.party"],["sla_version_id","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "com.support_warranty_binding": [["proof_provenance_id","ops.artifact_provenance"],["tenant_id","sas.tenant"],["warranty_version_id","pol.registered_definition"]],
  "com.table_session": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["site_id","org.site"],["tenant_id","sas.tenant"]],
  "fin.account": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "fin.account_plan": [["account_definition_ref","pol.registered_definition"],["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "fin.actual_cost_pool": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "fin.asset_book_version": [["asset_id","ast.asset"],["basis_evidence_id","ops.evidence_artifact"],["entity_id","org.legal_entity"],["method_definition_id","pol.registered_definition"],["occurrence_id","ops.occurrence"],["policy_version_id","pol.policy_version"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "fin.asset_depreciation_slot": [["measurement_provenance_id","ops.artifact_provenance"],["method_version_id","pol.registered_definition"],["publication_receipt_id","ops.command_receipt"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "fin.asset_effect_basis": [["asset_id","ast.asset"],["calculation_evidence_id","ops.evidence_artifact"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "fin.asset_recognition_source_use": [["effect_slot_id","ops.committed_effect_slot"],["receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "fin.asset_source_event_basis": [["asset_id","ast.asset"],["evidence_id","ops.evidence_artifact"],["preparation_occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["source_occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "fin.asset_source_member": [["proof_provenance_id","ops.artifact_provenance"],["retirement_id","ast.asset_retirement"],["review_decision_id","pol.review_decision"],["source_occurrence_id","ops.occurrence"],["source_receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "fin.certified_source_line": [["asset_id","ast.asset"],["classification_definition_id","pol.registered_definition"],["proof_provenance_id","ops.artifact_provenance"],["publication_receipt_id","ops.command_receipt"],["review_decision_id","pol.review_decision"],["source_occurrence_id","ops.occurrence"],["source_receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "fin.close_snapshot": [["entity_id","org.legal_entity"],["reconciliation_ref","aud.evidence_receipt"],["tenant_id","sas.tenant"]],
  "fin.consolidated_close": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "fin.consolidation_perimeter": [["approval_id","pol.review_decision"],["method_version_id","pol.registered_definition"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "fin.cost_allocation_line": [["tenant_id","sas.tenant"]],
  "fin.cost_allocation_source_line": [["basis_version_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["source_effect_ref","ops.committed_effect_slot"],["tenant_id","sas.tenant"]],
  "fin.cost_layer": [["entity_id","org.legal_entity"],["method_version_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "fin.fiscal_period": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "fin.fx_rate_version": [["occurrence_id","ops.occurrence"],["source_evidence_id","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "fin.intercompany_match": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "fin.journal": [["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["policy_version_id","pol.policy_version"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "fin.journal_line": [["tenant_id","sas.tenant"]],
  "fin.landed_cost_basis": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "fin.open_item": [["entity_id","org.legal_entity"],["party_id","mdm.party"],["tenant_id","sas.tenant"]],
  "fin.open_item_allocation": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "fin.period_allocation_line": [["tenant_id","sas.tenant"]],
  "fin.period_allocation_schedule": [["entity_id","org.legal_entity"],["method_version_id","pol.registered_definition"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "fin.period_reopen": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "fin.project_cost_line_basis": [["posting_receipt_id","ops.command_receipt"],["recognized_policy_version_id","pol.registered_definition"],["tenant_id","sas.tenant"],["verified_match_receipt_id","ops.command_receipt"]],
  "fin.source_attribution_correction": [["corrected_marketing_basis_id","agr.marketing_calculation_basis"],["correction_effect_slot_id","ops.committed_effect_slot"],["occurrence_id","ops.occurrence"],["original_fixed_period_slot_id","agr.marketing_fixed_period_slot"],["original_marketing_use_id","agr.marketing_source_consumption"],["receipt_id","ops.command_receipt"],["review_decision_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "fin.supplier_claim_recognition_basis": [["classification_definition_id","pol.registered_definition"],["entity_id","org.legal_entity"],["legal_evidence_id","ops.artifact_provenance"],["review_decision_id","pol.review_decision"],["supplier_id","mdm.party"],["tenant_id","sas.tenant"]],
  "fin.supplier_claim_recognition_use": [["allocation_effect_slot_id","ops.committed_effect_slot"],["journal_effect_slot_id","ops.committed_effect_slot"],["open_item_effect_slot_id","ops.committed_effect_slot"],["receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "fin.tax_posting": [["rule_version_ref","cmp.tax_rule_version"],["tenant_id","sas.tenant"]],
  "hr.accepted_offer_conversion": [["conversion_receipt_id","ops.command_receipt"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.advance_recovery_allocation": [["effect_slot_id","ops.committed_effect_slot"],["tenant_id","sas.tenant"]],
  "hr.applicant": [["business_id","org.business"],["consent_ref","com.consent_record"],["private_profile_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "hr.attendance_day": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "hr.attendance_punch": [["tenant_id","sas.tenant"]],
  "hr.candidate_decision": [["consent_ref","com.consent_record"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.compensation_version": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["rule_version_id","pol.policy_version"],["tenant_id","sas.tenant"]],
  "hr.competency": [["evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "hr.department": [["business_id","org.business"],["tenant_id","sas.tenant"]],
  "hr.employment_version": [["join_date_evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.exit_clearance": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.final_settlement": [["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.incentive_accrual": [["period_id","fin.fiscal_period"],["rule_version_ref","pol.policy_version"],["tenant_id","sas.tenant"]],
  "hr.leave_accrual": [["calculation_evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "hr.leave_balance_snapshot": [["tenant_id","sas.tenant"]],
  "hr.leave_cancellation": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.leave_carry": [["calculation_evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "hr.leave_entitlement_cohort": [["tenant_id","sas.tenant"]],
  "hr.leave_ledger": [["leave_type_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["period_ref","fin.fiscal_period"],["tenant_id","sas.tenant"]],
  "hr.leave_policy_version": [["accrual_rule_ref","pol.registered_definition"],["carry_rule_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "hr.leave_request_allocation": [["occurrence_id","ops.occurrence"],["request_id","pol.action_request"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.offer_acceptance": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.offer_lifecycle_event": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.offer_terms": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"],["terms_evidence_id","ops.evidence_artifact"]],
  "hr.overtime_approval": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["rule_version_id","pol.policy_version"],["tenant_id","sas.tenant"]],
  "hr.partial_leave_request": [["tenant_id","sas.tenant"]],
  "hr.pay_amendment": [["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "hr.pay_amendment_line": [["component_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "hr.pay_component_calculation": [["rounding_rule_version_id","pol.registered_definition"],["rule_version_id","pol.policy_version"],["tenant_id","sas.tenant"]],
  "hr.pay_line": [["component_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "hr.pay_run": [["entity_id","org.legal_entity"],["liability_journal_id","fin.journal"],["period_id","fin.fiscal_period"],["rule_version_ref","pol.policy_version"],["tenant_id","sas.tenant"]],
  "hr.payrun_snapshot_event": [["occurrence_id","ops.occurrence"],["policy_version_id","pol.policy_version"],["tenant_id","sas.tenant"]],
  "hr.performance_period": [["policy_version_id","pol.policy_version"],["review_id","pol.review_decision"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "hr.performance_review": [["authority_decision_id","iam.scope_decision"],["goal_version_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["review_evidence_id","ops.evidence_artifact"],["reviewer_id","iam.principal"],["tenant_id","sas.tenant"]],
  "hr.position": [["business_id","org.business"],["competency_profile_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "hr.recruitment_case": [["approval_id","pol.review_decision"],["business_id","org.business"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "hr.shift": [["site_id","org.site"],["tenant_id","sas.tenant"]],
  "hr.training_evidence": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "hr.work_calendar": [["holiday_dates_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"],["weekly_off_ref","pol.registered_definition"]],
  "hr.work_time": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.worker": [["entity_id","org.legal_entity"],["party_id","mdm.party"],["principal_id","iam.principal"],["tenant_id","sas.tenant"]],
  "hr.worker_identity_link": [["alias_ref","mdm.identity_crosswalk"],["occurrence_id","ops.occurrence"],["principal_id","iam.principal"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "hr.worker_site_assignment": [["occurrence_id","ops.occurrence"],["site_id","org.site"],["tenant_id","sas.tenant"]],
  "hr.workforce_advance": [["occurrence_id","ops.occurrence"],["recovery_rule_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "iam.authority_revision": [["occurrence_id","ops.occurrence"]],
  "iam.device_revocation": [["occurrence_id","ops.occurrence"]],
  "img.bridge_parity_binding": [["tenant_id","sas.tenant"],["test_receipt_id","ops.command_receipt"]],
  "img.bridge_proposal": [["approval_ref","pol.review_decision"],["mapping_artifact_id","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "img.parity_case": [["tenant_id","sas.tenant"]],
  "img.protected_baseline_manifest": [["tenant_id","sas.tenant"]],
  "img.protected_configuration_receipt": [["command_receipt_id","ops.command_receipt"],["custodian_decision_id","iam.scope_decision"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "img.protected_configuration_source_member": [["snapshot_provenance_id","ops.artifact_provenance"],["tenant_id","sas.tenant"]],
  "img.protected_scope_binding": [["business_id","org.business"],["restricted_policy_version_id","pol.policy_version"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "int.adapter_certification": [["approval_id","pol.review_decision"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "int.adapter_version": [["proof_ref","aud.evidence_receipt"],["tenant_id","sas.tenant"]],
  "int.ai_invocation": [["consent_ref","com.consent_record"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "int.campaign_dispatch": [["audience_id","com.audience_version"],["content_version_id","com.channel_page"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "int.canonical_event": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "int.delivery_attempt": [["tenant_id","sas.tenant"]],
  "int.device_binding": [["calibration_ref","pol.registered_definition"],["site_id","org.site"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "int.drive_scope_grant": [["consent_ref","com.consent_record"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "int.external_message": [["tenant_id","sas.tenant"]],
  "int.filing_intent": [["approval_id","pol.review_decision"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["workpaper_id","cmp.tax_workpaper"]],
  "int.inbox": [["tenant_id","sas.tenant"]],
  "int.outbox": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "int.provider_connection": [["consent_ref","com.consent_record"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "int.secret_handle": [["tenant_id","sas.tenant"]],
  "int.upload_reconciliation": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "int.webhook_receipt": [["tenant_id","sas.tenant"]],
  "inv.bin_move": [["evidence_id","ops.evidence_artifact"],["from_location_id","org.location"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["to_location_id","org.location"]],
  "inv.count_adjustment": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "inv.count_adjustment_line": [["action_request_id","pol.action_request"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "inv.count_discrepancy": [["base_uom_id","mdm.unit"],["tenant_id","sas.tenant"]],
  "inv.count_observation": [["evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "inv.count_session": [["location_id","org.location"],["observer_id","iam.principal"],["tenant_id","sas.tenant"]],
  "inv.custody_record": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.fefo_exception": [["occurrence_id","ops.occurrence"],["order_id","com.customer_order"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "inv.lot_genealogy_edge": [["evidence_id","ops.evidence_artifact"],["input_uom_id","mdm.unit"],["occurrence_id","ops.occurrence"],["output_uom_id","mdm.unit"],["tenant_id","sas.tenant"]],
  "inv.lot_receipt_origin": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["supplier_party_id","mdm.party"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "inv.movement": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "inv.movement_reversal": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "inv.pack_input_line": [["item_id","mdm.item"],["location_id","org.location"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "inv.pack_residual_line": [["item_id","mdm.item"],["location_id","org.location"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "inv.pack_unit": [["definition_version_ref","pol.registered_definition"],["item_id","mdm.item"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.quality_hold": [["evidence_id","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "inv.quality_inspection": [["asset_id","ast.asset"],["evidence_id","ops.evidence_artifact"],["method_version_id","pol.registered_definition"],["occurrence_id","ops.occurrence"],["recorded_by_principal_id","iam.principal"],["sample_unit_id","mdm.unit"],["sampling_plan_version_id","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "inv.quality_inspection_review": [["authority_decision_id","iam.scope_decision"],["method_version_id","pol.registered_definition"],["review_id","pol.review_decision"],["reviewer_principal_id","iam.principal"],["tenant_id","sas.tenant"]],
  "inv.quality_sample_observation": [["calibration_evidence_id","ops.evidence_artifact"],["evidence_id","ops.evidence_artifact"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "inv.recall_affected_delivery": [["base_uom_id","mdm.unit"],["delivery_line_id","com.delivery_line"],["tenant_id","sas.tenant"]],
  "inv.recall_affected_stock": [["base_uom_id","mdm.unit"],["tenant_id","sas.tenant"]],
  "inv.recall_case": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"],["trace_receipt_id","ops.command_receipt"]],
  "inv.recall_closure_event": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["source_receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "inv.recall_disposition": [["evidence_id","ops.evidence_artifact"],["location_id","org.location"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.recall_disposition_event": [["base_uom_id","mdm.unit"],["occurrence_id","ops.occurrence"],["proof_provenance_id","ops.artifact_provenance"],["receipt_id","ops.command_receipt"],["return_custody_link_id","com.return_line_custody_link"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "inv.recall_open_event": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.recall_scope_revision": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "inv.recall_trace_edge": [["tenant_id","sas.tenant"]],
  "inv.recall_trace_lot": [["tenant_id","sas.tenant"]],
  "inv.recall_trace_snapshot": [["scope_id","iam.scope_registry"],["source_receipt_id","ops.command_receipt"],["tenant_id","sas.tenant"]],
  "inv.reservation": [["tenant_id","sas.tenant"]],
  "inv.reservation_event": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.serial": [["item_id","mdm.item"],["tenant_id","sas.tenant"]],
  "inv.serial_count_baseline": [["tenant_id","sas.tenant"]],
  "inv.serial_count_snapshot": [["base_uom_id","mdm.unit"],["tenant_id","sas.tenant"],["tracking_policy_version_id","pol.registered_definition"]],
  "inv.serial_custody_event": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.serial_receipt_origin": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.serial_reservation_binding": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.serial_supplier_return_link": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.shipment_manifest_member": [["base_uom_id","mdm.unit"],["tenant_id","sas.tenant"]],
  "inv.stock_account": [["external_owner_party_id","mdm.party"],["item_id","mdm.item"],["location_id","org.location"],["tenant_id","sas.tenant"],["title_entity_id","org.legal_entity"],["variant_id","mdm.item_variant"]],
  "inv.stock_issue": [["evidence_id","ops.evidence_artifact"],["location_id","org.location"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "inv.stock_lot": [["item_id","mdm.item"],["tenant_id","sas.tenant"],["variant_id","mdm.item_variant"]],
  "inv.transfer": [["from_location_id","org.location"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["to_location_id","org.location"]],
  "inv.transfer_line": [["item_id","mdm.item"],["location_id","org.location"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "job.acceptance_record": [["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "job.agricultural_field": [["area_unit_id","mdm.unit"],["business_id","org.business"],["location_id","org.location"],["tenant_id","sas.tenant"]],
  "job.boq_line": [["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "job.boq_version": [["approval_ref","pol.review_decision"],["contract_ref","agr.agreement_version"],["tenant_id","sas.tenant"]],
  "job.budget": [["tenant_id","sas.tenant"]],
  "job.certification": [["contract_version_id","agr.agreement_version"],["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "job.certification_line": [["evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "job.crop_plan": [["budget_ref","tre.budget_envelope"],["crop_item_id","mdm.item"],["method_version_id","pol.registered_definition"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "job.field_activity": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "job.milestone_evidence": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "job.project": [["business_id","org.business"],["customer_id","mdm.party"],["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "job.project_billing_basis": [["customer_id","mdm.party"],["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "job.project_billing_basis_line": [["tenant_id","sas.tenant"]],
  "job.project_billing_link": [["effect_slot_id","ops.committed_effect_slot"],["invoice_line_ref","fin.journal_line"],["open_item_id","fin.open_item"],["tenant_id","sas.tenant"]],
  "job.project_close": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "job.project_document": [["artifact_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "job.project_material_return": [["destination_location_id","org.location"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["original_issue_id","inv.stock_issue"]],
  "job.project_milestone": [["contract_version_ref","agr.agreement_version"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "job.project_obligation_line": [["billing_basis_ref","pol.registered_definition"],["contract_version_id","agr.agreement_version"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "job.repair_intake": [["customer_id","mdm.party"],["tenant_id","sas.tenant"]],
  "job.retention_claim": [["contract_ref","agr.agreement_version"],["tenant_id","sas.tenant"]],
  "job.retention_release": [["acceptance_evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "job.service_job": [["business_id","org.business"],["contract_ref","agr.agreement_version"],["customer_id","mdm.party"],["tenant_id","sas.tenant"]],
  "job.variation": [["approval_evidence_ref","ops.evidence_artifact"],["impact_preview_id","sim.impact_preview"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "job.variation_line": [["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "job.work_visit": [["evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "mdm.attribute_version": [["attribute_schema_id","pol.attribute_schema"],["review_id","pol.review_decision"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "mdm.barcode_alias": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "mdm.conversion": [["tenant_id","sas.tenant"]],
  "mdm.identity_crosswalk": [["canonical_scope_id","iam.scope_registry"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "mdm.identity_crosswalk_typed_target": [["ast_asset_id","ast.asset"],["hr_worker_id","hr.worker"],["org_business_id","org.business"],["org_legal_entity_id","org.legal_entity"],["org_location_id","org.location"],["org_site_id","org.site"],["tenant_id","sas.tenant"]],
  "mdm.import_row": [["tenant_id","sas.tenant"]],
  "mdm.item": [["tenant_id","sas.tenant"]],
  "mdm.item_variant": [["tenant_id","sas.tenant"]],
  "mdm.legacy_identity_source_manifest": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "mdm.master_retirement": [["tenant_id","sas.tenant"]],
  "mdm.opening_batch": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "mdm.party": [["tenant_id","sas.tenant"]],
  "mdm.party_contact": [["consent_ref","com.consent_record"],["tenant_id","sas.tenant"]],
  "mdm.party_initial_attribute_value": [["attribute_scope_id","iam.scope_registry"],["schema_id","pol.attribute_schema"]],
  "mdm.party_role": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "mdm.unit": [["tenant_id","sas.tenant"]],
  "mfg.bom": [["output_item_id","mdm.item"],["tenant_id","sas.tenant"]],
  "mfg.cost_allocation_evidence": [["basis_version_ref","pol.registered_definition"],["cost_pool_ref","fin.actual_cost_pool"],["evidence_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "mfg.downtime_record": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.input_return": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.operation_progress": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.operation_schedule": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.production_resource": [["site_id","org.site"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "mfg.recipe_version": [["method_ref","pol.registered_definition"],["output_item_id","mdm.item"],["tenant_id","sas.tenant"]],
  "mfg.routing_operation": [["competency_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "mfg.subcontract_issue": [["contract_id","agr.agreement_version"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["partner_id","mdm.party"],["tenant_id","sas.tenant"]],
  "mfg.subcontract_receipt": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.transform_input_line": [["item_id","mdm.item"],["location_id","org.location"],["lot_id","inv.stock_lot"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "mfg.transform_loss_line": [["item_id","mdm.item"],["location_id","org.location"],["lot_id","inv.stock_lot"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "mfg.transform_output_line": [["item_id","mdm.item"],["location_id","org.location"],["lot_id","inv.stock_lot"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "mfg.transformation": [["evidence_ref","ops.evidence_artifact"],["method_version_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.trial": [["actual_occurrence_id","ops.occurrence"],["evidence_ref","ops.evidence_artifact"],["scenario_ref","sim.scenario"],["tenant_id","sas.tenant"]],
  "mfg.wip_input_line": [["item_id","mdm.item"],["location_id","org.location"],["lot_id","inv.stock_lot"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "mfg.wip_record": [["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.work_order": [["output_item_id","mdm.item"],["site_id","org.site"],["tenant_id","sas.tenant"]],
  "mfg.yield": [["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "mfg.yield_output_line": [["item_id","mdm.item"],["location_id","org.location"],["lot_id","inv.stock_lot"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "mfg.yield_waste_line": [["item_id","mdm.item"],["location_id","org.location"],["lot_id","inv.stock_lot"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "ops.artifact_provenance": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "ops.artifact_typed_subject": [["asset_book_version_id","fin.asset_book_version"],["asset_id","ast.asset"],["candidate_decision_id","hr.candidate_decision"],["capability_assignment_id","pro.capability_assignment"],["delivery_serial_id","com.serial_delivery_link"],["folio_id","ast.room_folio"],["inspection_id","inv.quality_inspection"],["journal_line_id","fin.journal_line"],["legal_hold_id","rec.legal_hold"],["order_id","com.customer_order"],["project_id","job.project"],["quote_id","com.quote"],["recall_case_id","inv.recall_case"],["receipt_line_id","pur.receipt_line"],["recruitment_case_id","hr.recruitment_case"],["scenario_decision_id","sim.decision_version"],["supplier_return_id","pur.supplier_return"],["tenant_id","sas.tenant"],["trade_shipment_id","pur.trade_shipment"],["worker_id","hr.worker"]],
  "ops.command_receipt": [["actor_id","iam.principal"],["request_ref","pol.action_request"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "ops.committed_effect_slot": [["tenant_id","sas.tenant"]],
  "ops.configuration_consumption_effect": [["tenant_id","sas.tenant"]],
  "ops.configuration_consumption_receipt": [["authorization_decision_id","iam.scope_decision"],["platform_activation_attestation_id","sas.tenant_activation_attestation"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "ops.configuration_source_member": [["agr_agreement_version_id","agr.agreement_version"],["agr_marketing_contribution_id","agr.marketing_contribution"],["ast_maintenance_plan_id","ast.maintenance_plan"],["ast_warranty_claim_id","ast.warranty_claim"],["aud_release_gate_id","aud.release_gate"],["cmp_tax_rule_version_id","cmp.tax_rule_version"],["com_benefit_id","com.benefit"],["com_channel_page_id","com.channel_page"],["com_consent_record_id","com.consent_record"],["com_customer_remedy_id","com.customer_remedy"],["com_customer_subscription_id","com.customer_subscription"],["com_dealer_rebate_id","com.dealer_rebate"],["com_menu_version_id","com.menu_version"],["com_order_line_id","com.order_line"],["com_price_rule_id","com.price_rule"],["com_support_case_id","com.support_case"],["fin_account_plan_id","fin.account_plan"],["fin_consolidation_perimeter_id","fin.consolidation_perimeter"],["fin_cost_layer_id","fin.cost_layer"],["fin_fiscal_period_id","fin.fiscal_period"],["fin_fx_rate_version_id","fin.fx_rate_version"],["hr_compensation_version_id","hr.compensation_version"],["hr_competency_id","hr.competency"],["hr_exit_clearance_id","hr.exit_clearance"],["hr_leave_policy_version_id","hr.leave_policy_version"],["hr_position_id","hr.position"],["hr_shift_id","hr.shift"],["hr_training_evidence_id","hr.training_evidence"],["hr_work_calendar_id","hr.work_calendar"],["iam_authority_grant_id","iam.authority_grant"],["int_ai_invocation_id","int.ai_invocation"],["int_provider_connection_id","int.provider_connection"],["inv_count_adjustment_id","inv.count_adjustment"],["inv_count_session_id","inv.count_session"],["inv_fefo_exception_id","inv.fefo_exception"],["inv_quality_hold_id","inv.quality_hold"],["inv_quality_inspection_id","inv.quality_inspection"],["inv_stock_lot_id","inv.stock_lot"],["job_boq_line_id","job.boq_line"],["job_boq_version_id","job.boq_version"],["job_crop_plan_id","job.crop_plan"],["job_retention_claim_id","job.retention_claim"],["mfg_recipe_version_id","mfg.recipe_version"],["org_legal_entity_id","org.legal_entity"],["org_locale_policy_id","org.locale_policy"],["org_presentation_version_id","org.presentation_version"],["pay_cash_shift_id","pay.cash_shift"],["pol_attribute_schema_id","pol.attribute_schema"],["pol_policy_version_id","pol.policy_version"],["pol_registered_definition_id","pol.registered_definition"],["pol_tracking_version_id","pol.tracking_version"],["pro_activation_plan_id","pro.activation_plan"],["pro_capability_assignment_event_id","pro.capability_assignment_event"],["pro_capability_assignment_id","pro.capability_assignment"],["pro_compatibility_rule_id","pro.compatibility_rule"],["pro_pack_version_id","pro.pack_version"],["pro_profile_version_id","pro.profile_version"],["pur_supplier_qualification_id","pur.supplier_qualification"],["rec_retention_policy_id","rec.retention_policy"],["rpt_demand_proposal_id","rpt.demand_proposal"],["rpt_metric_definition_id","rpt.metric_definition"],["sas_activation_policy_version_id","sas.activation_policy_version"],["sas_entitlement_id","sas.entitlement"],["sas_franchise_terms_id","sas.franchise_terms"],["sas_owned_portfolio_membership_id","sas.owned_portfolio_membership"],["sas_plan_version_id","sas.plan_version"],["sas_resource_budget_id","sas.resource_budget"],["sas_resource_mode_history_id","sas.resource_mode_history"],["sas_subscription_term_history_id","sas.subscription_term_history"],["sas_tenant_class_history_id","sas.tenant_class_history"],["sim_assumption_set_id","sim.assumption_set"],["tenant_id","sas.tenant"],["tre_budget_envelope_id","tre.budget_envelope"],["tre_credit_policy_id","tre.credit_policy"],["tre_restricted_fund_id","tre.restricted_fund"]],
  "ops.dedup_case": [["tenant_id","sas.tenant"]],
  "ops.effect_binding": [["clearing_item_id","pay.clearing_item"],["commitment_event_id","tre.commitment_event"],["journal_id","fin.journal"],["movement_id","inv.movement"],["open_item_allocation_id","fin.open_item_allocation"],["open_item_id","fin.open_item"],["payrun_snapshot_event_id","hr.payrun_snapshot_event"],["recall_closure_event_id","inv.recall_closure_event"],["recall_disposition_event_id","inv.recall_disposition_event"],["recall_open_event_id","inv.recall_open_event"],["recall_scope_revision_id","inv.recall_scope_revision"],["reservation_event_id","inv.reservation_event"],["settlement_id","pay.settlement"],["tenant_id","sas.tenant"],["tender_allocation_line_id","pay.tender_allocation_line"],["tender_id","pay.tender"]],
  "ops.evidence_artifact": [["retention_policy_id","rec.retention_policy"],["tenant_id","sas.tenant"]],
  "ops.evidence_intent": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "ops.occurrence": [["actor_id","iam.principal"],["policy_version_id","pol.policy_version"],["tenant_id","sas.tenant"]],
  "ops.offline_dependency": [["tenant_id","sas.tenant"]],
  "ops.offline_envelope": [["actor_id","iam.principal"],["device_ref","iam.enrolled_device"],["tenant_id","sas.tenant"]],
  "ops.paper_form_version": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "org.hierarchy_setup_receipt": [["occurrence_id","ops.occurrence"],["result_manifest_ref","ops.evidence_artifact"]],
  "org.locale_policy": [["occurrence_id","ops.occurrence"]],
  "pay.bank_account": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "pay.bank_match": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "pay.bank_match_allocation": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "pay.bank_statement": [["artifact_id","ops.evidence_artifact"],["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pay.bank_statement_line": [["tenant_id","sas.tenant"]],
  "pay.cash_custody": [["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pay.cash_shift": [["custodian_id","iam.principal"],["site_id","org.site"],["tenant_id","sas.tenant"]],
  "pay.check_slice_reversal": [["occurrence_id","ops.occurrence"],["slice_id","com.check_allocation_slice"],["tenant_id","sas.tenant"]],
  "pay.clearing_item": [["tenant_id","sas.tenant"]],
  "pay.payment_attempt": [["connection_ref","int.provider_connection"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pay.payroll_payment": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["payrun_id","hr.pay_run"],["tenant_id","sas.tenant"],["worker_id","hr.worker"]],
  "pay.payroll_payment_reversal": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "pay.refund_allocation_binding": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pay.refund_attribution_correction": [["correction_occurrence_id","ops.occurrence"],["receipt_id","ops.command_receipt"],["review_decision_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "pay.refund_case": [["remedy_case_id","com.customer_remedy"],["return_id","com.return_case"],["tenant_id","sas.tenant"]],
  "pay.settlement": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pay.tender": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pay.tender_allocation": [["occurrence_id","ops.occurrence"],["order_id","com.customer_order"],["tenant_id","sas.tenant"]],
  "pay.tender_allocation_line": [["guest_check_id","com.guest_check"],["occurrence_id","ops.occurrence"],["order_id","com.customer_order"],["tenant_id","sas.tenant"]],
  "pol.action_request": [["occurrence_id","ops.occurrence"]],
  "pol.bounded_exception_binding": [["consumed_receipt_id","ops.command_receipt"],["proof_provenance_id","ops.artifact_provenance"],["publish_receipt_id","ops.command_receipt"]],
  "pol.capability_blueprint": [["schema_artifact_ref","ops.evidence_artifact"],["test_plan_ref","ops.evidence_artifact"]],
  "pol.configuration_assignment_event": [["command_receipt_id","ops.command_receipt"],["preview_id","sim.impact_preview"],["source_member_id","ops.configuration_source_member"]],
  "pol.registered_definition": [["definition_artifact_id","ops.evidence_artifact"]],
  "pol.review_intent_binding": [["creation_receipt_id","ops.command_receipt"]],
  "pol.review_intent_consumption": [["apply_receipt_id","ops.command_receipt"]],
  "pro.capability_assignment_event": [["disposition_plan_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"]],
  "pro.regulated_pack_proposal": [["occurrence_id","ops.occurrence"]],
  "pur.grower_delivery": [["contract_id","agr.grower_contract"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "pur.invoice_match": [["entity_id","org.legal_entity"],["supplier_id","mdm.party"],["tenant_id","sas.tenant"]],
  "pur.invoice_match_line": [["tenant_id","sas.tenant"]],
  "pur.invoice_receipt_allocation": [["base_uom_id","mdm.unit"],["conversion_version_ref","mdm.conversion"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pur.noninvoice_credit_basis": [["document_evidence_id","ops.evidence_artifact"],["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["supplier_id","mdm.party"],["tenant_id","sas.tenant"]],
  "pur.noninvoice_credit_basis_line": [["tenant_id","sas.tenant"]],
  "pur.purchase_advance_case": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"],["worker_id","hr.worker"]],
  "pur.purchase_close": [["invoice_reconciliation_id","aud.evidence_receipt"],["receipt_reconciliation_id","aud.evidence_receipt"],["review_id","pol.review_decision"]],
  "pur.purchase_line": [["item_id","mdm.item"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "pur.purchase_order": [["entity_id","org.legal_entity"],["supplier_id","mdm.party"],["tenant_id","sas.tenant"]],
  "pur.purchase_request": [["entity_id","org.legal_entity"],["requester_id","iam.principal"],["site_id","org.site"],["tenant_id","sas.tenant"]],
  "pur.receipt_evidence": [["evidence_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pur.receipt_line": [["location_id","org.location"],["tenant_id","sas.tenant"],["uom_id","mdm.unit"]],
  "pur.rfq": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pur.shipment_manifest_package": [["seal_provenance_id","ops.artifact_provenance"],["tenant_id","sas.tenant"]],
  "pur.shipment_manifest_receipt_lineage": [["base_uom_id","mdm.unit"],["evidence_provenance_id","ops.artifact_provenance"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pur.shipment_manifest_version": [["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pur.supplier_claim_disposition": [["occurrence_id","ops.occurrence"],["receipt_id","ops.command_receipt"],["review_decision_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "pur.supplier_credit_line": [["tenant_id","sas.tenant"]],
  "pur.supplier_credit_note": [["entity_id","org.legal_entity"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["supplier_id","mdm.party"],["tenant_id","sas.tenant"]],
  "pur.supplier_qualification": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["scope_id","iam.scope_registry"],["supplier_id","mdm.party"],["tenant_id","sas.tenant"]],
  "pur.supplier_quote": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["supplier_id","mdm.party"],["tenant_id","sas.tenant"]],
  "pur.supplier_return": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pur.supplier_return_line": [["conversion_version_ref","mdm.conversion"],["tenant_id","sas.tenant"],["unit_id","mdm.unit"]],
  "pur.trade_document": [["document_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "pur.trade_shipment": [["agreement_version_id","agr.agreement_version"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"],["title_rule_ref","pol.registered_definition"]],
  "rec.backup_component": [["tenant_id","sas.tenant"]],
  "rec.backup_manifest": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "rec.document_export": [["folder_scope_id","int.drive_scope_grant"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "rec.export_job": [["artifact_ref","ops.evidence_artifact"],["requester_id","iam.principal"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "rec.key_handle": [["tenant_id","sas.tenant"]],
  "rec.legal_hold": [["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "rec.legal_hold_event": [["actor_principal_id","iam.principal"],["authority_decision_id","iam.scope_decision"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "rec.purge_preview": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "rec.purge_receipt": [["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "rec.replay_cursor": [["last_event_id","int.canonical_event"],["tenant_id","sas.tenant"]],
  "rec.restore_plan": [["approval_ref","pol.review_decision"],["tenant_id","sas.tenant"]],
  "rec.restore_receipt": [["reconciliation_ref","aud.evidence_receipt"],["tenant_id","sas.tenant"]],
  "rec.retention_policy": [["authority_ref","cmp.external_authority"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "rpt.demand_proposal": [["item_id","mdm.item"],["method_ref","pol.registered_definition"],["site_id","org.site"],["tenant_id","sas.tenant"]],
  "rpt.donor_report": [["approval_id","pol.review_decision"],["fund_id","tre.restricted_fund"],["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["tenant_id","sas.tenant"]],
  "rpt.guide_version": [["tenant_id","sas.tenant"]],
  "rpt.metric_definition": [["formula_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "rpt.projection_cursor": [["last_event_id","int.canonical_event"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "rpt.report_definition": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "rpt.source_snapshot": [["scope_id","iam.scope_registry"],["source_manifest_ref","ops.evidence_artifact"],["tenant_id","sas.tenant"]],
  "sas.activation_scope_registry": [["adapter_version_id","int.adapter_version"]],
  "sas.franchise_agreement": [["agreement_version_id","agr.agreement_version"],["operator_party_id","mdm.party"]],
  "sas.franchise_outlet": [["operator_party_id","mdm.party"]],
  "sas.franchise_terms": [["agreement_version_id","agr.agreement_version"],["occurrence_id","ops.occurrence"],["operator_party_id","mdm.party"]],
  "sas.issuer_posting_receipt": [["issuer_tenant_id,issuer_occurrence_id","ops.occurrence"]],
  "sas.migration_receipt": [["restore_tenant_id,restore_receipt_id","rec.restore_receipt"]],
  "sas.offboarding_case": [["export_receipt_ref","rec.export_job"],["retention_policy_ref","rec.retention_policy"]],
  "sas.platform_configuration_source_member": [["target_tenant_id,com_channel_page_id","com.channel_page"],["target_tenant_id,int_provider_connection_id","int.provider_connection"]],
  "sas.platform_settlement": [["evidence_id","ops.evidence_artifact"]],
  "sas.support_grant": [["consent_evidence_ref","ops.evidence_artifact"]],
  "sim.actual_plan_comparison": [["occurrence_id","ops.occurrence"],["period_id","fin.fiscal_period"],["tenant_id","sas.tenant"]],
  "sim.assumption_set": [["formula_version_ref","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "sim.decision_event": [["actor_principal_id","iam.principal"],["authority_decision_id","iam.scope_decision"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "sim.decision_review_note": [["author_id","iam.principal"],["authority_decision_id","iam.scope_decision"],["evidence_ref","ops.evidence_artifact"],["note_ref","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "sim.decision_version": [["applied_receipt_id","ops.command_receipt"],["request_id","pol.action_request"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "sim.forecast_version": [["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "sim.impact_preview": [["preview_evidence_id","ops.evidence_artifact"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "sim.monitor_schedule": [["tenant_id","sas.tenant"]],
  "sim.recommendation": [["tenant_id","sas.tenant"]],
  "sim.scenario": [["owner_principal_id","iam.principal"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "sim.simulation_run": [["tenant_id","sas.tenant"]],
  "tre.actual_spend_allocation": [["tenant_id","sas.tenant"]],
  "tre.bank_instrument": [["entity_id","org.legal_entity"],["evidence_id","ops.evidence_artifact"],["occurrence_id","ops.occurrence"],["party_id","mdm.party"],["tenant_id","sas.tenant"]],
  "tre.budget_envelope": [["entity_id","org.legal_entity"],["policy_version_ref","pol.policy_version"],["tenant_id","sas.tenant"]],
  "tre.commitment_event": [["actual_spend_occurrence_id","ops.occurrence"],["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["tenant_id","sas.tenant"]],
  "tre.commitment_purchase_basis": [["approved_action_request_id","pol.action_request"],["boq_line_id","job.boq_line"],["entity_id","org.legal_entity"],["issue_receipt_id","ops.command_receipt"],["policy_version_id","pol.registered_definition"],["project_budget_id","job.budget"],["project_id","job.project"],["tenant_id","sas.tenant"]],
  "tre.commitment_restoration_binding": [["branch_approval_id","pol.review_decision"],["receipt_id","ops.command_receipt"],["reconsume_effect_slot_id","ops.committed_effect_slot"],["restoration_effect_slot_id","ops.committed_effect_slot"],["reversal_effect_slot_id","ops.committed_effect_slot"],["review_decision_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "tre.credit_policy": [["occurrence_id","ops.occurrence"],["party_id","mdm.party"],["review_id","pol.review_decision"],["scope_id","iam.scope_registry"],["tenant_id","sas.tenant"]],
  "tre.fund_close": [["carryover_rule_ref","pol.registered_definition"],["occurrence_id","ops.occurrence"],["review_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "tre.funding_plan": [["approval_ref","pol.review_decision"],["entity_id","org.legal_entity"],["forecast_ref","sim.forecast_version"],["tenant_id","sas.tenant"]],
  "tre.liquidity_projection": [["entity_id","org.legal_entity"],["forecast_version_ref","sim.forecast_version"],["tenant_id","sas.tenant"]],
  "tre.reserve_policy": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]],
  "tre.restricted_fund": [["agreement_version_id","agr.agreement_version"],["donor_party_id","mdm.party"],["entity_id","org.legal_entity"],["occurrence_id","ops.occurrence"],["restriction_version_id","pol.registered_definition"],["tenant_id","sas.tenant"]],
  "tre.spend_attribution_correction": [["correction_occurrence_id","ops.occurrence"],["receipt_id","ops.command_receipt"],["review_decision_id","pol.review_decision"],["tenant_id","sas.tenant"]],
  "tre.spend_commitment": [["entity_id","org.legal_entity"],["tenant_id","sas.tenant"]]
 },
 "packages": {
  "B00": {"actions":[],"depends_on":[],"exit_gate":"Signed exact manifest, explicit Build GO, clean environment and cost guard; no open blocking design gaps.","held_contracts":[],"tables":[],"workflows":[]},
  "B01": {"actions":[],"depends_on":["B00"],"exit_gate":"Exact locked manifest and approved fresh repository designation plus valid Build GO; isolated synthetic environment; deterministic build, secret scan, deny-by-default, staged FK dependencies and exact writer admission evidence. No old repository code dependency or competing implementation source.","held_contracts":[],"tables":[],"workflows":[]},
  "B02": {"actions":["ActivateProfile","AdoptRequest","AdoptWorkshopRelease","AssignIndependentCheck","BindFranchiseOutlet","ChangeEntitlement","ChangeGroup","ComposeProfile","ConfigureLocation","CreateSite","DefineAttribute","EnableTracking","EvaluateReleaseGate","EvaluateResourceBudget","ExportAndOffboard","GrantAuthority","GrantSupport","IssuePlatformInvoice","PauseSite","PreviewActivation","ProposeRegulatedPack","ProvisionBusiness","ProvisionBusinessHierarchy","ProvisionLegalEntity","ProvisionTenant","PublishBrand","PublishFranchiseTerms","PublishLocalePolicy","PublishPlatformPlan","PublishPolicy","PublishWorkspaceLayout","RecordEvidence","RecordMigrationReceipt","RecordPlatformSettlement","RegisterCapability","RegisterCapabilityBlueprint","RegisterFixture","RegisterRuleDefinition","RequestAction","RequestUpgradeApproval","ResetFixture","ResolveDiscrepancy","ResolveScope","ResumeSite","ResumeTenant","RetirePack","ReviewAction","RevokeAuthority","RevokeDevice","SetResourceMode","SuspendTenant","SwitchContext","TransitionActivationLane","TransitionBusinessLifecycle","TransitionCapabilityAssignment","TransitionFranchiseOutlet","TransitionPlatformSubscription","TransitionRequest"],"depends_on":["B01"],"exit_gate":"Owner direct vs staff delegated, revocation, cross-tenant read/write negative, profile activation preview, support expiry, tenant suspension, quota guard; no implicit IMG inheritance.; certify own empire independent of commercial billing and full independent tenant lifecycle on synthetic data.","held_contracts":["PublishBoundedException@0.26r-held-exception-direct","PublishConfigurationAssignment@0.26r-held-control","RequestAction@0.26r-held-review-intent-request","ResetConfigurationAssignment@0.26r-held-control","ResolveEffectiveConfiguration@0.26r-held-control","ReviewWarrantyCoverage@0.24r-held-review-intent","SetScopedPresentationPreference@0.26r-held-control","TransitionActivationLane@0.15-e15-design"],"tables":["aud.acceptance_case","aud.audit_record","aud.discrepancy","aud.evidence_receipt","aud.fixture_manifest","aud.fixture_reset","aud.release_gate","aud.release_identity","aud.verification_case","iam.authority_grant","iam.authority_revision","iam.delegation","iam.device_revocation","iam.enrolled_device","iam.membership","iam.principal","iam.scope_decision","iam.scope_registry","org.brand","org.business","org.business_entity","org.group_membership","org.hierarchy_setup_receipt","org.legal_entity","org.locale_policy","org.location","org.presentation_version","org.reporting_group","org.site","pol.action_request","pol.approval_stage_assignment","pol.attribute_schema","pol.bounded_exception_binding","pol.capability","pol.capability_blueprint","pol.configuration_assignment_event","pol.policy_version","pol.registered_definition","pol.review_decision","pol.review_intent_binding","pol.review_intent_consumption","pol.tracking_version","pro.activation_method_member","pro.activation_pack_member","pro.activation_plan","pro.capability_assignment","pro.capability_assignment_event","pro.compatibility_rule","pro.pack_version","pro.profile_version","pro.regulated_pack_proposal","sas.activation_policy_version","sas.activation_scope_registry","sas.entitlement","sas.franchise_agreement","sas.franchise_outlet","sas.franchise_terms","sas.franchise_territory","sas.issuer_binding","sas.issuer_posting_receipt","sas.migration_receipt","sas.offboarding_case","sas.owned_portfolio","sas.owned_portfolio_membership","sas.plan_version","sas.platform_activation_review","sas.platform_authority_grant","sas.platform_configuration_receipt","sas.platform_configuration_source_member","sas.platform_invoice","sas.platform_invoice_line","sas.platform_root_trust_record","sas.platform_settlement","sas.platform_subscription","sas.resource_budget","sas.resource_mode_history","sas.subscription_term_history","sas.support_grant","sas.tenant","sas.tenant_activation_attestation","sas.tenant_class_history","sas.upgrade_proposal"],"workflows":["WF-CLOSE","WF-CONTINUITY","WF-COUNT","WF-DELEGATE","WF-GROUP","WF-OPS-GUIDE","WF-PROFILE-COMPOSITION","WF-QUALITY","WF-SETUP","WF-SITE-PAUSE","WF-VERIFY"]},
  "B03": {"actions":["ApproveOpening","CaptureOccurrence","OpenEvidenceIntent","PublishConversion","PublishFormVersion","PublishMasterAttribute","RegisterBarcode","RegisterEvidenceArtifact","RegisterIdentityCrosswalk","RegisterItem","RegisterParty","RegisterPartyContact","ReplayEnvelope","ResolveDuplicate","RetireMasterIdentity","StageOpening"],"depends_on":["B02"],"exit_gate":"Unknown vs measured zero and not applicable; collision rejection, paper/online dedup, stale offline authorization; no false committed receipt.","held_contracts":["PrepareLegacyIdentitySourceManifest@0.26r-held-legacy-manifest","RegisterEvidenceArtifact@0.24r-evidence-pair-design","RegisterIdentityCrosswalk@0.26r-held-crosswalk"],"tables":["mdm.attribute_version","mdm.barcode_alias","mdm.conversion","mdm.identity_crosswalk","mdm.identity_crosswalk_typed_target","mdm.import_row","mdm.item","mdm.item_variant","mdm.legacy_identity_source_manifest","mdm.master_retirement","mdm.opening_batch","mdm.party","mdm.party_contact","mdm.party_initial_attribute_value","mdm.party_role","mdm.unit","ops.artifact_provenance","ops.artifact_typed_subject","ops.command_receipt","ops.committed_effect_slot","ops.configuration_consumption_effect","ops.configuration_consumption_receipt","ops.configuration_source_member","ops.dedup_case","ops.effect_binding","ops.evidence_artifact","ops.evidence_intent","ops.occurrence","ops.offline_dependency","ops.offline_envelope","ops.paper_form_version"],"workflows":["WF-ASSET","WF-CONVERT","WF-IMPORT","WF-OFFLINE","WF-PAPER","WF-SETUP"]},
  "B04": {"actions":["AllocateCost","AllocateLandedCost","AllocateOpenItem","ApproveCountAdjustment","ApproveFEFOException","ApproveFundingPlan","ApproveSupplierQualification","AssignRestrictedFund","AuthorizePurchase","AuthorizeRefund","CertifyGrowerDelivery","ClosePeriod","ClosePurchaseOrder","CloseRecall","CloseRestrictedFund","ConfirmReceipt","DefineConsolidationPerimeter","DispatchStock","ExecutePeriodAllocationSlot","ExtendRecallScope","GenerateConsolidatedClose","ImportBankStatement","IssueStock","ManageCashShift","MatchBankStatement","MatchIntercompany","MatchSettlement","MatchSupplierInvoice","MoveStockWithinSite","OpenRecall","PackStock","PlaceQualityHold","PostJournal","PrepareAssetEffectBasis","PrepareRecallTraceSnapshot","PublishAssetBookVersion","PublishBudget","PublishChartOfAccounts","PublishCreditPolicy","PublishFXRate","PublishPeriodAllocationSchedule","PublishRFQ","RecognizeAssetEffect","RecognizeReceivable","RecognizeSupplierCreditNote","RecordCashHandover","RecordCashTender","RecordCount","RecordDisposition","RecordInspection","RecordManualBankTender","RecordPayrollPayment","RecordPurchaseRequest","RecordRecallDisposition","RecordReceiptEvidence","RecordSupplierQuote","RecordTradeDocument","RecordVerifiedCapture","RecordVerifiedRefund","RegisterBankInstrument","RegisterNonInvoiceSupplierCreditBasis","RegisterTradeShipment","ReleaseCommitment","ReleaseQuality","ReleaseReservation","ReopenPeriod","ReserveHeadroom","ReserveStock","ResolveAdvance","ResolveDiversion","ReturnSupplierGoods","ReverseJournal","ReversePayrollPayment","ReverseStockMovement","ReverseTenderAllocation","SplitTender","TraceLotGenealogy","ValidateMaterialCompatibility","ValidateRestrictedSpend"],"depends_on":["B03"],"exit_gate":"Exact balanced journal and quantity/cost reconciliations, concurrent reservations, 3-way match, rollback on injected failure, one effect per occurrence, manual payment without gateway.","held_contracts":["AttributeVerifiedRefundRemainder@0.24r-held-direct","CertifyFinancialSourceLine@0.24r-held-direct","CloseRecall@0.24r-held-direct","CorrectFinancialSourceAttribution@0.26r-held-direct-response-normalized","CorrectProcurementSpendAttribution@0.26r-held-direct-response-normalized","CorrectVerifiedRefundAttribution@0.26r-held-direct-response-normalized","ExtendRecallScope@0.24r-held-direct","PrepareSupplierClaimRecognitionBasis@0.26r-held-direct-response-normalized","PublishAssetDepreciationSlot@0.24r-held-direct","PublishVerifiedShipmentManifest@0.24r-held-direct","RecognizeCertifiedSupplierClaim@0.26r-held-direct-response-normalized","RecordRecallDisposition@0.24r-held-direct","RecordSupplierClaimEvidence@0.26r-held-direct-response-normalized"],"tables":["fin.account","fin.account_plan","fin.actual_cost_pool","fin.asset_book_version","fin.asset_depreciation_slot","fin.asset_effect_basis","fin.asset_recognition_source_use","fin.asset_source_event_basis","fin.asset_source_member","fin.certified_source_line","fin.close_snapshot","fin.consolidated_close","fin.consolidation_perimeter","fin.cost_allocation_line","fin.cost_allocation_source_line","fin.cost_layer","fin.fiscal_period","fin.fx_rate_version","fin.intercompany_match","fin.journal","fin.journal_line","fin.landed_cost_basis","fin.open_item","fin.open_item_allocation","fin.period_allocation_line","fin.period_allocation_schedule","fin.period_reopen","fin.project_cost_line_basis","fin.source_attribution_correction","fin.supplier_claim_recognition_basis","fin.supplier_claim_recognition_use","fin.tax_posting","inv.bin_move","inv.count_adjustment","inv.count_adjustment_line","inv.count_discrepancy","inv.count_observation","inv.count_session","inv.custody_record","inv.fefo_exception","inv.lot_genealogy_edge","inv.lot_receipt_origin","inv.movement","inv.movement_reversal","inv.pack_input_line","inv.pack_residual_line","inv.pack_unit","inv.quality_hold","inv.quality_inspection","inv.quality_inspection_review","inv.quality_sample_observation","inv.recall_affected_delivery","inv.recall_affected_stock","inv.recall_case","inv.recall_closure_event","inv.recall_disposition","inv.recall_disposition_event","inv.recall_open_event","inv.recall_scope_revision","inv.recall_trace_edge","inv.recall_trace_lot","inv.recall_trace_snapshot","inv.reservation","inv.reservation_event","inv.serial","inv.serial_count_baseline","inv.serial_count_snapshot","inv.serial_custody_event","inv.serial_receipt_origin","inv.serial_reservation_binding","inv.serial_supplier_return_link","inv.shipment_manifest_member","inv.stock_account","inv.stock_issue","inv.stock_lot","inv.transfer","inv.transfer_line","pay.bank_account","pay.bank_match","pay.bank_match_allocation","pay.bank_statement","pay.bank_statement_line","pay.cash_custody","pay.cash_shift","pay.check_slice_reversal","pay.clearing_item","pay.payment_attempt","pay.payroll_payment","pay.payroll_payment_reversal","pay.refund_allocation_binding","pay.refund_attribution_correction","pay.refund_case","pay.settlement","pay.tender","pay.tender_allocation","pay.tender_allocation_line","pur.grower_delivery","pur.invoice_match","pur.invoice_match_line","pur.invoice_receipt_allocation","pur.noninvoice_credit_basis","pur.noninvoice_credit_basis_line","pur.purchase_advance_case","pur.purchase_close","pur.purchase_line","pur.purchase_order","pur.purchase_request","pur.receipt_evidence","pur.receipt_line","pur.rfq","pur.shipment_manifest_package","pur.shipment_manifest_receipt_lineage","pur.shipment_manifest_version","pur.supplier_claim_disposition","pur.supplier_credit_line","pur.supplier_credit_note","pur.supplier_qualification","pur.supplier_quote","pur.supplier_return","pur.supplier_return_line","pur.trade_document","pur.trade_shipment","tre.actual_spend_allocation","tre.bank_instrument","tre.budget_envelope","tre.commitment_event","tre.commitment_purchase_basis","tre.commitment_restoration_binding","tre.credit_policy","tre.fund_close","tre.funding_plan","tre.liquidity_projection","tre.reserve_policy","tre.restricted_fund","tre.spend_attribution_correction","tre.spend_commitment"],"workflows":["WF-ADVANCE","WF-ASSET","WF-CLOSE","WF-COMMISSION","WF-CONVERT","WF-COUNT","WF-DISPOSITION","WF-FUND","WF-GROUP","WF-PORT-CLEAR","WF-PRODUCE","WF-QUALITY","WF-RETAIL-REPAIR","WF-TRANSFER","WF-TRIAL"]},
  "B05": {"actions":["AcceptReturn","AdvanceOpportunity","AmendCustomerSubscription","ApprovePrice","AuthorizeRemedy","BuildAudience","CancelOrder","CommitOrder","CompleteTrial","ConsumeInputs","DispatchKitchenTicket","EscalateSupportCase","GrantCustomerEntitlement","ManageTableSession","MergeGuestChecks","OpenSupportCase","PartitionGuestCheck","PublishBenefit","PublishChannelPage","PublishMenu","PublishQuote","PublishRecipeBOM","RecordConsent","RecordDealerRebate","RecordDelivery","RecordDowntime","RecordLead","RecordOperationProgress","RecordSubcontractIssue","RecordSubcontractReceipt","RecordYield","ReleaseWorkOrder","RenewCustomerContract","ReturnInputs","RevokeCustomerEntitlement","RollbackChannelPage","ScheduleOperation","TransformLot","TransitionKitchenTicketLine","VoidPreparedOrder"],"depends_on":["B04"],"exit_gate":"Goods plus production representative slice: order to close, WIP and loss, recall, refund and duplicate protection; digital entitlement separate from platform.","held_contracts":["OpenSupportCase@0.22r-source-and-consumption-design-candidate","PublishQuote@0.22r-source-and-consumption-design-candidate"],"tables":["com.audience_version","com.benefit","com.campaign","com.channel_page","com.check_allocation_slice","com.check_partition","com.consent_record","com.customer_entitlement","com.customer_order","com.customer_remedy","com.customer_subscription","com.dealer_rebate","com.delivery_custody_link","com.delivery_line","com.guest_check","com.guest_check_line","com.guest_check_merge","com.guest_check_merge_source","com.kitchen_ticket","com.kitchen_ticket_assignment","com.kitchen_ticket_line_event","com.lead","com.menu_item_version_binding","com.menu_version","com.opportunity","com.order_line","com.order_line_menu_snapshot","com.prepared_void","com.price_rule","com.quote","com.quote_conversion","com.quote_line","com.quote_line_menu_snapshot","com.restaurant_table","com.return_case","com.return_line","com.return_line_custody_link","com.serial_customer_return_link","com.serial_delivery_link","com.shipment_promise","com.support_case","com.support_warranty_binding","com.table_session","mfg.bom","mfg.cost_allocation_evidence","mfg.downtime_record","mfg.input_return","mfg.operation_progress","mfg.operation_schedule","mfg.production_resource","mfg.recipe_version","mfg.routing_operation","mfg.subcontract_issue","mfg.subcontract_receipt","mfg.transform_input_line","mfg.transform_loss_line","mfg.transform_output_line","mfg.transformation","mfg.trial","mfg.wip_input_line","mfg.wip_record","mfg.work_order","mfg.yield","mfg.yield_output_line","mfg.yield_waste_line"],"workflows":["WF-ASSET","WF-ORDER-RECOVERY","WF-PRICE","WF-PRODUCE","WF-RETAIL-REPAIR","WF-TRIAL"]},
  "B06": {"actions":["AcceptAssetReturn","AcceptService","AccrueIncentive","AccrueLeave","AmendPayRun","ApproveLeave","ApproveOvertime","ApproveVariation","ApproveWorkforceAdvance","AssignAsset","AssignCoverage","AssignWorkerSite","BookAsset","CalculatePayRun","CancelLeave","CarryLeaveBalance","CertifyProgress","CloseProject","DeriveAttendance","DispatchRentalAsset","FreezePayRun","IntakeRepair","LinkWorkerIdentity","ManageRoomFolio","OpenRecruitment","ProposeFinalSettlement","PublishBOQ","PublishCompensationVersion","PublishCropPlan","PublishEmploymentVersion","PublishLeavePolicy","PublishMaintenancePlan","PublishProjectBillingBasis","PublishShift","PublishWorkCalendar","RecordAssetDowntime","RecordAssetMeterReading","RecordCandidateDecision","RecordFieldActivity","RecordMaintenance","RecordMilestoneEvidence","RecordPerformanceReview","RecordProjectDocument","RecordPunch","RecordTrainingEvidence","RecordVehicleService","RecordWarrantyClaim","RecordWorkTime","RegisterAsset","RegisterLeaseTerms","RegisterProject","RegisterServiceJob","RegisterWorker","ReleaseRetention","RequestPartialDayLeave","RetireAsset","ReturnCustomerProperty","ReturnProjectMaterial","RevokeWorkerIdentity","ScheduleService","StartExitClearance","TransitionPayRun"],"depends_on":["B04"],"exit_gate":"Construction and nonstock service representative slices; earned vs invoiced; retention; attendance/leave/payroll freeze-amend; no fictitious stock; custodied customer property not owned inventory.","held_contracts":["RecordWarrantyClaim@0.22r-source-and-consumption-design-candidate"],"tables":["ast.asset","ast.asset_assignment","ast.asset_downtime_interval","ast.asset_meter_reading","ast.asset_retirement","ast.facility","ast.folio_charge_line","ast.inspection","ast.lease_terms","ast.maintenance_order","ast.maintenance_plan","ast.rental_booking","ast.rental_dispatch","ast.room_folio","ast.room_occupancy_interval","ast.vehicle_service","ast.warranty_claim","ast.warranty_coverage_binding","hr.accepted_offer_conversion","hr.advance_recovery_allocation","hr.applicant","hr.attendance_day","hr.attendance_punch","hr.candidate_decision","hr.compensation_version","hr.competency","hr.department","hr.employment_version","hr.exit_clearance","hr.final_settlement","hr.incentive_accrual","hr.leave_accrual","hr.leave_balance_snapshot","hr.leave_cancellation","hr.leave_carry","hr.leave_entitlement_cohort","hr.leave_ledger","hr.leave_policy_version","hr.leave_request_allocation","hr.offer_acceptance","hr.offer_lifecycle_event","hr.offer_terms","hr.overtime_approval","hr.partial_leave_request","hr.pay_amendment","hr.pay_amendment_line","hr.pay_component_calculation","hr.pay_line","hr.pay_run","hr.payrun_snapshot_event","hr.performance_period","hr.performance_review","hr.position","hr.recruitment_case","hr.shift","hr.training_evidence","hr.work_calendar","hr.work_time","hr.worker","hr.worker_identity_link","hr.worker_site_assignment","hr.workforce_advance","job.acceptance_record","job.agricultural_field","job.boq_line","job.boq_version","job.budget","job.certification","job.certification_line","job.crop_plan","job.field_activity","job.milestone_evidence","job.project","job.project_billing_basis","job.project_billing_basis_line","job.project_billing_link","job.project_close","job.project_document","job.project_material_return","job.project_milestone","job.project_obligation_line","job.repair_intake","job.retention_claim","job.retention_release","job.service_job","job.variation","job.variation_line","job.work_visit"],"workflows":["WF-ASSET","WF-COMMISSION","WF-CONTINUITY","WF-RETAIL-REPAIR"]},
  "B07": {"actions":["ApproveDistributionBasis","CalculateRoyalty","CalculateTax","ClassifyTaxLine","CreateImpactPreview","EvaluateObligation","GenerateGuide","PrepareMarketingContributionBasis","PrepareTaxWorkpaper","ProposeDecision","ProposeReplenishment","PublishDonorReport","PublishForecast","PublishMetricDefinition","PublishReport","PublishVerifiedRule","ReadScopedProjection","ReconcileFranchiseSettlement","ReconcileGrowerSettlement","RecordComplianceEvidence","RecordCustomsStatus","RecordDonation","RecordMarketingContribution","RecordPartnerEvidence","RecordRegulatoryCertification","RecordScenarioReviewAndMonitor","RefreshProjection","RegisterAgreement","RegisterGrowerContract","RunScenario"],"depends_on":["B04","B05","B06"],"exit_gate":"Simulation cannot post, effective rules reproduce history, scoped reports reconcile to authoritative ledgers, intercompany elimination not operational posting, statutory fixtures use explicitly synthetic values.","held_contracts":[],"tables":["agr.agreement_version","agr.capital_commitment","agr.distribution_line","agr.distribution_proposal","agr.donation_evidence","agr.franchise_settlement","agr.grower_contract","agr.grower_settlement","agr.investor_interest","agr.marketing_calculation_basis","agr.marketing_contribution","agr.marketing_fixed_period_slot","agr.marketing_source_consumption","agr.marketing_source_member","agr.partner_settlement_basis","agr.royalty_calculation","cmp.calculation_run","cmp.compliance_case","cmp.customs_status","cmp.external_authority","cmp.jurisdiction_policy","cmp.obligation","cmp.regulatory_certification","cmp.tax_calculation","cmp.tax_line_classification","cmp.tax_rule_version","cmp.tax_workpaper","rpt.demand_proposal","rpt.donor_report","rpt.guide_version","rpt.metric_definition","rpt.projection_cursor","rpt.report_definition","rpt.source_snapshot","sim.actual_plan_comparison","sim.assumption_set","sim.decision_event","sim.decision_review_note","sim.decision_version","sim.forecast_version","sim.impact_preview","sim.monitor_schedule","sim.recommendation","sim.scenario","sim.simulation_run"],"workflows":["WF-ASSET","WF-CLOSE","WF-COMMISSION","WF-CONVERT","WF-COUNT","WF-GROUP","WF-INVESTOR","WF-LEGAL-CALC","WF-OPS-GUIDE","WF-REPORT","WF-SITE-PAUSE","WF-TRIAL"]},
  "B08": {"actions":["AuthorizeDriveScope","ConfigureProviderConnection","DispatchCampaign","DispatchProviderIntent","IngestDeviceReading","ReconcileAmbiguousUpload","ReconcileProviderAttempt","RegisterAdapterVersion","RequestAIAnalysis","SubmitFilingIntent","VerifyCallback","VerifyExchangeAdapter"],"depends_on":["B05","B06","B07"],"exit_gate":"Timeout/duplicate/reordered callback, signature and scope checks, settlement discrepancy, offline replay, deterministic fallback when AI disabled; same canonical posting.; no live credentials necessary; existing artifact supports configured adapter activation and clean disable.","held_contracts":[],"tables":["int.adapter_certification","int.adapter_version","int.ai_invocation","int.campaign_dispatch","int.canonical_event","int.delivery_attempt","int.device_binding","int.drive_scope_grant","int.external_message","int.filing_intent","int.inbox","int.outbox","int.provider_connection","int.secret_handle","int.upload_reconciliation","int.webhook_receipt"],"workflows":["WF-DEVICE"]},
  "B09": {"actions":["ApproveEligiblePurge","ApproveRestore","CreateBackupManifest","ExportDocumentRevision","PlaceLegalHold","PreviewPurge","ProposeBridge","ProposeRetentionPolicy","RecordParityEvidence","RegisterBaselineEvidence","ReleaseLegalHold","RequestExport","VerifyRestore"],"depends_on":["B08"],"exit_gate":"Restore proof includes counts, hashes, scoped access, ledger totals and audit links; protected neutral data isolation, no protected data copying.","held_contracts":["PersistPurgePreview@0.24r-held-direct"],"tables":["img.bridge_parity_binding","img.bridge_proposal","img.parity_case","img.protected_baseline_manifest","img.protected_configuration_receipt","img.protected_configuration_source_member","img.protected_scope_binding","rec.backup_component","rec.backup_manifest","rec.document_export","rec.export_job","rec.key_handle","rec.legal_hold","rec.legal_hold_event","rec.purge_preview","rec.purge_receipt","rec.replay_cursor","rec.restore_plan","rec.restore_receipt","rec.retention_policy"],"workflows":["WF-BACKUP","WF-REPORT"]},
  "B10": {"actions":[],"depends_on":["B09"],"exit_gate":"Every required method and relevant exception verified; no stock requirement for nonstock; pack compatibility, historical configuration preservation; all 32 source workflows tested.; certify all agreed profiles/packs plus SaaS free/paid/manual lifecycle, independent tenant isolation and no-redeploy activation rehearsal; IMG authentic content separately gated.","held_contracts":[],"tables":[],"workflows":[]},
  "B11": {"actions":[],"depends_on":["B10"],"exit_gate":"Zero unauthorized data access or incorrect effects; measured SLOs with workload metadata, quota fail-safe; free deployment claim limited to proven workload.; qualify owner-first free workload and separately record capacity for optional external tenants; prevent resource exhaustion without deleting history or auto-purchase.","held_contracts":[],"tables":[],"workflows":[]},
  "B12": {"actions":[],"depends_on":["B11"],"exit_gate":"No blocking defect or fake proof; explicit hold on live provider/paid/IMG/PaperOps as applicable; rollback drill and verified release metadata.; verify same artifact can enable known optional capability via configuration/approval alone. Own empire first live; external launch disabled until separate activation. No separate build required for agreed paths.","held_contracts":[],"tables":[],"workflows":[]}
 },
 "sources": {"01_HELD_CONTRACT_PACKAGE_ROUTING.csv":"e813f4f71904717eb66d55f44e6cbfdfe69a8e8025973b79705e475a2adc2002","01_TABLE_DESIGN_CANDIDATE.json":"cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df","02_COMMAND_DESIGN_CANDIDATE.json":"e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897","03_ALL_32_WORKFLOW_PACKAGE_CONTRACTS.json":"82ddaf9595dade8d034862ddafc70bed77825d2a1b22aec1f83f428ecc0f6137","04_CURRENT_BUILD_DAG_AND_AUTHORIZATION.json":"7577c99d6c50ec285b15413511838bd8d322f1a2f17fe65df0ce6ced9ea77042","06_FEATURE_LEVEL_TEST_AND_DOD_ASSIGNMENTS.json":"3b2ed933eaba2538ca01ea05d1fbbd48b653e13fc4f48ba2981d71c1ee928290","12_DEFINITION_OF_DONE_REGISTER.csv":"5341894ae74a9d9f605799a9d69a08475786c286c2ea012fbfa25a554ed8e10f","LANE_C_NORMALIZED_ROWS":"a94ea39747532cdd9acf1118b370724bd3221750dfde92912551bb86989a463f"},
 "workflows": {
  "WF-ADVANCE": ["B04",["B04"]],
  "WF-ASSET": ["B06",["B03","B04","B05","B06","B07"]],
  "WF-BACKUP": ["B09",["B09"]],
  "WF-CLOSE": ["B04",["B02","B04","B07"]],
  "WF-COMMISSION": ["B06",["B04","B06","B07"]],
  "WF-CONTINUITY": ["B06",["B02","B06"]],
  "WF-CONVERT": ["B04",["B03","B04","B07"]],
  "WF-COUNT": ["B04",["B02","B04","B07"]],
  "WF-DELEGATE": ["B02",["B02"]],
  "WF-DEVICE": ["B08",["B08"]],
  "WF-DISPOSITION": ["B04",["B04"]],
  "WF-FUND": ["B04",["B04"]],
  "WF-GROUP": ["B02",["B02","B04","B07"]],
  "WF-IMPORT": ["B03",["B03"]],
  "WF-INVESTOR": ["B07",["B07"]],
  "WF-LEGAL-CALC": ["B07",["B07"]],
  "WF-OFFLINE": ["B03",["B03"]],
  "WF-OPS-GUIDE": ["B07",["B02","B07"]],
  "WF-ORDER-RECOVERY": ["B05",["B05"]],
  "WF-PAPER": ["B03",["B03"]],
  "WF-PORT-CLEAR": ["B04",["B04"]],
  "WF-PRICE": ["B05",["B05"]],
  "WF-PRODUCE": ["B05",["B04","B05"]],
  "WF-PROFILE-COMPOSITION": ["B02",["B02"]],
  "WF-QUALITY": ["B04",["B02","B04"]],
  "WF-REPORT": ["B07",["B07","B09"]],
  "WF-RETAIL-REPAIR": ["B06",["B04","B05","B06"]],
  "WF-SETUP": ["B02",["B02","B03"]],
  "WF-SITE-PAUSE": ["B02",["B02","B07"]],
  "WF-TRANSFER": ["B04",["B04"]],
  "WF-TRIAL": ["B05",["B04","B05","B07"]],
  "WF-VERIFY": ["B02",["B02"]]
 }
}
'''
MASTER_EXTRACT_SHA256 = '03dcc2c461044dea7ce506425d9dee4993f2c1e393bf01a4058bd0f54876298d'

if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
