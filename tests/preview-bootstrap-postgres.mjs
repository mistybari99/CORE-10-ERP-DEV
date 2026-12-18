// H-13.5 preview Owner bootstrap (deploy/supabase/preview/bootstrap-owner.sql, a template rendered by render_preview.py with the Owner's
// subject digest) and its read-only readback (readback-preview.sql, run through deploy/supabase/readonly-query.mjs) on real PostgreSQL.
// LOCAL disposable databases only; SYNTHETIC data only (the "Owner" and the seven other sign-ins are random local UUIDs with synthetic or
// reserved-domain addresses in a local stand-in auth.users shaped like the provider's).
// The unit is sent the way the db-apply path sends it (deploy/supabase/apply-simple.mjs: one simple-query message, one implicit transaction),
// connected as a NON-superuser login shaped like the hosted migration owner (NOSUPERUSER CREATEROLE BYPASSRLS, owning the CORE 10 schemas,
// tables, sequences and plain functions, holding ADMIN on c10_definer without INHERIT/SET as the role's creator does on the hosted project;
// the c10_definer-owned SECURITY DEFINER functions keep their owner).
// Proves: the unrendered template, an unarmed database, a wrong digest, an anonymous sign-in, a non-ACTIVE principal and an owner already
// holding c10_definer INHERIT/SET all refuse and write nothing; with 8 sign-ins present the right digest writes exactly the expected rows
// (existing-principal path in database A, new-principal path in database B) including the seven standard units, and the temporary
// c10_definer grant is gone afterwards; a second run writes nothing; a workspace that no longer verifies is refused; the readback, through
// the read-only tool, writes nothing and prints no id, email or domain; without a pinned subject key (compatibility stage) the bound-subject
// reads and writers stay HELD (E0); then, end to end as the signed-in Owner (a SYNTHETIC ES256 key pinned in iam.subject_trust_key, as
// ui/tests/lib-ui.mjs does), the real console route over the restricted writer role lists the workspace and runs the built commands of setup,
// people and access, items (on the bootstrap's own units), units, parties and settings. After the bootstrap the only fixture write is the
// other member's principal (a principal has no writer).
// Case group A (the arming unit deploy/supabase/preview/arm-demo.sql, rendered by render_preview.py with a synthetic commit): on a throwaway
// cluster with the HOSTED shape, started here on the image tests/postgres.py pins (as tests/h21-demo-marker-postgres.mjs does: a 039-shaped
// c10_synthetic_provisioner of the caller's cluster, a cluster-wide role, would make 107 refuse to arm). Its bootstrap superuser only sets the
// shape up and reads; the migration owner (NOSUPERUSER CREATEROLE BYPASSRLS, owner of the `postgres` database) creates the c10 roles itself,
// applies 001..104 under the temporary c10_definer grant, then (A0, A1) the arming unit refuses on that ledger without 107; then (with 107
// in this tree) the db-apply batch 105-108 rendered by deploy/supabase/render_increment.py (its digest compared with the workflow pin), the
// arm (marker live, 072 gate DEMO for c10_app_writer, read-back booleans), the bootstrap on the armed database, the readback through the
// read-only tool, and a second arm appending epoch 2. 107 and 108 are in this tree, so A2..A5 always run (no NOT_RUN case; review MUST 1):
// without them each fails.
// Usage: node tests/preview-bootstrap-postgres.mjs local <unix-socket-dir> <database> [image]   (the database: freshly migrated 001..N, unarmed)
import {createHash, generateKeyPairSync, randomUUID as uuid} from 'node:crypto';
import {spawnSync, execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import postgres from 'postgres';
import {SignJWT, importJWK} from 'jose';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {createRestrictedLifecycle, createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';

const [mode, socketDir, database, imageArg] = process.argv.slice(2);
if (mode !== 'local' || !socketDir || !database) { console.error('usage: node tests/preview-bootstrap-postgres.mjs local <unix-socket-dir> <database> [image]'); process.exit(2); }
const root = new URL('..', import.meta.url), path = f => fileURLToPath(new URL(f, root));
const TEMPLATE = readFileSync(path('deploy/supabase/preview/bootstrap-owner.sql'), 'utf8');
const sha = t => createHash('sha256').update(t, 'utf8').digest('hex');
const TMP = mkdtempSync(join(tmpdir(), 'c10-preview-'));
// The units exactly as the db-apply path would receive them: rendered by render_preview.py (the digest validated there).
const render = (...args) => { const out = join(TMP, `unit-${uuid().slice(0, 8)}.sql`);
    execFileSync('python3', [path('deploy/supabase/preview/render_preview.py'), ...args, out], {stdio: ['ignore', 'pipe', 'pipe']}); return out; };
// The Owner pick (S2, G-15.1 round 2): sha256 of a fixed prefix and the provider user id, so the printed digest is not sha256(id) itself.
const pick = subject => sha('CORE10/preview-owner/v1/' + subject);
const bootstrapFor = subject => readFileSync(render('bootstrap', pick(subject)), 'utf8');
// The readback is rendered with the dispatched commit (#107 NIT 1: demo_commit_matches compares the newest binding with it); synthetic.
const readbackFor = commit => render('readback', commit);
const READBACK_FILE = readbackFor('c0ffee01'.repeat(5));
const run = uuid().slice(0, 8), OWNER = `c10_pv_owner_${run}`, W = `c10_pv_w_${run}`, DB_B = `${database}_pvb`;
const fmt = e => e?.code ? `${e.code}:${e.message}` : String(e?.message ?? e);
const code = async p => { try { await p; return 'OK'; } catch (e) { return fmt(e); } };
const conn = (db, user = 'postgres', notices) => postgres({host: socketDir, user, database: db, max: 2, onnotice: n => notices?.push(n.message)});
const UNITS = ['pc','kg','g','L','mL','box','dozen'];
const ACTIONS = ['GrantAuthority','RevokeAuthority','AddMember','RegisterRoleKey','AssignRoleKey','ProvisionLegalEntity','ProvisionBusiness','CreateSite',
    'ConfigureLocation','RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','DefineAttribute','ResolveEffectiveConfiguration','ComposeProfile','PreviewActivation'];

// Database B (the "no principal yet" path) is a copy of the fresh database, taken before anything connects to it.
{ const pg = conn('postgres'); await pg.unsafe(`DROP DATABASE IF EXISTS ${DB_B}`); await pg.unsafe(`CREATE DATABASE ${DB_B} TEMPLATE ${database}`); await pg.end(); }

const OUT = {};
const test = async (id, f) => { const obs = {}, fails = []; const ok = (c, l) => { if (!c) fails.push(l); };
    try { await f(obs, ok); } catch (e) { fails.push('exception: ' + fmt(e)); }
    OUT[id] = {status: fails.length ? 'FAIL' : 'PASS', observed: obs, ...(fails.length ? {failed: fails} : {})}; };

// Every table's row count (superuser read), to prove "nothing written" and exactly what was written.
const census = async a => Object.fromEntries((await a`SELECT n.nspname||'.'||c.relname AS t,
      (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint AS n
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`)
    .map(r => [r.t, Number(r.n)]));
const delta = (x, y) => { const d = {}; for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) { const v = (y[k] ?? 0) - (x[k] ?? 0); if (v) d[k] = v; } return d; };
const same = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort());

// The local stand-in for the hosted auth.users (platform-owned there; the migration owner reads it) and the hosted-shaped migration owner.
async function shape(a) {
    await a.unsafe(`CREATE SCHEMA IF NOT EXISTS auth; CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text, is_anonymous boolean NOT NULL DEFAULT false,
        created_at timestamptz, last_sign_in_at timestamptz, deleted_at timestamptz, banned_until timestamptz)`);
    await a.unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='${OWNER}') THEN
        CREATE ROLE ${OWNER} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS NOCREATEDB NOREPLICATION; END IF; END $$`);
    await a.unsafe(`GRANT USAGE ON SCHEMA auth TO ${OWNER}; GRANT SELECT ON auth.users TO ${OWNER}`);
    // the hosted owner created c10_definer, so it holds ADMIN on it without INHERIT/SET (PostgreSQL 16+ creator grant)
    await a.unsafe(`GRANT c10_definer TO ${OWNER} WITH ADMIN TRUE, INHERIT FALSE, SET FALSE`);
    await a.unsafe(`DO $$ DECLARE r record; su oid := (SELECT oid FROM pg_roles WHERE rolname='postgres'); BEGIN
        FOR r IN SELECT n.nspname FROM pg_namespace n WHERE n.nspowner=su AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast','public','auth')
                   AND n.nspname NOT LIKE 'pg\\_%' LOOP
            EXECUTE format('ALTER SCHEMA %I OWNER TO ${OWNER}', r.nspname); END LOOP;
        FOR r IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                  WHERE c.relowner=su AND c.relkind IN ('r','p','S','v','m','f') AND n.nspowner=(SELECT oid FROM pg_roles WHERE rolname='${OWNER}')
                    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype IN ('e','a','i')) LOOP
            EXECUTE format('ALTER TABLE %I.%I OWNER TO ${OWNER}', r.nspname, r.relname); END LOOP;
        FOR r IN SELECT p.oid::regprocedure AS f, p.prokind FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                  WHERE p.proowner=su AND n.nspname NOT IN ('pg_catalog','information_schema') AND NOT p.prosecdef
                    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') LOOP
            EXECUTE format('ALTER %s %s OWNER TO ${OWNER}', CASE r.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE' ELSE 'FUNCTION' END, r.f); END LOOP;
        FOR r IN SELECT t.oid::regtype AS t FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
                  WHERE t.typowner=su AND n.nspname NOT IN ('pg_catalog','information_schema') AND t.typtype IN ('d','e','r')
                    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_type'::regclass AND d.objid=t.oid AND d.deptype='e') LOOP
            EXECUTE format('ALTER TYPE %s OWNER TO ${OWNER}', r.t); END LOOP;
    END $$`);
    const [me] = await a`SELECT rolsuper, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname=${OWNER}`;
    const [left] = await a`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND c.relkind IN ('r','p') AND n.nspname IN ('foundation','iam','sas','pro','org','mdm','ops','aud','pol')`;
    return {owner_superuser: me.rolsuper, owner_createrole: me.rolcreaterole, owner_bypassrls: me.rolbypassrls, core_tables_left_with_superuser: left.n};
}
// One simple-query message, as apply-simple.mjs sends it; returns the read-back row and the notices.
async function apply(db, text, host = socketDir, user = OWNER) {
    const notices = [], s = postgres({host, user, database: db, max: 2, onnotice: n => notices.push(n.message)});
    try { const r = await s.unsafe(text).simple(); const rows = Array.isArray(r[0]) ? r.filter(x => x.length).at(-1) : r; return {row: rows?.[0] ?? null, notices}; }
    finally { await s.end(); }
}
// The readback through the read-only tool (local mode), as the hosted-shaped owner; returns {status, summary, users, stdout, stderr}.
function readonly(db, file = READBACK_FILE, host = socketDir, user = OWNER) {
    const r = spawnSync('node', [path('deploy/supabase/readonly-query.mjs'), host, db, file], {encoding: 'utf8',
        env: {PATH: process.env.PATH, PGPORT: '5432', PGUSER: user}});
    // result = the statement's index in the unit: 0 BEGIN READ ONLY, 1 the summary, 2 the listed sign-ins, 3 ROLLBACK
    const lines = r.stdout.split('\n').filter(Boolean).map(l => JSON.parse(l));
    return {status: r.status, summary: lines.find(l => l.result === 1)?.row, users: lines.filter(l => l.result === 2).map(l => l.row),
        other: lines.filter(l => l.result !== 1 && l.result !== 2).length, stdout: r.stdout, stderr: r.stderr};
}
const definerRows = async a => a`SELECT admin_option, inherit_option, set_option FROM pg_auth_members WHERE roleid='c10_definer'::regrole AND member=${OWNER}::regrole`;
const onlyCountsAndBooleans = row => !!row && Object.values(row).every(v => typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)));
const SUMMARY_DAY_KEYS = ['demo_valid_until_day_utc'];   // the readback summary's one UTC-day field (null without 107 or a binding)
const summaryOk = row => !!row && Object.entries(row).every(([k, v]) => (v === null && k.startsWith('demo_')) || (SUMMARY_DAY_KEYS.includes(k) ? /^\d{4}-\d{2}-\d{2}$/.test(v)
    : typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))));
const EXPECTED_WRITE = {'iam.scope_registry': 1, 'sas.tenant': 1, 'iam.membership': 1, 'iam.authority_grant': ACTIONS.length, 'sas.plan_version': 1, 'pro.profile_version': 1,
    'mdm.unit': UNITS.length};
const USER_KEYS = ['owner_subject_sha256','has_active_principal','current_memberships','last_sign_in_day_utc'];
// Fifteen sign-ins: the eight of Protected DEV (docs/B02_PROTECTED_DEV_RELEASE.md:483: the Owner, approvers and test sign-ins on reserved
// domains, one anonymous sign-in, one more sign-in on another domain) and seven that exercise eligibility (S1, round 3 NIT-1): one deleted,
// one banned until tomorrow, one whose ban has ended (eligible), one without an email, one whose email has no '@' (no domain: 'none') and
// two on a reserved domain written with one and with two trailing dots. All synthetic. Eligible (listed): the Owner, staff, back.
const signIns = owner => { const day = n => new Date(Date.now() - n * 86400000);
    const ids = {anon: uuid(), reserved: uuid(), deleted: uuid(), banned: uuid(), noEmail: uuid(), noAt: uuid(), trailingDot: uuid(), trailingDots: uuid()};
    return {...ids, rows: [[owner, 'owner@shop.synthetic', false, day(30), day(1)], [ids.reserved, 'approver1@core10-demo.test', false, day(20), day(2)],
        [uuid(), 'approver2@core10-demo.test', false, day(19), null], [uuid(), 'reviewer@core10-demo.test', false, day(18), day(3)],
        [uuid(), 'someone@example.com', false, day(17), null], [uuid(), 'x@mail.example', false, day(16), null], [ids.anon, null, true, day(15), day(15)],
        [uuid(), 'staff@staff.synthetic', false, day(14), day(4)],
        [ids.deleted, 'gone@shop.synthetic', false, day(13), day(5), day(1), null], [ids.banned, 'blocked@shop.synthetic', false, day(12), day(6), null, day(-1)],
        [uuid(), 'back@shop.synthetic', false, day(11), day(7), null, day(2)], [ids.noEmail, null, false, day(10), day(8)],
        [ids.noAt, 'owner-without-at.shop.synthetic', false, day(9), day(9)], [ids.trailingDot, 'trailing@Example.COM.', false, day(9), day(10)],
        [ids.trailingDots, 'dots@core10-demo.TEST..', false, day(9), null]]}; };
const addSignIns = async (a, set) => { for (const [id, email, anonymous, created, last, deleted = null, banned = null] of set.rows)
    await a`INSERT INTO auth.users (id,email,is_anonymous,created_at,last_sign_in_at,deleted_at,banned_until) VALUES (${id},${email},${anonymous},${created},${last},${deleted},${banned})`; };
const LISTED = 3, USERS = 15;
const A = conn(database), B = conn(DB_B);
const OWNER_SUB = uuid(), OWNER_SUB_B = uuid();
OUT.setup = {a: await shape(A), b: await shape(B)};

// ---- refusals (database A: the Owner's principal already exists, as on Protected DEV) ----
const SET_A = signIns(OWNER_SUB); await addSignIns(A, SET_A);
const listedA = [OWNER_SUB, SET_A.rows[7][0], SET_A.rows[10][0]];   // the Owner, staff, back
const UNIT = bootstrapFor(OWNER_SUB);
const PRINCIPAL = uuid();
await A`INSERT INTO iam.principal VALUES (${PRINCIPAL},1,now(),now(),${OWNER_SUB},'SUSPENDED')`;
const refused = (id, text, key, before = async () => {}, after = async () => {}) => test(id, async (o, ok) => {
    await before(); const c0 = await census(A); o.result = await code(apply(database, text)); o.delta = delta(c0, await census(A));
    o.definer = (await definerRows(A)).map(r => `admin:${r.admin_option} inherit:${r.inherit_option} set:${r.set_option}`);
    ok(o.result.startsWith('55000:HELD: ' + key), 'refused ' + key); ok(same(o.delta, {}), 'nothing written');
    ok(o.definer.length === 1 && o.definer[0] === 'admin:true inherit:false set:false', 'no c10_definer INHERIT/SET left'); await after(); });
await refused('P0_unrendered_template_refused', TEMPLATE, 'PREVIEW_PIN_NOT_RENDERED');
await refused('P1_unarmed_refused', UNIT, 'PREVIEW_NOT_ARMED');
OUT.arming = {marker_live: !!(await provisionIsolation(A, database)) && !!(await provisionIsolation(B, DB_B))};
await refused('P2_wrong_digest_refused', bootstrapFor(uuid()), 'PREVIEW_OWNER_NOT_FOUND');
await refused('P3_anonymous_sign_in_refused', bootstrapFor(SET_A.anon), 'PREVIEW_OWNER_ANONYMOUS');
// S1: a sign-in that is not eligible for the Owner pick is refused even when its digest is given (round 2, G-15.1)
await refused('P3b_reserved_domain_refused', bootstrapFor(SET_A.reserved), 'PREVIEW_OWNER_NOT_ELIGIBLE');
await refused('P3c_deleted_sign_in_refused', bootstrapFor(SET_A.deleted), 'PREVIEW_OWNER_NOT_ELIGIBLE');
await refused('P3d_banned_sign_in_refused', bootstrapFor(SET_A.banned), 'PREVIEW_OWNER_NOT_ELIGIBLE');
await refused('P3e_no_email_sign_in_refused', bootstrapFor(SET_A.noEmail), 'PREVIEW_OWNER_NOT_ELIGIBLE');
// round 3 NIT-1: an email without '@' has no domain ('none', not 'other'); trailing dots do not hide a reserved domain
await refused('P3g_email_without_at_refused', bootstrapFor(SET_A.noAt), 'PREVIEW_OWNER_NOT_ELIGIBLE');
await refused('P3h_reserved_domain_trailing_dot_refused', bootstrapFor(SET_A.trailingDot), 'PREVIEW_OWNER_NOT_ELIGIBLE');
await refused('P3i_reserved_domain_trailing_dots_refused', bootstrapFor(SET_A.trailingDots), 'PREVIEW_OWNER_NOT_ELIGIBLE');
// round 3 SHOULD-2: the shared block reads provider columns through to_jsonb, where a missing column reads as null; so the bootstrap refuses
// unless auth.users has every column it reads (each renamed away in turn in this throwaway database, then restored), even for the Owner's pick
for (const col of ['email', 'deleted_at', 'banned_until', 'is_anonymous'])
    await refused('P3f_provider_column_missing_' + col, UNIT, 'PREVIEW_PROVIDER_COLUMNS_MISSING',
        async () => { await A.unsafe(`ALTER TABLE auth.users RENAME COLUMN ${col} TO ${col}_gone`); },
        async () => { await A.unsafe(`ALTER TABLE auth.users RENAME COLUMN ${col}_gone TO ${col}`); });
// S2: the selection uses the prefixed pick only; the bare sha256 of the id does not select anybody
await refused('P2b_unprefixed_digest_refused', readFileSync(render('bootstrap', sha(OWNER_SUB)), 'utf8'), 'PREVIEW_OWNER_NOT_FOUND');
await refused('P4_owner_principal_not_active_refused', UNIT, 'PREVIEW_OWNER_PRINCIPAL_NOT_ACTIVE', async () => {},
    async () => { await A`UPDATE iam.principal SET state='ACTIVE' WHERE id=${PRINCIPAL}`; });
await test('P4b_definer_already_held_refused', async (o, ok) => {
    await A.unsafe(`GRANT c10_definer TO ${OWNER} WITH INHERIT TRUE`);
    const c0 = await census(A); o.result = await code(apply(database, UNIT)); o.delta = delta(c0, await census(A));
    ok(o.result.startsWith('55000:HELD: PREVIEW_DEFINER_ALREADY_HELD'), 'refused: already held'); ok(same(o.delta, {}), 'nothing written');
    await A.unsafe(`REVOKE INHERIT OPTION FOR c10_definer FROM ${OWNER}`);
    o.definer_after_restore = (await definerRows(A)).map(r => `admin:${r.admin_option} inherit:${r.inherit_option} set:${r.set_option}`);
});
// ---- readback before, through the read-only tool (writes nothing; prints no id, email or domain) ----
// Nothing personal in the printed readback: no id, email or domain, no bare sha256(id) of anybody, and no pick of a sign-in that is not listed.
const leaks = (text, set, listed = []) => set.rows.flatMap(([id, email]) => [id, sha(id), ...(listed.includes(id) ? [] : [pick(id)]), ...(email ? [email, ...email.split('@').slice(1)] : [])])
    .filter(x => text.includes(x));
let rbBefore;
await test('R1_readback_before_read_only', async (o, ok) => {
    const c0 = await census(A); const r = readonly(database); o.delta = delta(c0, await census(A)); rbBefore = o.summary = r.summary;
    o.status = r.status; o.users = r.users.length; o.leaks = leaks(r.stdout + r.stderr, SET_A, listedA);
    ok(r.status === 0 && r.stderr.includes('DONE (read only, rolled back)') && r.other === 0, 'tool ran read-only'); ok(same(o.delta, {}), 'nothing written');
    ok(summaryOk(r.summary), 'summary: counts, booleans and one UTC day only');
    ok(Number(r.summary.auth_users) === USERS && Number(r.summary.active_principals_of_auth_users) === 1 && r.summary.armed === true
        && r.summary.subject_key_pinned === false && Number(r.summary.plan_versions) === 0 && Number(r.summary.ready_profiles) === 0, 'expected summary before');
    ok(Number(r.summary.users_listed) === LISTED && Number(r.summary.users_anonymous) === 1 && Number(r.summary.users_reserved_domain) === 7
        && Number(r.summary.users_no_email) === 2 && Number(r.summary.users_deleted) === 1 && Number(r.summary.users_banned) === 1, 'counts only for the sign-ins not listed');
    ok(typeof r.summary.pg_control_system_execute_privilege === 'boolean' && !('pg_control_system_callable' in r.summary), 'the privilege field, named as what it reports');
    ok(r.users.length === LISTED && r.users.every(u => JSON.stringify(Object.keys(u)) === JSON.stringify(USER_KEYS)), 'rows only for the eligible sign-ins, only the allowed columns');
    ok(o.leaks.length === 0, 'no id, email, domain, bare sha256(id) or unlisted pick printed');
    const me = r.users.find(u => u.owner_subject_sha256 === pick(OWNER_SUB));
    ok(!!me && me.has_active_principal === true && Number(me.current_memberships) === 0 && /^\d{4}-\d{2}-\d{2}$/.test(me.last_sign_in_day_utc), 'the Owner row, by the prefixed pick');
    ok(JSON.stringify(r.users.map(u => u.owner_subject_sha256).sort()) === JSON.stringify(listedA.map(pick).sort()), 'exactly the eligible sign-ins, by pick');
    // NIT 2: a server error prints its SQLSTATE (and statement) only, never the server's message
    const errFile = join(TMP, 'err.sql'); writeFileSync(errFile, 'BEGIN READ ONLY;\nSELECT 1;\nSELECT 1/0 AS boom;\nROLLBACK;\n');
    const err = readonly(database, errFile); o.server_error = err.stderr.trim();
    ok(err.status === 1 && /^readonly-query: REFUSED BY THE SERVER - SQLSTATE 22012\b/.test(o.server_error) && !/division|zero/i.test(err.stderr + err.stdout), 'server error: SQLSTATE only');
    writeFileSync(errFile, "BEGIN READ ONLY;\nSELECT 1;\nSELECT secret_column_name FROM (SELECT 1 AS a) q;\nROLLBACK;\n");
    const err2 = readonly(database, errFile); o.server_error_with_position = err2.stderr.trim();
    ok(err2.status === 1 && o.server_error_with_position.startsWith('readonly-query: REFUSED BY THE SERVER - SQLSTATE 42703, statement 2;')
        && !(err2.stderr + err2.stdout).includes('secret_column_name'), 'server error with a position: SQLSTATE and statement only');
    const notRo = readonly(database, render('bootstrap', pick(OWNER_SUB)));
    o.bootstrap_through_readonly_tool = notRo.stderr.trim();
    ok(notRo.status === 1 && notRo.stderr.includes('readonly-query: REFUSED') && notRo.stdout === '', 'the tool refuses the bootstrap unit before connecting');
});
// ---- the bootstrap, existing ACTIVE principal (database A), 8 sign-ins present ----
await test('P5_right_digest_bootstrap_as_hosted_shaped_owner', async (o, ok) => {
    const c0 = await census(A); const r = await apply(database, UNIT); o.readback = r.row; o.notices = r.notices; o.delta = delta(c0, await census(A));
    ok(same(o.delta, EXPECTED_WRITE), 'exactly the expected rows (principal reused, seven units, no business rows)');
    ok(onlyCountsAndBooleans(r.row), 'read-back is counts and booleans only');
    ok(Number(r.row.preview_tenants) === 1 && r.row.tenant_active && r.row.root_scope_current && Number(r.row.owner_memberships) === 1
        && Number(r.row.owner_root_grants) === ACTIONS.length && r.row.profile_ready && Number(r.row.units) === UNITS.length && r.row.definer_held === false
        && r.row.armed, 'read-back values');
    const [t] = await A`SELECT t.state, t.bootstrap_principal_id=${PRINCIPAL} AS owner_boot, (SELECT count(*)::int FROM iam.current_root_membership(${OWNER_SUB},t.id,s.id)) AS m,
        (SELECT array_agg(x ORDER BY x) FROM unnest(${ACTIONS}::text[]) x WHERE iam.root_grant_fact(${OWNER_SUB},t.id,s.id,x)='ROOT_ALLOW_FACT') AS facts,
        (SELECT array_agg(u.unit_code||':'||u.dimension||':'||u.precision||':'||(u.synthetic_marker_id=foundation.live_synthetic_marker()) ORDER BY u.unit_code) FROM mdm.unit u WHERE u.tenant_id=t.id) AS units
        FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key='demo-preview-owner'`;
    o.tenant_state = t.state; o.root_allow_facts = t.facts?.length; o.units = t.units;
    ok(t.state === 'ACTIVE' && t.owner_boot && t.m === 1 && t.facts?.length === ACTIONS.length, 'tenant, membership and every grant resolve for the Owner');
    ok(t.units?.length === UNITS.length && t.units.every(u => u.endsWith(':true')), 'seven units, each marked with the live synthetic marker');
    o.definer = (await definerRows(A)).map(x => `admin:${x.admin_option} inherit:${x.inherit_option} set:${x.set_option}`);
    ok(o.definer.length === 1 && o.definer[0] === 'admin:true inherit:false set:false', 'the temporary c10_definer grant is revoked (ADMIN only, as before)');
    const [others] = await A`SELECT count(*)::int n FROM iam.principal p JOIN auth.users u ON u.id::text=p.auth_subject WHERE u.id<>${OWNER_SUB}`;
    ok(others.n === 0, 'no other sign-in got a principal');
});
await test('P6_second_run_writes_nothing', async (o, ok) => {
    const c0 = await census(A); const r = await apply(database, UNIT); o.notices = r.notices; o.delta = delta(c0, await census(A));
    ok(same(o.delta, {}), 'nothing duplicated or written'); ok(r.notices.some(n => n.includes('already bootstrapped')), 'NOTICE already bootstrapped');
    ok(Number(r.row.preview_tenants) === 1 && Number(r.row.owner_memberships) === 1 && Number(r.row.units) === UNITS.length && r.row.definer_held === false, 'still one workspace');
});
await test('R2_readback_after', async (o, ok) => {
    const r = readonly(database); o.summary = r.summary; o.leaks = leaks(r.stdout + r.stderr, SET_A, listedA);
    const me = r.users.find(u => u.owner_subject_sha256 === pick(OWNER_SUB)); o.owner_row = me;
    ok(r.status === 0 && Number(r.summary.plan_versions) === 1 && Number(r.summary.ready_profiles) === 1 && r.summary.ledger_max === rbBefore.ledger_max, 'after summary');
    ok(me?.has_active_principal === true && Number(me?.current_memberships) === 1, 'the Owner now holds one current membership');
    ok(r.users.filter(u => u !== me).every(u => u.has_active_principal === false && Number(u.current_memberships) === 0), 'nobody else');
    ok(o.leaks.length === 0, 'no id, email, domain, bare sha256(id) or unlisted pick printed');
});
// ---- database B: 8 sign-ins, no principal yet (the unit inserts it); then drift is refused ----
await test('P7_new_principal_path_and_drift', async (o, ok) => {
    const SET_B = signIns(OWNER_SUB_B); await addSignIns(B, SET_B); const UNIT_B = bootstrapFor(OWNER_SUB_B);
    const c0 = await census(B); const r = await apply(DB_B, UNIT_B); o.delta = delta(c0, await census(B));
    ok(same(o.delta, {...EXPECTED_WRITE, 'iam.principal': 1}), 'exactly the expected rows plus the Owner principal');
    const [p] = await B`SELECT count(*)::int n FROM iam.principal WHERE auth_subject=${OWNER_SUB_B} AND state='ACTIVE'`;
    ok(p.n === 1, 'one ACTIVE principal for the subject');
    ok(Number(r.row.owner_memberships) === 1, 'membership');
    const again = await census(B); await apply(DB_B, UNIT_B); ok(same(delta(again, await census(B)), {}), 'second run writes nothing');
    await B`UPDATE iam.authority_grant SET revoked_at=now() WHERE action_key='RegisterParty'`;
    const d0 = await census(B); o.drift = await code(apply(DB_B, UNIT_B)); o.drift_delta = delta(d0, await census(B));
    ok(o.drift.startsWith('55000:HELD: PREVIEW_BOOTSTRAP_DRIFT'), 'a workspace that no longer verifies is refused'); ok(same(o.drift_delta, {}), 'nothing written');
});
await B.end();
{ const pg = conn('postgres'); await pg.unsafe(`DROP DATABASE IF EXISTS ${DB_B}`); await pg.end(); }

// ---- end to end as the signed-in Owner (database A) ----
const ISS = 'https://synthetic-idp.invalid/auth/v1', AUD = 'authenticated', KID = 'pv-' + run;
const {privateKey, publicKey} = generateKeyPairSync('ec', {namedCurve: 'P-256'}); const j = publicKey.export({format: 'jwk'});
const signKey = await importJWK({...privateKey.export({format: 'jwk'}), alg: 'ES256'}, 'ES256');
const bearer = async sub => 'Bearer ' + await new SignJWT({session_id: uuid()}).setProtectedHeader({alg: 'ES256', kid: KID}).setIssuer(ISS).setAudience(AUD)
    .setSubject(sub).setIssuedAt().setExpirationTime('30m').sign(signKey);
const verify = async authorization => { try { return JSON.parse(Buffer.from(authorization.replace(/^Bearer /, '').split('.')[1], 'base64url').toString()).sub ?? null; } catch { return null; } };
await A.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w = conn(database, W);
const route = createWorkspaceConsoleRoute(createWorkspaceConsole(w, verify, {visibility: 'BUILT'}));   // as src/runtime.ts composes it for the preview
const lifecycle = createRestrictedLifecycle(w, verify, undefined, {bindSubject: 'when_required'});   // as src/runtime.ts:67-72
let T, R, nk = 0;
const post = async (op, input, sub = OWNER_SUB) => route({method: 'POST', path: '/api/v1/workspace/' + op, authorization: await bearer(sub),
    body: {tenant_id: T, scope_id: R, input, ...(READ.has(op) ? {} : {idempotency_key: `pv-${op}-${run}-${++nk}`})}});
const READ = new Set(['status','my_authority','staff','hierarchy','parties','items','units','configuration','profile','roles']);
const iso = t => new Date(t).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));
const E = {};
// Compatibility stage first (no subject key pinned: Protected DEV today, unless KEY-PIN happened): what the Owner can and cannot do there.
await test('E0_without_key_pin_writers_held', async (o, ok) => {
    const ws = await lifecycle.workspaces(await bearer(OWNER_SUB)); o.workspaces = ws.length;
    T = ws[0]?.tenant_id; R = ws[0]?.scope_id;
    const before = await census(A);
    for (const op of ['staff','parties','hierarchy']) { const r = await post(op, {}); o[op] = `${r.status} ${r.body?.code ?? ''} ${r.body?.reason ?? ''}`.trim(); }
    const p = await post('register_party', {party_name: 'Synthetic Wholesale Ltd', role_key: 'supplier'}); o.register_party = `${p.status} ${p.body?.code ?? ''} ${p.body?.reason ?? ''}`.trim();
    o.delta = delta(before, await census(A));
    ok(ws.length === 1, 'the workspace is listed unbound'); ok(p.status !== 200, 'a bound-subject writer is not admitted without KEY-PIN');
    ok(Object.keys(o.delta).every(k => k === 'iam.subject_binding' || k.startsWith('ops.') || k.startsWith('aud.')) && !o.delta['mdm.party'], 'no party written');
});
await A`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
    VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x, 'base64url')},${Buffer.from(j.y, 'base64url')})`;
await test('E1_owner_signed_in_sees_workspace', async (o, ok) => {
    o.session_registered = await createRestrictedRootQueries(w, {bindSubject: 'when_required'}).registered(OWNER_SUB, await bearer(OWNER_SUB));
    const ws = await lifecycle.workspaces(await bearer(OWNER_SUB));
    o.workspaces = ws.length; o.name = ws[0]?.name; o.scope_kind = ws[0]?.scope_kind;
    ok(o.session_registered === true, 'session registered'); ok(ws.length === 1 && ws[0].name === 'DEMO preview workspace (synthetic)' && ws[0].scope_kind === 'TENANT', 'exactly the demo workspace');
    T = ws[0]?.tenant_id; R = ws[0]?.scope_id;
    const other = await lifecycle.workspaces(await bearer(uuid()));
    ok(other.length === 0, 'another subject sees nothing');
});
await test('E2_catalog_and_reads', async (o, ok) => {
    const c = await route({method: 'POST', path: '/api/v1/workspace/catalog', authorization: await bearer(OWNER_SUB), body: {tenant_id: T, scope_id: R}});
    o.catalog_status = c.status; o.screens = Object.keys(c.body?.screens ?? {}).sort();
    for (const s of ['overview','staff','roles','business','parties','items','units','configuration','profile']) ok(o.screens.includes(s), 'screen listed: ' + s);
    o.reads = {};
    for (const op of ['status','staff','roles','hierarchy','parties','items','units','configuration','profile']) { const r = await post(op, {}); o.reads[op] = r.status; ok(r.status === 200, 'read 200: ' + op); }
    const r = await post('my_authority', {actions: ACTIONS}); o.reads.my_authority = r.status;
    o.my_authority_root_allow = (r.body?.rows ?? []).filter(x => x.fact === 'ROOT_ALLOW_FACT').length;
    o.my_authority_other = (r.body?.rows ?? []).filter(x => x.fact !== 'ROOT_ALLOW_FACT').map(x => `${x.action_key}:${x.fact}`);
    // The finding disclosed before 108 (the 050 setup actions ConfigureLocation, ProvisionBusiness and ProvisionLegalEntity resolved
    // ACTION_NOT_REGISTERED in the 051 resolver, iam.resolve_scope_fact) is closed by 108 (issue #104), which is in this chain: every granted
    // action now resolves to its root ALLOW fact.
    ok(r.status === 200 && o.my_authority_root_allow === ACTIONS.length && o.my_authority_other.length === 0, 'my_authority: every granted action a root ALLOW fact (108)');
    const h = await post('hierarchy', {}); E.profile = h.body?.rows?.find(x => x.kind === 'PROFILE')?.id; ok(!!E.profile, 'the synthetic READY profile is offered on the business screen');
    o.profile_offered = !!E.profile;
});
const cmd = async (o, ok, op, input, pick) => { const r = await post(op, input); o[op] = r.status === 200 ? r.body.status : `${r.status} ${JSON.stringify(r.body)}`;
    ok(r.status === 200 && r.body.status === 'COMMITTED', 'committed: ' + op); return pick ? r.body?.receipt?.[pick] : r.body?.receipt; };
await test('E3_setup_commands', async (o, ok) => {
    await pause(1100);
    E.entity = await cmd(o, ok, 'provision_legal_entity', {legal_name: 'Synthetic Preview Traders Ltd', base_currency: 'BDT', jurisdiction_key: 'BD', effective_from: iso(Date.now() - 500)}, 'entity_id');
    await pause(300);
    E.business = await cmd(o, ok, 'provision_business', {entity_id: E.entity, business_name: 'Synthetic Preview Shop', profile_version_id: E.profile, locale: 'BN', base_currency: 'BDT',
        timezone: 'Asia/Dhaka', effective_from: iso(Date.now() - 100)}, 'business_id');
    await pause(300);
    E.site = await cmd(o, ok, 'create_site', {business_id: E.business, site_name: 'Synthetic Main Branch', site_kind: 'SHOP', site_code: 'MAIN', effective_from: iso(Date.now() - 50)}, 'site_id');
    await pause(300);
    await cmd(o, ok, 'configure_location', {site_id: E.site, location_code: 'SHELF-A', location_kind: 'SHELF', effective_from: iso(Date.now() - 50)});
});
await test('E4_parties_items_units', async (o, ok) => {
    await cmd(o, ok, 'register_party', {party_name: 'Synthetic Wholesale Ltd', role_key: 'supplier'});
    // the bootstrap's own units, as the Owner's units screen lists them
    const u = await post('units', {}); const U = Object.fromEntries((u.body?.rows ?? []).filter(x => x.kind === 'UNIT').map(x => [x.code, x.id]));
    o.units_listed = Object.keys(U).sort().join(','); ok(UNITS.every(c => U[c]), 'the seven units are listed on the units screen');
    E.item = await cmd(o, ok, 'register_item', {item_name: 'Synthetic Rice 5kg', item_kind: 'GOODS', base_uom_id: U.pc}, 'item_id');
    await cmd(o, ok, 'publish_conversion', {from_uom_id: U.box, to_uom_id: U.pc, numerator: '12', denominator: '1', rounding: 'HALF_EVEN', effective_from: iso(Date.now() + 1000)});
    await cmd(o, ok, 'register_item', {item_name: 'Synthetic Cooking Oil', item_kind: 'GOODS', base_uom_id: U.L});
    await cmd(o, ok, 'register_barcode', {item_id: E.item, code: '2000000000017', scheme: 'EAN13'});
});
await test('E5_settings', async (o, ok) => {
    await cmd(o, ok, 'define_attribute', {entity_kind: 'mdm.party', attribute_key: 'customer_grade', value_type: 'ENUM', sensitivity: 'internal', allowed_values: ['A','B','C'],
        effective_from: iso(Date.now() + 1000)});
    const plan = await cmd(o, ok, 'compose_profile', {business_id: E.business, profile_version_id: E.profile, pack_version_ids: [], method_version_ids: []}, 'activation_plan_id');
    await cmd(o, ok, 'preview_activation', {activation_plan_id: plan});
});
await test('E6_people_and_access', async (o, ok) => {
    const other = uuid(), otherSub = uuid();   // fixture: a principal has no writer (the hosted Owner adds an existing sign-in)
    await A`INSERT INTO iam.principal VALUES (${other},1,now(),now(),${otherSub},'ACTIVE')`;
    await cmd(o, ok, 'add_member', {principal_id: other});
    await pause(200);
    const g = await cmd(o, ok, 'grant_authority', {subject_id: other, action_key: 'RegisterParty', valid_from: iso(Date.now() + 1000), valid_to: iso(Date.now() + 30 * 86400000),
        effect: 'ALLOW', delegable: false}, 'grant_id');
    await cmd(o, ok, 'revoke_authority', {grant_id: g, reason: 'Synthetic: given by mistake, taken back'});
    await cmd(o, ok, 'register_role_key', {reviewer_role: 'stock_checker', role_kind: 'REVIEWER'});
    await cmd(o, ok, 'assign_role', {reviewer_role: 'stock_checker', principal_id: other, expected_version: 0});
    const self = await post('grant_authority', {subject_id: PRINCIPAL, action_key: 'RegisterItem', valid_from: iso(Date.now() + 1000), valid_to: iso(Date.now() + 86400000), effect: 'ALLOW', delegable: false});
    o.self_grant = `${self.status} ${self.body?.code}`; ok(self.status === 403, 'the Owner cannot grant to himself (051 self_grant_forbidden)');
});
await test('E7_excluded_actions_stay_refused', async (o, ok) => {
    const r = await post('grant_support', {support_principal_id: uuid(), expires_at: iso(Date.now() + 3600000), consent_evidence_id: uuid()});
    o.grant_support = `${r.status} ${r.body?.code}`; ok(r.status === 403 || r.status === 409 || r.status === 422, 'support is not given by the bootstrap');
    const s = await post('my_authority', {actions: ['GrantSupport','EnrollDevice','ReviewAction','SwitchContext']});
    o.excluded_rows = (s.body?.rows ?? []).map(x => `${x.action_key}:${x.fact ?? x.allowed}`);
});
await w.end();
await A.unsafe(`DROP OWNED BY ${W}; DROP ROLE ${W}`).catch(() => {});
await A.unsafe(`REASSIGN OWNED BY ${OWNER} TO postgres; DROP OWNED BY ${OWNER}; DROP ROLE ${OWNER}`).catch(() => {});   // the throwaway owner role
await A.end();

// ---- case group A: the arming unit on a throwaway HOSTED-SHAPED cluster (see the header), then the bootstrap on the armed database ----
const IMAGE = imageArg || 'postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7';   // tests/postgres.py `image`
const HAS_105_108 = ['107_h21_demo_marker.sql', '108_h135_setup_action_registry.sql'].every(f => existsSync(path('migrations/' + f)));
const HOWNER = 'c10_pv_hosted_owner', HDB = 'postgres';
const COMMIT_1 = 'c0ffee01'.repeat(5), COMMIT_2 = 'c0ffee02'.repeat(5);   // synthetic commits
const docker = (args, input) => execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {input, encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe']});
const armFor = commit => readFileSync(render('arm', commit), 'utf8');
const ARM_TEMPLATE = readFileSync(path('deploy/supabase/preview/arm-demo.sql'), 'utf8');
let H = null;
try {
    // the cluster: hosted shape as tests/h21-demo-marker-postgres.mjs builds it
    const dir = mkdtempSync(join(tmpdir(), 'c10-preview-arm-')), hsock = join(dir, 'socket'); mkdirSync(hsock);
    const cid = docker(['run', '--pull=never', '--rm', '-d', '--network', 'none', '--mount', `type=bind,src=${hsock},dst=/var/run/postgresql`,
        '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE, '-c', 'listen_addresses=']).trim();
    H = {cid, dir, hsock};
    for (let i = 0; ; i++) {
        let ready = false;
        try { docker(['exec', cid, 'pg_isready', '-U', 'postgres']); ready = docker(['exec', cid, 'cat', '/proc/1/comm']).trim() === 'postgres'; } catch {}
        if (ready) break;
        if (i > 240) throw new Error('throwaway PostgreSQL did not start');
        await new Promise(r => setTimeout(r, 250));
    }
    const hpsql = (sql, user = 'postgres') => docker(['exec', '-i', cid, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', HDB], sql);
    hpsql(`CREATE ROLE ${HOWNER} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS NOCREATEDB NOREPLICATION; ALTER DATABASE ${HDB} OWNER TO ${HOWNER};`);
    hpsql(['c10_definer', 'c10_app_writer', 'c10_app_reader'].map(r => `CREATE ROLE ${r} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;`).join('\n'), HOWNER);
    // 001..104 as the owner under the temporary c10_definer grant (deploy/supabase/render_release.py), through tools/migrate.py's own renderer
    const mdir = join(TMP, 'migrations-104'); mkdirSync(mdir);
    const all = readdirSync(path('migrations')).filter(f => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
    for (const f of all.filter(f => Number(f.slice(0, 3)) <= 104)) writeFileSync(join(mdir, f), readFileSync(join(path('migrations'), f)));
    const chain104 = execFileSync('python3', ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); from pathlib import Path; from migrate import migration_sql; '
        + 'sys.stdout.write(migration_sql(Path(sys.argv[2])))', path('tools'), mdir], {encoding: 'utf8', maxBuffer: 1 << 30});
    hpsql('GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;', HOWNER); hpsql(chain104, HOWNER); hpsql('REVOKE c10_definer FROM CURRENT_USER;', HOWNER);
    // the provider's auth.users stand-in (platform-owned there; the migration owner reads it) and 8 sign-ins
    hpsql(`CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, is_anonymous boolean NOT NULL DEFAULT false, created_at timestamptz,
        last_sign_in_at timestamptz, deleted_at timestamptz, banned_until timestamptz); GRANT USAGE ON SCHEMA auth TO ${HOWNER}; GRANT SELECT ON auth.users TO ${HOWNER};`);
    const hsu = postgres({host: hsock, user: 'postgres', database: HDB, max: 2, onnotice: () => {}});
    const OWNER_SUB_H = uuid(), SET_H = signIns(OWNER_SUB_H); await addSignIns(hsu, SET_H);
    const hcensus = async () => (await hsu`SELECT (SELECT count(*) FROM foundation.synthetic_isolation_marker)::int AS marker,
        (SELECT CASE WHEN to_regclass('foundation.demo_environment_binding') IS NULL THEN -1 ELSE 0 END) AS binding_table,
        EXISTS (SELECT FROM pg_roles WHERE rolname='c10_synthetic_provisioner') AS provisioner_role,
        (SELECT max(sequence) FROM foundation.migration)::int AS ledger_max`)[0];
    const hdefiner = async () => (await hsu`SELECT admin_option, inherit_option, set_option FROM pg_auth_members WHERE roleid='c10_definer'::regrole AND member=${HOWNER}::regrole`)
        .map(r => `admin:${r.admin_option} inherit:${r.inherit_option} set:${r.set_option}`);
    const asRole = (role, f) => hsu.begin(async tx => { await tx.unsafe(`SET LOCAL ROLE ${role}`); return f(tx); });
    const gateValue = async () => { try { return await asRole('c10_app_writer', async tx => (await tx`SELECT api.ui_require_demo_environment() AS g`)[0].g); } catch (e) { return fmt(e); } };
    const happly = text => apply(HDB, text, hsock, HOWNER);

    await test('A0_arm_refused_without_107', async (o, ok) => {
        const c0 = await hcensus(), t0 = await census(hsu); o.before = c0;
        o.result = await code(happly(armFor(COMMIT_1))); o.delta = delta(t0, await census(hsu)); o.after = await hcensus(); o.definer = await hdefiner();
        ok(c0.ledger_max === 104 && c0.binding_table === -1 && c0.marker === 0 && !c0.provisioner_role, 'the 001..104 ledger: no 107, no marker, no provisioner');
        ok(o.result.startsWith('55000:HELD: PREVIEW_ARM_NEEDS_107'), 'refused: 107 absent'); ok(same(o.delta, {}), 'nothing written');
        ok(JSON.stringify(o.after) === JSON.stringify(c0), 'no marker, binding or role'); ok(o.definer.join() === 'admin:true inherit:false set:false', 'owner holds c10_definer ADMIN only');
    });
    await test('A1_unrendered_arm_template_refused', async (o, ok) => {
        const t0 = await census(hsu); o.result = await code(happly(ARM_TEMPLATE)); o.delta = delta(t0, await census(hsu));
        ok(ARM_TEMPLATE.split('__DEPLOYMENT_COMMIT__').length === 2, 'the template holds its one placeholder');
        ok(o.result.startsWith('55000:HELD: PREVIEW_ARM_NOT_RENDERED'), 'refused: not rendered'); ok(same(o.delta, {}), 'nothing written');
    });
    if (!HAS_105_108) {
        for (const id of ['A2_batch_105_108_as_hosted_owner', 'A3_arm_as_hosted_owner', 'A4_bootstrap_on_the_armed_database', 'A5_second_arm_appends_next_epoch'])
            await test(id, async () => { throw new Error('migrations 107 and 108 must be in this tree'); });
    } else {
        await test('A2_batch_105_108_as_hosted_owner', async (o, ok) => {
            const out = join(TMP, 'unit-105-108.sql');
            const printed = execFileSync('python3', [path('deploy/supabase/render_increment.py'), '105-108', out], {encoding: 'utf8'}).trim().split(' ');
            const unit = readFileSync(out); o.rendered = {sha256: createHash('sha256').update(unit).digest('hex'), size: unit.length};
            const pin = /\n\s*105-108\) range=105-108; want=([0-9a-f]{64}); size=(\d+) ;;\n/.exec(readFileSync(path('.github/workflows/protected-dev-db-apply.yml'), 'utf8'));
            o.workflow_pin = pin ? {sha256: pin[1], size: Number(pin[2])} : null;
            ok(printed[0] === o.rendered.sha256 && Number(printed[1]) === o.rendered.size, 'render_increment.py printed the digest it wrote');
            ok(!!pin && pin[1] === o.rendered.sha256 && Number(pin[2]) === o.rendered.size, 'the workflow pin is this batch');
            const r = await happly(unit.toString('utf8')); o.after = await hcensus(); o.definer = await hdefiner();
            ok(o.after.ledger_max === 108 && o.after.binding_table === 0 && o.after.marker === 0 && !o.after.provisioner_role, 'ledger 108; the batch arms nothing');
            ok(o.definer.join() === 'admin:true inherit:false set:false', 'the temporary c10_definer grant is revoked');
            o.gate = await gateValue(); ok(o.gate.startsWith('55000:HELD: ENVIRONMENT_NOT_DEMO'), 'gate still HELD before arming');
            const b = await code(happly(bootstrapFor(OWNER_SUB_H))); o.bootstrap_unarmed = b; ok(b.startsWith('55000:HELD: PREVIEW_NOT_ARMED'), 'the bootstrap refuses before arming');
        });
        let armDay = null;
        const armed = async (o, ok, commit, epoch) => {
            const t0 = await census(hsu); const r = await happly(armFor(commit)); o.readback = r.row; o.notices = r.notices; o.delta = delta(t0, await census(hsu));
            const day = d => new Date(d).toISOString().slice(0, 10), lo = day(Date.now() + 90 * 86400000 - 5 * 60000 - 86400000), hi = day(Date.now() + 90 * 86400000);
            ok(!!r.row && Object.entries(r.row).every(([k, v]) => k === 'valid_until_day_utc' ? /^\d{4}-\d{2}-\d{2}$/.test(v) : (typeof v === 'boolean' || typeof v === 'number')),
                'read-back: booleans, the epoch and one UTC day only');
            ok(r.row?.marker_live === true && r.row.epoch === epoch && r.row.commit_matches === true && r.row.project_ref_matches === true, 'live, epoch, commit and ref');
            ok(r.row?.valid_until_day_utc >= lo && r.row.valid_until_day_utc <= hi, 'valid_until: 90 days ahead less 5 minutes');
            ok(r.notices.some(n => n.includes('preview arm: marker live')), 'NOTICE marker live');
            o.gate = await gateValue(); ok(o.gate === 'DEMO', 'the 072 gate answers DEMO for c10_app_writer');
            o.definer_sees = await asRole('c10_definer', async tx => (await tx`SELECT sas.live_synthetic_marker() IS NOT NULL AS live`)[0].live);
            ok(o.definer_sees === true, 'c10_definer sees the marker live');
            o.definer = await hdefiner(); ok(o.definer.join() === 'admin:true inherit:false set:false', 'owner holds c10_definer ADMIN only');
        };
        await test('A3_arm_as_hosted_owner', async (o, ok) => {
            await armed(o, ok, COMMIT_1, 1); armDay = o.readback?.valid_until_day_utc ?? null;
            ok(same(o.delta, {'foundation.synthetic_isolation_marker': 1, 'foundation.demo_environment_binding': 1}), 'exactly one marker and one binding');
            o.provisioner = (await hsu`SELECT r.rolcanlogin, (SELECT count(*)::int FROM pg_auth_members m WHERE m.roleid=r.oid) AS rows FROM pg_roles r WHERE r.rolname='c10_synthetic_provisioner'`)[0];
            ok(o.provisioner?.rolcanlogin === false && o.provisioner.rows === 1, 'the hosted provisioner: NOLOGIN, one membership row');
        });
        await test('A4_bootstrap_on_the_armed_database', async (o, ok) => {
            const c0 = await census(hsu); const r = await happly(bootstrapFor(OWNER_SUB_H)); o.readback = r.row; o.delta = delta(c0, await census(hsu));
            ok(same(o.delta, {...EXPECTED_WRITE, 'iam.principal': 1}), 'exactly the expected rows plus the Owner principal');
            ok(r.row?.armed === true && Number(r.row.owner_root_grants) === ACTIONS.length && Number(r.row.units) === UNITS.length && r.row.definer_held === false, 'read-back values');
            const rb = readonly(HDB, READBACK_FILE, hsock, HOWNER); o.summary = rb.summary; o.leaks = leaks(rb.stdout + rb.stderr, SET_H, [OWNER_SUB_H, SET_H.rows[7][0], SET_H.rows[10][0]]);
            ok(rb.status === 0 && summaryOk(rb.summary), 'readback through the read-only tool');
            ok(!!armDay && rb.summary?.demo_valid_until_day_utc === armDay, 'readback: the end day the arm read back');
            ok(rb.summary?.armed === true && rb.summary.demo_binding_epoch === 1 && rb.summary.ledger_max === 108, 'readback: armed, epoch 1, ledger 108');
            const me = rb.users.find(u => u.owner_subject_sha256 === pick(OWNER_SUB_H)); ok(me?.has_active_principal === true && Number(me.current_memberships) === 1, 'the Owner row');
            ok(rb.summary?.demo_commit_matches === true && rb.summary.demo_project_ref_matches === true && typeof rb.summary.demo_system_identifier_stamped === 'boolean',
                'readback: the newest binding was armed from this commit for this project');
            ok(o.leaks.length === 0, 'no id, email or domain printed');
            o.definer = await hdefiner(); ok(o.definer.join() === 'admin:true inherit:false set:false', 'the temporary c10_definer grant is revoked');
        });
        await test('A5_second_arm_appends_next_epoch', async (o, ok) => {
            await armed(o, ok, COMMIT_2, 2);
            ok(same(o.delta, {'foundation.demo_environment_binding': 1}), 'one more binding, the same marker');
            const rb = readonly(HDB, readbackFor(COMMIT_2), hsock, HOWNER); o.summary = rb.summary;
            ok(rb.status === 0 && rb.summary?.demo_binding_epoch === 2 && rb.summary.armed === true && rb.summary.demo_commit_matches === true, 'readback: epoch 2, armed, this commit');
            const old = readonly(HDB, READBACK_FILE, hsock, HOWNER); o.readback_at_commit_1 = old.summary?.demo_commit_matches;
            ok(old.status === 0 && old.summary?.demo_commit_matches === false, 'a readback rendered at another commit says so');
            const c0 = await census(hsu); await happly(bootstrapFor(OWNER_SUB_H)); ok(same(delta(c0, await census(hsu)), {}), 'the workspace stays as it was (verified no-op)');
        });
    }
    await hsu.end();
} catch (e) {
    OUT.A_cluster = {status: 'FAIL', failed: ['exception: ' + fmt(e)]};
} finally {
    if (H) { try { docker(['stop', '--time', '2', H.cid]); } catch {} rmSync(H.dir, {recursive: true, force: true}); }
}
rmSync(TMP, {recursive: true, force: true});

const failed = Object.entries(OUT).filter(([, v]) => v.status && v.status !== 'PASS' && v.status !== 'NOT_RUN').map(([k]) => k);   // NOT_RUN carries its re-entry
console.log(JSON.stringify({preview_bootstrap_postgres: failed.length ? 'fail' : 'pass', failed, tests: OUT}, null, 1));
process.exit(failed.length ? 1 : 0);
