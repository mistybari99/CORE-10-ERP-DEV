// H-13.5 preview Owner bootstrap (deploy/supabase/preview/bootstrap-owner.sql: a pinned unit that takes NO input and selects THE SOLE ELIGIBLE
// sign-in, control H-16.1/H-16.3) and its read-only readback (readback-preview.sql, counts and booleans only, run through
// deploy/supabase/readonly-query.mjs) on real PostgreSQL.
// LOCAL disposable databases only; SYNTHETIC data only (the "Owner" and the other sign-ins are random local UUIDs with synthetic or
// reserved-domain addresses in a local stand-in auth.users shaped like the provider's).
// The unit is sent the way the db-apply path sends it (deploy/supabase/apply-simple.mjs: one simple-query message, one implicit transaction),
// connected as a NON-superuser login shaped like the hosted migration owner (NOSUPERUSER CREATEROLE BYPASSRLS, owning the CORE 10 schemas,
// tables, sequences and plain functions, holding ADMIN on c10_definer without INHERIT/SET as the role's creator does on the hosted project;
// the c10_definer-owned SECURITY DEFINER functions keep their owner). The unit never takes c10_definer (H-16.1: no units, so no 061 writer):
// every case checks the owner's c10_definer row is ADMIN only before and after.
// Proves: the renderer refuses an Owner digest (the unit takes no input); an unarmed database, a second eligible sign-in (also one whose ban
// has ended), an Owner sign-in that is anonymous, on a reserved domain, deleted, banned, without email or '@', a missing provider column, a
// non-ACTIVE principal, and (Q9, control H-16.13) an Owner principal holding an approval grant anywhere, a platform or a support grant all
// refuse and write nothing; with the Owner a non-approver member with a grant in another tenant the unit passes (database C), leaves those
// rows untouched and runs a verified no-op second time; with 13 sign-ins
// present (one eligible) the unit writes exactly the trust and identity rows plus the plan and profile rows (no unit, no business row)
// (existing-principal path in database A, new-principal path in database B); a second run writes nothing, and refuses (Q9) when the Owner
// then holds an approval grant (ReviewAction/TransitionRequest) inside or outside the demo tenant, a platform or a support grant, while a
// membership and a non-approval grant elsewhere (or an ENDED membership) are not a refusal; a workspace that no longer verifies is refused; the readback, through the read-only tool, writes
// nothing and prints counts and booleans only (no id, email, domain, digest or day); without a pinned subject key (compatibility stage) the
// bound-subject reads and writers stay HELD (E0); then, end to end as the signed-in Owner (a SYNTHETIC ES256 key pinned in
// iam.subject_trust_key, as ui/tests/lib-ui.mjs does), the real console route over the restricted writer role lists the workspace and runs
// the built commands of setup, people and access, items, units, parties and settings. After the bootstrap the fixture writes only the other
// member's principal (a principal has no writer) and, in E4, three units through the 061 private writer as the test administrator (as
// ui/tests/ui-live-server.mjs does: units have no screen writer; the bootstrap no longer seeds any, H-16.1).
// Case group A (the arming unit deploy/supabase/preview/arm-demo.sql, rendered by render_preview.py with a synthetic commit): on a throwaway
// cluster with the HOSTED shape, started here on the image tests/postgres.py pins (as tests/h21-demo-marker-postgres.mjs does: a 039-shaped
// c10_synthetic_provisioner of the caller's cluster, a cluster-wide role, would make 107 refuse to arm). Its bootstrap superuser only sets the
// shape up and reads; the migration owner (NOSUPERUSER CREATEROLE BYPASSRLS, owner of the `postgres` database) creates the c10 roles itself,
// applies 001..104 under the temporary c10_definer grant, then (A0, A1) the arming unit refuses on that ledger without 107; then (with 107
// in this tree) the db-apply batch 105-108 rendered by deploy/supabase/render_increment.py (its digest compared with the workflow pin), the
// arm refused while 107 reads a NULL system identifier (A2b: pg_control_system() not executable; control H-16.2), the arm (marker live, 072
// gate DEMO for c10_app_writer, read-back booleans), the bootstrap on the armed database, the readback through the read-only tool, and a
// second arm REFUSED while the first binding is unexpired (A5, H-16.2: one dispatch, one 90-day binding; nothing written, epoch stays 1).
// 107 and 108 are in this tree, so A2..A5 always run (no NOT_RUN case; review MUST 1): without them each fails.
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
// The units exactly as the db-apply path would receive them: from render_preview.py (a verified copy; it takes no Owner input).
const render = (...args) => { const out = join(TMP, `unit-${uuid().slice(0, 8)}.sql`);
    execFileSync('python3', [path('deploy/supabase/preview/render_preview.py'), ...args, out], {stdio: ['ignore', 'pipe', 'pipe']}); return out; };
// The former Owner pick (sha256 of a fixed prefix and the provider user id): it must never be printed any more (H-16.3).
const pick = subject => sha('CORE10/preview-owner/v1/' + subject);
const UNIT = readFileSync(render('bootstrap'), 'utf8');
// The readback is rendered with the dispatched commit (#107 NIT 1: demo_commit_matches compares the newest binding with it); synthetic.
const readbackFor = commit => render('readback', commit);
const READBACK_FILE = readbackFor('c0ffee01'.repeat(5));
const run = uuid().slice(0, 8), OWNER = `c10_pv_owner_${run}`, W = `c10_pv_w_${run}`, DB_B = `${database}_pvb`, DB_C = `${database}_pvc`;
const fmt = e => e?.code ? `${e.code}:${e.message}` : String(e?.message ?? e);
const code = async p => { try { await p; return 'OK'; } catch (e) { return fmt(e); } };
const conn = (db, user = 'postgres', notices) => postgres({host: socketDir, user, database: db, max: 2, onnotice: n => notices?.push(n.message)});
const ACTIONS = ['GrantAuthority','RevokeAuthority','AddMember','RegisterRoleKey','AssignRoleKey','ProvisionLegalEntity','ProvisionBusiness','CreateSite',
    'ConfigureLocation','RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','DefineAttribute','ResolveEffectiveConfiguration','ComposeProfile','PreviewActivation'];

// Database B (the "no principal yet" path) and database C (control H-16.13: the first run with the Owner already a non-approver member of
// another tenant) are copies of the fresh database, taken before anything connects to it.
{ const pg = conn('postgres'); for (const db of [DB_B, DB_C]) { await pg.unsafe(`DROP DATABASE IF EXISTS ${db}`); await pg.unsafe(`CREATE DATABASE ${db} TEMPLATE ${database}`); }
  await pg.end(); }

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
// The readback through the read-only tool (local mode), as the hosted-shaped owner; returns {status, summary, rows, other, stdout, stderr}.
function readonly(db, file = READBACK_FILE, host = socketDir, user = OWNER) {
    const r = spawnSync('node', [path('deploy/supabase/readonly-query.mjs'), host, db, file], {encoding: 'utf8',
        env: {PATH: process.env.PATH, PGPORT: '5432', PGUSER: user}});
    // result = the statement's index in the unit: 0 BEGIN READ ONLY, 1 the summary, 2 ROLLBACK (H-16.3: one result, no per-sign-in rows)
    const lines = r.stdout.split('\n').filter(Boolean).map(l => JSON.parse(l));
    return {status: r.status, summary: lines.find(l => l.result === 1)?.row, rows: lines.filter(l => l.result === 1).length,
        other: lines.filter(l => l.result !== 1).length, stdout: r.stdout, stderr: r.stderr};
}
const definerRows = async a => a`SELECT admin_option, inherit_option, set_option FROM pg_auth_members WHERE roleid='c10_definer'::regrole AND member=${OWNER}::regrole`;
const definerAdminOnly = async a => { const d = (await definerRows(a)).map(r => `admin:${r.admin_option} inherit:${r.inherit_option} set:${r.set_option}`);
    return d.length === 1 && d[0] === 'admin:true inherit:false set:false'; };
const isCount = v => typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v));
const onlyCountsAndBooleans = (row, nullable = []) => !!row && Object.entries(row).every(([k, v]) => typeof v === 'boolean' || isCount(v) || (v === null && nullable.includes(k)));
const EXPECTED_WRITE = {'iam.scope_registry': 1, 'sas.tenant': 1, 'iam.membership': 1, 'iam.authority_grant': ACTIONS.length, 'sas.plan_version': 1, 'pro.profile_version': 1};
const SOLE = ['sole_eligible_has_active_principal','sole_eligible_principal_not_active','sole_eligible_other_memberships','sole_eligible_demo_memberships',
    'sole_eligible_other_grants','sole_eligible_approval_grants','sole_eligible_platform_grants','sole_eligible_support_grants'];
// the newest 107 binding, counts and booleans (null without 107 or without a binding; H-16.3: no day either)
const DEMO = ['demo_binding_epoch','demo_binding_unexpired','demo_binding_days_left','demo_system_identifier_stamped','demo_commit_matches','demo_project_ref_matches'];
const SUMMARY_KEYS = ['auth_users','active_principals_of_auth_users','subject_key_pinned','plan_versions','ready_profiles','preview_tenants','armed',
    'pg_control_system_execute_privilege','ledger_max','users_eligible','users_anonymous','users_reserved_domain','users_no_email','users_deleted','users_banned', ...SOLE, ...DEMO];
// Thirteen sign-ins: the eight of Protected DEV (docs/B02_PROTECTED_DEV_RELEASE.md:483: the Owner, approvers and test sign-ins on reserved
// domains, one anonymous sign-in) and five that exercise eligibility (S1, round 3 NIT-1): one deleted, one banned until tomorrow, one without
// an email, one whose email has no '@' (no domain: 'none') and two on a reserved domain written with one and with two trailing dots. All
// synthetic. ONE is eligible: the Owner (H-16.3: the bootstrap takes the sole eligible sign-in). A second eligible sign-in (another domain,
// or a ban that has ended) is added only inside the cases that prove it makes the bootstrap refuse.
const signIns = owner => { const day = n => new Date(Date.now() - n * 86400000);
    const ids = {anon: uuid(), reserved: uuid(), deleted: uuid(), banned: uuid(), noEmail: uuid(), noAt: uuid(), trailingDot: uuid(), trailingDots: uuid()};
    return {...ids, rows: [[owner, 'owner@shop.synthetic', false, day(30), day(1)], [ids.reserved, 'approver1@core10-demo.test', false, day(20), day(2)],
        [uuid(), 'approver2@core10-demo.test', false, day(19), null], [uuid(), 'reviewer@core10-demo.test', false, day(18), day(3)],
        [uuid(), 'someone@example.com', false, day(17), null], [uuid(), 'x@mail.example', false, day(16), null], [ids.anon, null, true, day(15), day(15)],
        [ids.deleted, 'gone@shop.synthetic', false, day(13), day(5), day(1), null], [ids.banned, 'blocked@shop.synthetic', false, day(12), day(6), null, day(-1)],
        [ids.noEmail, null, false, day(10), day(8)],
        [ids.noAt, 'owner-without-at.shop.synthetic', false, day(9), day(9)], [ids.trailingDot, 'trailing@Example.COM.', false, day(9), day(10)],
        [ids.trailingDots, 'dots@core10-demo.TEST..', false, day(9), null]]}; };
const addSignIns = async (a, set) => { for (const [id, email, anonymous, created, last, deleted = null, banned = null] of set.rows)
    await a`INSERT INTO auth.users (id,email,is_anonymous,created_at,last_sign_in_at,deleted_at,banned_until) VALUES (${id},${email},${anonymous},${created},${last},${deleted},${banned})`; };
const ELIGIBLE = 1, USERS = 13;
// Two more sign-ins, each eligible, added only where a case needs a second eligible sign-in (all synthetic)
const STAFF = uuid(), BACK = uuid();
const EXTRA = [[STAFF, 'staff@staff.synthetic', false, null], [BACK, 'back@shop.synthetic', false, new Date(Date.now() - 2 * 86400000)]];
const A = conn(database), B = conn(DB_B), C = conn(DB_C);
const OWNER_SUB = uuid(), OWNER_SUB_B = uuid(), OWNER_SUB_C = uuid();
OUT.setup = {a: await shape(A), b: await shape(B), c: await shape(C)};

// ---- refusals (database A: the Owner's principal already exists, as on Protected DEV) ----
const SET_A = signIns(OWNER_SUB); await addSignIns(A, SET_A);
const PRINCIPAL = uuid();
await A`INSERT INTO iam.principal VALUES (${PRINCIPAL},1,now(),now(),${OWNER_SUB},'SUSPENDED')`;
// Nothing personal in the printed readback (H-16.3): no id, email or domain, no bare sha256(id) and no pick of ANY sign-in (the Owner's too).
const leaks = (text, set) => [...set.rows, ...EXTRA].flatMap(([id, email]) => [id, sha(id), pick(id), ...(email ? [email, ...email.split('@').slice(1)] : [])])
    .filter(x => text.includes(x));
// A refusal case: before() sets the state up, the unit is refused with `key`, nothing is written, the owner's c10_definer row stays ADMIN only;
// check() reads more (the readback in that state) before after() restores it.
const refused = (id, text, key, {before = async () => {}, after = async () => {}, check = async () => {}, db = A, dbName = database} = {}) => test(id, async (o, ok) => {
    await before(); const c0 = await census(db); o.result = await code(apply(dbName, text)); o.delta = delta(c0, await census(db));
    ok(o.result.startsWith('55000:HELD: ' + key), 'refused ' + key); ok(same(o.delta, {}), 'nothing written');
    ok(await definerAdminOnly(db), 'the c10_definer row stays ADMIN only (never INHERIT/SET)');
    await check(o, ok); await after(); });
const setOwner = (sets) => async () => { await A.unsafe(`UPDATE auth.users SET ${sets} WHERE id=$1`, [OWNER_SUB]); };
const OWNER_ROW = `email='owner@shop.synthetic', is_anonymous=false, deleted_at=NULL, banned_until=NULL`;
const addExtra = which => async () => { for (const [id, email, anonymous, banned] of EXTRA.filter(x => which.includes(x[0])))
    await A`INSERT INTO auth.users (id,email,is_anonymous,created_at,last_sign_in_at,banned_until) VALUES (${id},${email},${anonymous},now(),now(),${banned})`; };
const dropExtra = async () => { await A`DELETE FROM auth.users WHERE id IN ${A([STAFF, BACK])}`; };
const readbackShows = (want) => async (o, ok) => { const r = readonly(database); o.readback = r.summary;
    ok(r.status === 0 && Object.entries(want).every(([k, v]) => String(r.summary?.[k]) === String(v)), 'the readback shows it beforehand: ' + JSON.stringify(want)); };
// H-16.3: the unit takes no input; the renderer refuses an Owner digest (the earlier form) and copies the unit verified
await test('P0_bootstrap_takes_no_input', async (o, ok) => {
    let refusedDigest = false; try { render('bootstrap', pick(OWNER_SUB)); } catch { refusedDigest = true; }
    o.digest_refused = refusedDigest; ok(refusedDigest, 'the renderer refuses an Owner digest');
    ok(UNIT === TEMPLATE && !/__[A-Z][A-Z0-9_]*__/.test(UNIT), 'the rendered unit is the pinned unit, with no placeholder');
});
await refused('P1_unarmed_refused', UNIT, 'PREVIEW_NOT_ARMED');
OUT.arming = {marker_live: !!(await provisionIsolation(A, database)) && !!(await provisionIsolation(B, DB_B)) && !!(await provisionIsolation(C, DB_C))};
// H-16.3: exactly one eligible sign-in, or the unit refuses; the readback shows users_eligible (and no sole_* values) beforehand
await refused('P2_second_eligible_sign_in_refused', UNIT, 'PREVIEW_OWNER_NOT_UNIQUE', {before: addExtra([STAFF]), after: dropExtra,
    check: readbackShows({users_eligible: 2, sole_eligible_has_active_principal: null, sole_eligible_other_memberships: null})});
await refused('P2b_ban_ended_sign_in_counts_as_eligible', UNIT, 'PREVIEW_OWNER_NOT_UNIQUE', {before: addExtra([BACK]), after: dropExtra,
    check: readbackShows({users_eligible: 2})});
// S1 and round 3 NIT-1: a sign-in that is anonymous, on a reserved domain (also with trailing dots), deleted, banned now, without an email or
// without '@' is never eligible: with the Owner's own sign-in made so, nobody is eligible and the unit refuses
const notEligible = (id, sets) => refused(id, UNIT, 'PREVIEW_OWNER_NOT_UNIQUE', {before: setOwner(sets), after: setOwner(OWNER_ROW), check: readbackShows({users_eligible: 0})});
await notEligible('P3_anonymous_sign_in_refused', 'is_anonymous=true');
await notEligible('P3b_reserved_domain_refused', `email='owner@core10-demo.test'`);
await notEligible('P3c_deleted_sign_in_refused', `deleted_at=now()-interval '1 hour'`);
await notEligible('P3d_banned_sign_in_refused', `banned_until=now()+interval '1 day'`);
await notEligible('P3e_no_email_sign_in_refused', 'email=NULL');
await notEligible('P3g_email_without_at_refused', `email='owner-without-at.shop.synthetic'`);
await notEligible('P3h_reserved_domain_trailing_dot_refused', `email='owner@Example.COM.'`);
await notEligible('P3i_reserved_domain_trailing_dots_refused', `email='owner@core10-demo.TEST..'`);
// round 3 SHOULD-2: the shared block reads provider columns through to_jsonb, where a missing column reads as null; so the bootstrap refuses
// unless auth.users has every column it reads (each renamed away in turn in this throwaway database, then restored)
for (const col of ['email', 'deleted_at', 'banned_until', 'is_anonymous'])
    await refused('P3f_provider_column_missing_' + col, UNIT, 'PREVIEW_PROVIDER_COLUMNS_MISSING',
        {before: async () => { await A.unsafe(`ALTER TABLE auth.users RENAME COLUMN ${col} TO ${col}_gone`); },
         after: async () => { await A.unsafe(`ALTER TABLE auth.users RENAME COLUMN ${col}_gone TO ${col}`); }});
await refused('P4_owner_principal_not_active_refused', UNIT, 'PREVIEW_OWNER_PRINCIPAL_NOT_ACTIVE',
    {check: readbackShows({users_eligible: 1, sole_eligible_principal_not_active: true}),
     after: async () => { await A`UPDATE iam.principal SET state='ACTIVE' WHERE id=${PRINCIPAL}`; }});
// ---- Q9 (H-16.1, narrowed by control H-16.13): the Owner's sign-in is never an approver, platform or support sign-in. The unit refuses, on
// the first and on the second run, only if the Owner's principal holds (1) any grant of ReviewAction or TransitionRequest anywhere, (2) any
// sas.platform_authority_grant or (3) any sas.support_grant; other memberships and non-approval grants in other tenants are left untouched
// and still counted by the readback. Another workspace (synthetic, superuser fixture) where the Owner's principal is a member; removed again
// after each case.
const OTHER = {plan: uuid(), tenant: uuid(), root: uuid(), membership: uuid(), grant: uuid()};
const otherWorkspace = ({state = 'ACTIVE', grant = null, revoked = true, db = A, principal = PRINCIPAL, ids = OTHER} = {}) => async () => {
    await db`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
        VALUES (${ids.plan},1,now(),now(),'q9-other-synthetic',0,'BDT',${{family: 'SAAS_PLAN', schema_version: 'q9.v1', artifact_hash: 'a'.repeat(64), effective_from: '2026-01-01T00:00:00Z', parameters: {}}},
                1,now(),'synthetic','synthetic','synthetic',0)`;
    await db`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
        VALUES (${ids.tenant},1,now(),now(),'Q9 other workspace (synthetic)',${ids.plan},'RESERVED','q9-other-synthetic',${principal},${'b'.repeat(64)})`;
    await db`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${ids.root},${ids.tenant},'TENANT',now())`;
    await db`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${ids.tenant}`;
    await db`INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,valid_from,valid_to,state)
        VALUES (${ids.membership},${ids.tenant},1,now()-interval '2 days',now(),${principal},${ids.root},now()-interval '2 days',
                ${state === 'ENDED' ? new Date(Date.now() - 86400000) : null},${state})`;
    if (grant) await db`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
        VALUES (${ids.grant},${ids.tenant},1,now()-interval '2 days',now(),${ids.membership},${grant},${ids.root},NULL,NULL,now()-interval '2 days',NULL,
                ${revoked ? new Date(Date.now() - 86400000) : null},'ALLOW')`;
};
const dropOther = async () => { await A`DELETE FROM iam.authority_grant WHERE id=${OTHER.grant}`; await A`DELETE FROM iam.membership WHERE id=${OTHER.membership}`;
    await A`DELETE FROM iam.scope_registry WHERE id=${OTHER.root}`; await A`DELETE FROM sas.tenant WHERE id=${OTHER.tenant}`; await A`DELETE FROM sas.plan_version WHERE id=${OTHER.plan}`; };
// (1) an approval grant anywhere: ReviewAction (revoked, on a current membership of another tenant) and TransitionRequest (on an ENDED one)
await refused('Q1_first_run_approval_grant_elsewhere_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS', {before: otherWorkspace({grant: 'ReviewAction'}), after: dropOther,
    check: readbackShows({sole_eligible_approval_grants: 1, sole_eligible_other_memberships: 1, sole_eligible_platform_grants: 0, sole_eligible_support_grants: 0})});
await refused('Q2_first_run_transition_request_grant_on_ended_membership_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS',
    {before: otherWorkspace({state: 'ENDED', grant: 'TransitionRequest'}), after: dropOther,
     check: readbackShows({sole_eligible_approval_grants: 1, sole_eligible_other_memberships: 0, sole_eligible_platform_grants: 0, sole_eligible_support_grants: 0})});
// (2) a platform authority grant (here PROPOSED, never active); the fixture row is removed again with its retention trigger switched off for
// that one delete (throwaway database); a fresh id each time (its derived isolation class row, keyed by the grant id, stays)
let PLATFORM_GRANT;
const addPlatformGrant = async () => { PLATFORM_GRANT = uuid(); await A`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
        VALUES (${PLATFORM_GRANT},${PRINCIPAL},'synthetic-q9-capability','PLATFORM',NULL,now(),NULL,'PROPOSED',${'c'.repeat(64)},NULL)`; };
const dropPlatformGrant = async () => { await A.unsafe(`ALTER TABLE sas.platform_authority_grant DISABLE TRIGGER retain_platform_grant`);
        try { await A`DELETE FROM sas.platform_authority_grant WHERE id=${PLATFORM_GRANT}`; }
        finally { await A.unsafe(`ALTER TABLE sas.platform_authority_grant ENABLE TRIGGER retain_platform_grant`); } };
await refused('Q2b_first_run_owner_holds_platform_grant_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS', {before: addPlatformGrant, after: dropPlatformGrant,
    check: readbackShows({sole_eligible_platform_grants: 1, sole_eligible_other_grants: 1, sole_eligible_other_memberships: 0, sole_eligible_approval_grants: 0,
                          sole_eligible_support_grants: 0})});
// (3) a support grant naming the Owner's principal as the support principal, in the other workspace. The fixture row only has to exist (its
// lifecycle, consent and granter rows are not the subject here), so it is written, and removed again, as the superuser with
// session_replication_role=replica (no FK or trigger checks; CHECK constraints still hold; throwaway database).
const SUPPORT_GRANT = uuid();
const addSupportGrant = async () => { await A.begin(async t => { await t`SET LOCAL session_replication_role = replica`;
    await t`INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
                granter_authority_grant_id,authority_decision_id,idempotency_key,payload_hash)
            VALUES (${SUPPORT_GRANT},${OTHER.tenant},1,now(),now(),${PRINCIPAL},${OTHER.root},${uuid()},now()+interval '1 hour','ACTIVE',${uuid()},
                ${uuid()},${uuid()},${'q9-support-' + run},${'d'.repeat(64)})`; }); };
const dropSupportGrant = async () => { await A.begin(async t => { await t`SET LOCAL session_replication_role = replica`;
    await t`DELETE FROM sas.support_grant WHERE id=${SUPPORT_GRANT}`; }); };
await refused('Q2c_first_run_owner_holds_support_grant_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS', {
    before: async () => { await otherWorkspace()(); await addSupportGrant(); }, after: async () => { await dropSupportGrant(); await dropOther(); },
    check: readbackShows({sole_eligible_support_grants: 1, sole_eligible_approval_grants: 0, sole_eligible_platform_grants: 0, sole_eligible_other_memberships: 1})});
// ---- readback before, through the read-only tool (writes nothing; counts and booleans only) ----
let rbBefore;
await test('R1_readback_before_read_only', async (o, ok) => {
    const c0 = await census(A); const r = readonly(database); o.delta = delta(c0, await census(A)); rbBefore = o.summary = r.summary;
    o.status = r.status; o.leaks = leaks(r.stdout + r.stderr, SET_A);
    ok(r.status === 0 && r.stderr.includes('DONE (read only, rolled back)') && r.other === 0 && r.rows === 1, 'tool ran read-only: one summary row, nothing else');
    ok(same(o.delta, {}), 'nothing written');
    ok(JSON.stringify(Object.keys(r.summary ?? {})) === JSON.stringify(SUMMARY_KEYS), 'exactly the summary fields');
    ok(onlyCountsAndBooleans(r.summary, DEMO), 'summary: counts and booleans only (null only for the demo binding: none here)');
    ok(Number(r.summary.auth_users) === USERS && Number(r.summary.active_principals_of_auth_users) === 1 && r.summary.armed === true
        && r.summary.subject_key_pinned === false && Number(r.summary.plan_versions) === 0 && Number(r.summary.ready_profiles) === 0
        && Number(r.summary.preview_tenants) === 0, 'expected summary before');
    ok(Number(r.summary.users_eligible) === ELIGIBLE && Number(r.summary.users_anonymous) === 1 && Number(r.summary.users_reserved_domain) === 7
        && Number(r.summary.users_no_email) === 2 && Number(r.summary.users_deleted) === 1 && Number(r.summary.users_banned) === 1, 'sign-in counts');
    ok(r.summary.sole_eligible_has_active_principal === true && r.summary.sole_eligible_principal_not_active === false
        && ['sole_eligible_other_memberships','sole_eligible_demo_memberships','sole_eligible_other_grants','sole_eligible_approval_grants',
            'sole_eligible_platform_grants','sole_eligible_support_grants'].every(k => Number(r.summary[k]) === 0),
        'the sole eligible sign-in: an ACTIVE principal and no other access (the bootstrap will pass)');
    ok(typeof r.summary.pg_control_system_execute_privilege === 'boolean' && !('pg_control_system_callable' in r.summary), 'the privilege field, named as what it reports');
    ok(o.leaks.length === 0, 'no id, email, domain, sha256(id) or pick of anybody printed');
    ok(!/"\d{4}-\d{2}-\d{2}/.test(r.stdout), 'no day printed');
    // NIT 2: a server error prints its SQLSTATE (and statement) only, never the server's message
    const errFile = join(TMP, 'err.sql'); writeFileSync(errFile, 'BEGIN READ ONLY;\nSELECT 1;\nSELECT 1/0 AS boom;\nROLLBACK;\n');
    const err = readonly(database, errFile); o.server_error = err.stderr.trim();
    ok(err.status === 1 && /^readonly-query: REFUSED BY THE SERVER - SQLSTATE 22012\b/.test(o.server_error) && !/division|zero/i.test(err.stderr + err.stdout), 'server error: SQLSTATE only');
    writeFileSync(errFile, "BEGIN READ ONLY;\nSELECT 1;\nSELECT secret_column_name FROM (SELECT 1 AS a) q;\nROLLBACK;\n");
    const err2 = readonly(database, errFile); o.server_error_with_position = err2.stderr.trim();
    ok(err2.status === 1 && o.server_error_with_position.startsWith('readonly-query: REFUSED BY THE SERVER - SQLSTATE 42703, statement 2;')
        && !(err2.stderr + err2.stdout).includes('secret_column_name'), 'server error with a position: SQLSTATE and statement only');
    const notRo = readonly(database, render('bootstrap'));
    o.bootstrap_through_readonly_tool = notRo.stderr.trim();
    ok(notRo.status === 1 && notRo.stderr.includes('readonly-query: REFUSED') && notRo.stdout === '', 'the tool refuses the bootstrap unit before connecting');
});
// ---- the bootstrap, existing ACTIVE principal (database A), 13 sign-ins present, one eligible ----
await test('P5_sole_eligible_bootstrap_as_hosted_shaped_owner', async (o, ok) => {
    const c0 = await census(A); const r = await apply(database, UNIT); o.readback = r.row; o.notices = r.notices; o.delta = delta(c0, await census(A));
    ok(same(o.delta, EXPECTED_WRITE), 'exactly the expected rows (principal reused; no unit, no business row)');
    ok(!o.delta['mdm.unit'], 'H-16.1: no mdm.unit row');
    ok(onlyCountsAndBooleans(r.row), 'read-back is counts and booleans only');
    ok(!('units' in (r.row ?? {})), 'H-16.1: no units field in the read-back');
    ok(Number(r.row.preview_tenants) === 1 && r.row.tenant_active && r.row.root_scope_current && Number(r.row.owner_memberships) === 1
        && Number(r.row.owner_root_grants) === ACTIONS.length && r.row.profile_ready && r.row.definer_held === false && r.row.armed, 'read-back values');
    const [t] = await A`SELECT t.state, t.bootstrap_principal_id=${PRINCIPAL} AS owner_boot, (SELECT count(*)::int FROM iam.current_root_membership(${OWNER_SUB},t.id,s.id)) AS m,
        (SELECT array_agg(x ORDER BY x) FROM unnest(${ACTIONS}::text[]) x WHERE iam.root_grant_fact(${OWNER_SUB},t.id,s.id,x)='ROOT_ALLOW_FACT') AS facts,
        (SELECT count(*)::int FROM mdm.unit u WHERE u.tenant_id=t.id) AS units
        FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key='demo-preview-owner'`;
    o.tenant_state = t.state; o.root_allow_facts = t.facts?.length; o.units = t.units;
    ok(t.state === 'ACTIVE' && t.owner_boot && t.m === 1 && t.facts?.length === ACTIONS.length, 'tenant, membership and every grant resolve for the Owner');
    ok(t.units === 0, 'no unit in the workspace');
    ok(await definerAdminOnly(A), 'the owner never took c10_definer INHERIT/SET (ADMIN only, as before)');
    const [others] = await A`SELECT count(*)::int n FROM iam.principal p JOIN auth.users u ON u.id::text=p.auth_subject WHERE u.id<>${OWNER_SUB}`;
    ok(others.n === 0, 'no other sign-in got a principal');
});
await test('P6_second_run_writes_nothing', async (o, ok) => {
    const c0 = await census(A); const r = await apply(database, UNIT); o.notices = r.notices; o.delta = delta(c0, await census(A));
    ok(same(o.delta, {}), 'nothing duplicated or written'); ok(r.notices.some(n => n.includes('already bootstrapped')), 'NOTICE already bootstrapped');
    ok(Number(r.row.preview_tenants) === 1 && Number(r.row.owner_memberships) === 1 && r.row.definer_held === false, 'still one workspace');
});
// ---- Q9 on the second (verified no-op) run (control H-16.13: the same three refusals; other access elsewhere is left untouched) ----
const noOp = (id, setUp, tearDown, want) => test(id, async (o, ok) => {
    await setUp();
    try { const c0 = await census(A); const r = await apply(database, UNIT); o.notices = r.notices; o.delta = delta(c0, await census(A));
        ok(same(o.delta, {}) && r.notices.some(n => n.includes('already bootstrapped')), 'verified no-op: nothing written, NOTICE already bootstrapped');
        ok(Number(r.row.preview_tenants) === 1 && Number(r.row.owner_memberships) === 1, 'still one workspace, one Owner membership');
        if (want) await readbackShows(want)(o, ok); }
    finally { await tearDown(); }
});
await noOp('Q3_second_run_other_membership_and_grant_not_refused', otherWorkspace({grant: 'RegisterItem', revoked: false}), dropOther,
    {sole_eligible_other_memberships: 1, sole_eligible_other_grants: 1, sole_eligible_demo_memberships: 1, sole_eligible_approval_grants: 0});
await refused('Q4_second_run_approval_grant_elsewhere_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS', {before: otherWorkspace({state: 'ENDED', grant: 'TransitionRequest'}),
    after: dropOther, check: readbackShows({sole_eligible_other_memberships: 0, sole_eligible_approval_grants: 1})});
const DEMO_APPROVAL = uuid();
await refused('Q5_second_run_approval_grant_in_demo_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS', {
    before: async () => { await A`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
        SELECT ${DEMO_APPROVAL},m.tenant_id,1,now(),now(),m.id,'ReviewAction',m.scope_id,NULL,NULL,now(),NULL,NULL,'ALLOW'
          FROM iam.membership m JOIN sas.tenant t ON t.id=m.tenant_id WHERE t.setup_key='demo-preview-owner' AND m.principal_id=${PRINCIPAL}`; },
    after: async () => { await A`DELETE FROM iam.authority_grant WHERE id=${DEMO_APPROVAL}`; },
    check: readbackShows({sole_eligible_approval_grants: 1, sole_eligible_other_grants: 0})});
await refused('Q5b_second_run_platform_grant_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS', {before: addPlatformGrant, after: dropPlatformGrant,
    check: readbackShows({sole_eligible_platform_grants: 1, sole_eligible_demo_memberships: 1})});
await refused('Q5c_second_run_support_grant_refused', UNIT, 'PREVIEW_OWNER_HOLDS_OTHER_ACCESS', {
    before: async () => { await otherWorkspace()(); await addSupportGrant(); }, after: async () => { await dropSupportGrant(); await dropOther(); },
    check: readbackShows({sole_eligible_support_grants: 1, sole_eligible_demo_memberships: 1})});
await test('Q6_second_run_ended_membership_elsewhere_not_counted', async (o, ok) => {
    await otherWorkspace({state: 'ENDED'})();
    try { const c0 = await census(A); const r = await apply(database, UNIT); o.notices = r.notices; o.delta = delta(c0, await census(A));
        ok(same(o.delta, {}) && r.notices.some(n => n.includes('already bootstrapped')), 'verified no-op: an ENDED membership elsewhere is not other access'); }
    finally { await dropOther(); }
});
await test('R2_readback_after', async (o, ok) => {
    const r = readonly(database); o.summary = r.summary; o.leaks = leaks(r.stdout + r.stderr, SET_A);
    ok(r.status === 0 && r.rows === 1 && r.other === 0 && onlyCountsAndBooleans(r.summary, DEMO), 'one summary row, counts and booleans only');
    ok(Number(r.summary.plan_versions) === 1 && Number(r.summary.ready_profiles) === 1 && Number(r.summary.preview_tenants) === 1
        && r.summary.ledger_max === rbBefore.ledger_max, 'after summary');
    ok(Number(r.summary.users_eligible) === 1 && r.summary.sole_eligible_has_active_principal === true && Number(r.summary.sole_eligible_demo_memberships) === 1
        && Number(r.summary.sole_eligible_other_memberships) === 0 && Number(r.summary.sole_eligible_other_grants) === 0
        && Number(r.summary.sole_eligible_approval_grants) === 0 && Number(r.summary.sole_eligible_platform_grants) === 0
        && Number(r.summary.sole_eligible_support_grants) === 0, 'the Owner now holds one current membership in the demo workspace and nothing else');
    ok(Number(r.summary.active_principals_of_auth_users) === 1, 'nobody else');
    ok(o.leaks.length === 0, 'no id, email, domain, sha256(id) or pick of anybody printed');
});
// ---- database B: 13 sign-ins, no principal yet (the unit inserts it); then drift is refused ----
await test('P7_new_principal_path_and_drift', async (o, ok) => {
    const SET_B = signIns(OWNER_SUB_B); await addSignIns(B, SET_B);
    const c0 = await census(B); const r = await apply(DB_B, UNIT); o.delta = delta(c0, await census(B));
    ok(same(o.delta, {...EXPECTED_WRITE, 'iam.principal': 1}), 'exactly the expected rows plus the Owner principal');
    const [p] = await B`SELECT count(*)::int n FROM iam.principal WHERE auth_subject=${OWNER_SUB_B} AND state='ACTIVE'`;
    ok(p.n === 1, 'one ACTIVE principal for the subject');
    ok(Number(r.row.owner_memberships) === 1, 'membership');
    const again = await census(B); await apply(DB_B, UNIT); ok(same(delta(again, await census(B)), {}), 'second run writes nothing');
    await B`UPDATE iam.authority_grant SET revoked_at=now() WHERE action_key='RegisterParty'`;
    const d0 = await census(B); o.drift = await code(apply(DB_B, UNIT)); o.drift_delta = delta(d0, await census(B));
    ok(o.drift.startsWith('55000:HELD: PREVIEW_BOOTSTRAP_DRIFT'), 'a workspace that no longer verifies is refused'); ok(same(o.drift_delta, {}), 'nothing written');
    ok(await definerAdminOnly(B), 'c10_definer ADMIN only');
});
await B.end();
// ---- database C (control H-16.13): the Owner's ACTIVE principal is already a member of another tenant with a non-approval grant there (the
// hosted shape: other memberships and grants, no approval, platform or support grant). The first run passes and writes exactly the demo rows,
// the other tenant's rows are left untouched (no write to them) and still counted by the readback; the second run is a verified no-op.
const PRINCIPAL_C = uuid(), OTHER_C = {plan: uuid(), tenant: uuid(), root: uuid(), membership: uuid(), grant: uuid()};
const otherRowsC = async () => JSON.stringify(await C`SELECT 'tenant' AS k, row_to_json(x)::text AS v FROM sas.tenant x WHERE x.id=${OTHER_C.tenant}
    UNION ALL SELECT 'plan', row_to_json(x)::text FROM sas.plan_version x WHERE x.id=${OTHER_C.plan}
    UNION ALL SELECT 'scope', row_to_json(x)::text FROM iam.scope_registry x WHERE x.tenant_id=${OTHER_C.tenant}
    UNION ALL SELECT 'membership', row_to_json(x)::text FROM iam.membership x WHERE x.tenant_id=${OTHER_C.tenant}
    UNION ALL SELECT 'grant', row_to_json(x)::text FROM iam.authority_grant x WHERE x.tenant_id=${OTHER_C.tenant} ORDER BY 1, 2`);
let otherBeforeC;
await test('Q7_first_run_passes_with_other_tenant_membership_and_grant', async (o, ok) => {
    const SET_C = signIns(OWNER_SUB_C); await addSignIns(C, SET_C);
    await C`INSERT INTO iam.principal VALUES (${PRINCIPAL_C},1,now(),now(),${OWNER_SUB_C},'ACTIVE')`;
    await otherWorkspace({grant: 'RegisterParty', revoked: false, db: C, principal: PRINCIPAL_C, ids: OTHER_C})();
    otherBeforeC = await otherRowsC();
    const before = readonly(DB_C); o.readback_before = before.summary;
    ok(before.status === 0 && Number(before.summary?.sole_eligible_other_memberships) === 1 && Number(before.summary?.sole_eligible_other_grants) === 1
        && Number(before.summary?.sole_eligible_approval_grants) === 0 && Number(before.summary?.sole_eligible_platform_grants) === 0
        && Number(before.summary?.sole_eligible_support_grants) === 0 && Number(before.summary?.preview_tenants) === 0, 'the readback shows the other access beforehand');
    const c0 = await census(C); const r = await apply(DB_C, UNIT); o.notices = r.notices; o.delta = delta(c0, await census(C));
    ok(same(o.delta, EXPECTED_WRITE), 'exactly the expected rows (principal reused; nothing else)');
    ok(r.notices.some(n => n.includes('workspace written')), 'NOTICE workspace written');
    ok(Number(r.row?.preview_tenants) === 1 && r.row?.tenant_active && Number(r.row?.owner_memberships) === 1 && Number(r.row?.owner_root_grants) === ACTIONS.length,
        'read-back values');
    ok(await otherRowsC() === otherBeforeC, 'the other tenant\'s tenant, plan, scope, membership and grant rows are untouched');
    const after = readonly(DB_C); o.readback_after = after.summary; o.leaks = leaks(after.stdout + after.stderr, SET_C);
    ok(after.status === 0 && Number(after.summary?.sole_eligible_other_memberships) === 1 && Number(after.summary?.sole_eligible_other_grants) === 1
        && Number(after.summary?.sole_eligible_demo_memberships) === 1 && Number(after.summary?.sole_eligible_approval_grants) === 0, 'still counted by the readback');
    ok(o.leaks.length === 0, 'no id, email, domain, sha256(id) or pick of anybody printed');
    ok(await definerAdminOnly(C), 'c10_definer ADMIN only');
});
await test('Q8_second_run_with_other_tenant_access_verified_no_op', async (o, ok) => {
    const c0 = await census(C); const r = await apply(DB_C, UNIT); o.notices = r.notices; o.delta = delta(c0, await census(C));
    ok(same(o.delta, {}) && r.notices.some(n => n.includes('already bootstrapped')), 'verified no-op: nothing written, NOTICE already bootstrapped');
    ok(await otherRowsC() === otherBeforeC, 'the other tenant\'s rows are untouched');
    ok(await definerAdminOnly(C), 'c10_definer ADMIN only');
});
await C.end();
{ const pg = conn('postgres'); for (const db of [DB_B, DB_C]) await pg.unsafe(`DROP DATABASE IF EXISTS ${db}`); await pg.end(); }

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
    // H-16.1: the bootstrap seeds no unit, so the Owner's units screen starts empty
    const u0 = await post('units', {}); o.units_after_bootstrap = (u0.body?.rows ?? []).filter(x => x.kind === 'UNIT').length;
    ok(u0.status === 200 && o.units_after_bootstrap === 0, 'no unit after the bootstrap');
    // units have no screen writer (publish_unit HELD UNIT_REGISTRY_NOT_ADMITTED): FIXTURE, the 061 private writer as the test administrator,
    // as ui/tests/ui-live-server.mjs does; on the hosted preview the Owner cannot add a unit yet (disclosed)
    for (const [c, d, p] of [['pc','COUNT',0],['box','COUNT',0],['L','VOLUME',3]]) await A`SELECT api._publish_synthetic_unit(${T}::uuid,${c},${d},${p}::integer)`;
    const u = await post('units', {}); const U = Object.fromEntries((u.body?.rows ?? []).filter(x => x.kind === 'UNIT').map(x => [x.code, x.id]));
    o.units_listed = Object.keys(U).sort().join(','); ok(['pc','box','L'].every(c => U[c]), 'the fixture units are listed on the units screen');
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
        for (const id of ['A2_batch_105_108_as_hosted_owner', 'A2b_arm_refused_without_system_identifier', 'A3_arm_as_hosted_owner', 'A4_bootstrap_on_the_armed_database',
                          'A5_second_arm_refused_while_unexpired'])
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
            const b = await code(happly(UNIT)); o.bootstrap_unarmed = b; ok(b.startsWith('55000:HELD: PREVIEW_NOT_ARMED'), 'the bootstrap refuses before arming');
        });
        // H-16.2: 107 reads a NULL system identifier when pg_control_system() is not executable by the caller, the marker owner or c10_definer
        // (107 foundation.demo_system_identifier); simulated as tests/h21-demo-marker-postgres.mjs does, by the cluster superuser revoking it
        // from PUBLIC, then restored. The arm must refuse rather than bind on the role OID and valid_until alone.
        await test('A2b_arm_refused_without_system_identifier', async (o, ok) => {
            hpsql('REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM PUBLIC;');
            try {
                o.identity_null = (await hsu`SELECT foundation.demo_system_identifier() IS NULL AS n`)[0].n;
                const c0 = await hcensus(), t0 = await census(hsu);
                o.result = await code(happly(armFor(COMMIT_1))); o.delta = delta(t0, await census(hsu)); o.after = await hcensus();
                ok(o.identity_null === true, '107 reads a NULL system identifier here');
                ok(o.result.startsWith('55000:HELD: PREVIEW_ARM_NO_SYSTEM_IDENTIFIER'), 'refused: no system identifier'); ok(same(o.delta, {}), 'nothing written');
                ok(JSON.stringify(o.after) === JSON.stringify(c0) && o.after.marker === 0 && !o.after.provisioner_role, 'no marker, binding or provisioner role');
                o.gate = await gateValue(); ok(o.gate.startsWith('55000:HELD: ENVIRONMENT_NOT_DEMO'), 'gate still HELD');
            } finally { hpsql('GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO PUBLIC;'); }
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
            const c0 = await census(hsu); const r = await happly(UNIT); o.readback = r.row; o.delta = delta(c0, await census(hsu));
            ok(same(o.delta, {...EXPECTED_WRITE, 'iam.principal': 1}), 'exactly the expected rows plus the Owner principal');
            ok(r.row?.armed === true && Number(r.row.owner_root_grants) === ACTIONS.length && !('units' in r.row) && r.row.definer_held === false, 'read-back values');
            const rb = readonly(HDB, READBACK_FILE, hsock, HOWNER); o.summary = rb.summary; o.leaks = leaks(rb.stdout + rb.stderr, SET_H);
            ok(rb.status === 0 && rb.rows === 1 && rb.other === 0 && onlyCountsAndBooleans(rb.summary), 'readback through the read-only tool: one row, counts and booleans, no null');
            ok(rb.summary?.demo_binding_unexpired === true && rb.summary.demo_binding_days_left === 89 && !!armDay, 'readback: unexpired, 89 whole days left (90 days less 5 minutes)');
            ok(rb.summary?.armed === true && rb.summary.demo_binding_epoch === 1 && rb.summary.ledger_max === 108 && rb.summary.demo_system_identifier_stamped === true,
                'readback: armed, epoch 1, ledger 108, system identifier stamped');
            ok(Number(rb.summary?.users_eligible) === 1 && rb.summary.sole_eligible_has_active_principal === true && Number(rb.summary.sole_eligible_demo_memberships) === 1
                && Number(rb.summary.sole_eligible_other_memberships) === 0, 'the sole eligible sign-in: one demo membership, nothing else');
            ok(rb.summary?.demo_commit_matches === true && rb.summary.demo_project_ref_matches === true,
                'readback: the newest binding was armed from this commit for this project');
            ok(o.leaks.length === 0, 'no id, email or domain printed');
            o.definer = await hdefiner(); ok(o.definer.join() === 'admin:true inherit:false set:false', 'the temporary c10_definer grant is revoked');
        });
        // H-16.2: one dispatch gives one 90-day binding; a repeat while it is unexpired is refused and does not extend it
        await test('A5_second_arm_refused_while_unexpired', async (o, ok) => {
            const t0 = await census(hsu), c0 = await hcensus();
            const [b0] = await hsu`SELECT max(epoch)::int AS epoch, max(valid_until) AS until FROM foundation.demo_environment_binding`;
            o.result = await code(happly(armFor(COMMIT_2))); o.delta = delta(t0, await census(hsu));
            const [b1] = await hsu`SELECT max(epoch)::int AS epoch, max(valid_until) AS until FROM foundation.demo_environment_binding`;
            ok(o.result.startsWith('55000:HELD: PREVIEW_ARM_UNEXPIRED_BINDING'), 'refused: an unexpired binding exists'); ok(same(o.delta, {}), 'nothing written');
            ok(b0.epoch === 1 && b1.epoch === 1 && String(b1.until) === String(b0.until), 'still epoch 1, its end date not extended');
            ok(JSON.stringify(await hcensus()) === JSON.stringify(c0), 'marker and roles unchanged');
            const rb = readonly(HDB, readbackFor(COMMIT_2), hsock, HOWNER); o.summary = rb.summary;
            ok(rb.status === 0 && rb.summary?.demo_binding_epoch === 1 && rb.summary.armed === true && rb.summary.demo_commit_matches === false,
                'readback rendered at the refused commit: epoch 1, armed, not this commit');
            const old = readonly(HDB, READBACK_FILE, hsock, HOWNER); o.readback_at_commit_1 = old.summary?.demo_commit_matches;
            ok(old.status === 0 && old.summary?.demo_commit_matches === true, 'the readback at the arming commit still matches');
            o.gate = await gateValue(); ok(o.gate === 'DEMO', 'still DEMO');
            const c1 = await census(hsu); await happly(UNIT); ok(same(delta(c1, await census(hsu)), {}), 'the workspace stays as it was (verified no-op)');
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
