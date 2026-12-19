// Card #111: temp-schema shadowing of the catalogs (migration 110, K-3 slice SEC-SEARCHPATH-PGTEMP). Fail-first PostgreSQL suite, modelled
// on tests/h21-demo-marker-postgres.mjs case H21-T26 (107 round 3). SYNTHETIC ONLY: a throwaway database and a synthetic LOGIN role; nothing
// here is a deployment value or a secret.
//
// Finding (#111): seven plpgsql functions were pinned `SET search_path=pg_catalog` without pg_temp. PostgreSQL then searches the session's
// temp schema FIRST for relations (and types), so a TEMP VIEW named like a catalog shadows it inside the function; any LOGIN role with TEMP
// (the database default) can create one. Three of them read catalogs unqualified: iam.grantable_action_check (048; pg_proc, pg_namespace),
// aud.check_evidence_subject_kind (049; pg_attribute) and pol.capability_reconciliation (053; pg_proc, pg_namespace). The other four
// (034 pol.authority_barrier_exclusive, 036 pol.require_native_publication, 047 sas.require_platform_consent_withdrawal, 055
// pol.valid_attribute_definition) read no catalog relation; they get the same pin, so no type or relation they name can be shadowed.
// 110 re-creates each from its latest body with exactly two changes: search_path=pg_catalog, pg_temp, and pg_catalog.<relation>.
//
// The database is migrated through 109 by the caller (tests/postgres.py). The suite proves the defect on 001..109, applies
// migrations/110_*.sql exactly as tools/migrate.py does (its bytes, then its ledger row with the file's sha256, in one transaction under the
// chain's lock) and proves the fix. Every shadow is created by c10_h111_attacker, a LOGIN role with nothing but the database default TEMP,
// in the same session that then evaluates the function (SET SESSION AUTHORIZATION, then back), as a SECURITY DEFINER caller in the
// attacker's session would. Each shadowed run is rolled back.
//   H111-T01 before 110 (precondition, no vacuous pass): the ledger ends at 109; the seven functions are pinned search_path=pg_catalog;
//            without a shadow grantable_action_check('GrantAuthority') answers NONMONETARY and an ADMITTED evidence subject kind that is
//            not a tenant table is refused (23514); WITH the attacker's shadows the first answers handler_missing and the second ADMITS
//            the kind (the defect).
//   H111-T02 110 applied: exactly the seven functions change (no other function, owner or ACL); each is pinned
//            search_path=pg_catalog, pg_temp; each body equals its 001..109 body once pg_catalog. is removed from its catalog names.
//   H111-T03 the attacker: a real LOGIN with TEMP only creates temp views named pg_proc, pg_namespace and pg_attribute in its own session,
//            and may not execute the functions itself (42501): TEMP is all the shadowing needs.
//   H111-T04 iam.grantable_action_check with the attacker's pg_proc / pg_namespace shadows after 110: NONMONETARY, the shadow is ignored.
//   H111-T05 aud.check_evidence_subject_kind with the attacker's pg_attribute shadow after 110: still refused 23514, nothing admitted.
//   H111-T06 every one of the seven: no catalog relation named unqualified in its stored body (the static gate
//            tests/test_search_path_pg_temp.py, here on pg_proc.prosrc), including pol.capability_reconciliation, whose catalog read is
//            reached only with a RECONCILED synthetic capability (fixture of tests/b02-capability-method-postgres.mjs), not built here.
// CLI: node tests/h111-search-path-postgres.mjs <socket-dir> <database>   -> one receipt JSON {h111_search_path_postgres, failed, tests}
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import postgres from 'postgres';
import {fmt, refusal} from './lib-b03.mjs';

const [socketDir, database] = process.argv.slice(2);
if (!socketDir || !database) throw new Error('usage: <socket-dir> <database>');
const MIGRATIONS = new URL('../migrations/', import.meta.url);
const M110 = readdirSync(MIGRATIONS).find(f => /^110_[a-z0-9_]+\.sql$/.test(f));
const ATT = 'c10_h111_attacker';
const SEVEN = ['aud.check_evidence_subject_kind', 'iam.grantable_action_check', 'pol.authority_barrier_exclusive', 'pol.capability_reconciliation',
               'pol.require_native_publication', 'pol.valid_attribute_definition', 'sas.require_platform_consent_withdrawal'];
const CATALOGS = ['pg_proc', 'pg_namespace', 'pg_attribute', 'pg_class', 'pg_roles', 'pg_auth_members', 'pg_constraint', 'pg_type', 'pg_trigger',
                  'pg_depend', 'pg_index', 'pg_database', 'pg_authid', 'pg_timezone_names', 'pg_settings', 'pg_policy', 'pg_policies'];
const BEFORE = ['search_path=pg_catalog'], AFTER = ['search_path=pg_catalog, pg_temp'];
const NOT_TENANT = 'foundation.migration';   // a real table without uuid tenant_id / id columns: never an admissible evidence subject kind

const OUT = {};
const test = async (id, f) => {
    const obs = {}, fails = [], t0 = Date.now();
    const ok = (c, l) => { if (!c) fails.push(l); };
    try { await f(obs, ok); } catch (e) { fails.push('exception: ' + fmt(e)); }
    OUT[id] = {status: fails.length ? 'FAIL' : 'PASS', ms: Date.now() - t0, observed: obs, ...(fails.length ? {failed: fails} : {})};
};
const pools = [];
const pool = (user, db = database) => { const p = postgres({host: socketDir, user, database: db, max: 1, onnotice: () => {}}); pools.push(p); return p; };
const rolledBack = (sql, f) => sql.begin(async tx => { const r = await f(tx); throw Object.assign(new Error('rollback'), {r}); })
    .catch(e => { if (e.message === 'rollback') return e.r; throw e; });

let ok = false;
try {
    const admin = pool('postgres');
    await admin.unsafe(`DROP ROLE IF EXISTS ${ATT}`);
    await admin.unsafe(`CREATE ROLE ${ATT} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);   // no membership, no grant
    const migrationOid = (await admin`SELECT ${NOT_TENANT}::regclass::oid::text AS o`)[0].o;
    // the attacker's shadows: pg_proc without api.grant_authority (hides the handler); pg_attribute with two forged uuid columns
    // (tenant_id, id) on foundation.migration (fakes a tenant table); pg_namespace passed through (the join partner of pg_proc)
    const SHADOWS = {
        pg_proc: `SELECT * FROM pg_catalog.pg_proc WHERE proname <> 'grant_authority'`,
        pg_namespace: `SELECT * FROM pg_catalog.pg_namespace`,
        pg_attribute: `SELECT attrelid, attname, atttypid, attisdropped FROM pg_catalog.pg_attribute
                       UNION ALL SELECT ${migrationOid}::oid, n::name, 'pg_catalog.uuid'::pg_catalog.regtype::oid, false FROM unnest(ARRAY['tenant_id','id']) n`};
    // a transaction in which the attacker made the shadows; the function is then evaluated in that same session as the bootstrap role
    const shadowed = f => rolledBack(admin, async tx => {
        await tx.unsafe(`SET LOCAL SESSION AUTHORIZATION ${ATT}`);
        for (const [v, q] of Object.entries(SHADOWS)) await tx.unsafe(`CREATE TEMP VIEW ${v} AS ${q}`);
        o_owner.push((await tx`SELECT string_agg(c.relname||':'||pg_catalog.pg_get_userbyid(c.relowner), ',' ORDER BY c.relname) AS s
            FROM pg_catalog.pg_class c WHERE c.relnamespace = pg_catalog.pg_my_temp_schema()`)[0].s);
        await tx.unsafe('RESET SESSION AUTHORIZATION');
        return f(tx);
    });
    const o_owner = [];
    const plain = f => rolledBack(admin, f);
    const grantable = tx => refusal(async () => (await tx`SELECT iam.grantable_action_check(gen_random_uuid(), 'GrantAuthority') AS k`)[0].k);
    const admitKind = tx => refusal(async () => { await tx.unsafe(`INSERT INTO aud.evidence_subject_kind (kind, state, verdict_admitted, basis)
        VALUES ('${NOT_TENANT}', 'ADMITTED', false, 'h111 synthetic probe')`);
        return 'ADMITTED'; });
    const defs = async () => Object.fromEntries((await admin`SELECT n.nspname||'.'||p.proname AS f, p.proconfig AS c, p.prosrc AS s,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner, coalesce(p.proacl::text, '') AS acl FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname||'.'||p.proname = ANY(${SEVEN}::text[])`).map(r => [r.f, r]));
    const census = async () => Object.fromEntries((await admin`SELECT p.oid::regprocedure::text AS k, md5(p.prosrc)||'|'||coalesce(p.proconfig::text,'')||'|'||
        pg_catalog.pg_get_userbyid(p.proowner)||'|'||coalesce(p.proacl::text,'')||'|'||p.prosecdef::text||'|'||p.provolatile::text AS v, n.nspname||'.'||p.proname AS f
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'`).map(r => [r.k, [r.v, r.f]]));
    const unqualified = src => CATALOGS.filter(c => new RegExp(`(^|[^\\w."$])${c}\\b(?!\\s*\\()`).test(src.replace(/--[^\n]*/g, '')));

    let before = null, censusBefore = null;
    await test('H111-T01', async (o, ok) => {
        o.ledger = (await admin`SELECT max(sequence)::int AS n FROM foundation.migration`)[0].n;
        ok(o.ledger === 109, 'the database ends at 109 (110 not yet applied)');
        before = await defs(); censusBefore = await census();
        o.config = Object.fromEntries(SEVEN.map(f => [f, before[f]?.c ?? null]));
        ok(SEVEN.every(f => JSON.stringify(before[f]?.c) === JSON.stringify(BEFORE)), 'the seven are pinned search_path=pg_catalog, without pg_temp');
        o.unshadowed = {grantable: await plain(grantable), admit: await plain(admitKind)};
        ok(o.unshadowed.grantable === 'NONMONETARY', 'without a shadow GrantAuthority is grantable (NONMONETARY)');
        ok(o.unshadowed.admit === '23514:evidence_subject_kind_not_a_tenant_table', 'without a shadow a non-tenant kind is refused (23514)');
        o.shadowed = {grantable: await shadowed(grantable), admit: await shadowed(admitKind)};
        o.shadow_owner = o_owner.splice(0);
        ok(o.shadow_owner.length === 2 && o.shadow_owner.every(s => s === `pg_attribute:${ATT},pg_namespace:${ATT},pg_proc:${ATT}`), 'the shadows are the attacker\'s temp views');
        ok(o.shadowed.grantable === '23514:action_not_grantable: handler_missing', 'the defect: the attacker\'s pg_proc shadow is read (handler_missing)');
        ok(o.shadowed.admit === 'ADMITTED', 'the defect: the attacker\'s pg_attribute shadow admits a non-tenant evidence subject kind');
        o.after_rollback = (await admin`SELECT count(*)::int AS n FROM aud.evidence_subject_kind WHERE kind = ${NOT_TENANT}`)[0].n;
        ok(o.after_rollback === 0, 'rolled back: nothing admitted');
    });

    let applied = false;
    await test('H111-T02', async (o, ok) => {
        o.file = M110 ?? 'absent'; ok(!!M110, 'migrations/110_*.sql exists');
        if (!M110 || !before) return;
        const raw = readFileSync(new URL(M110, MIGRATIONS)); o.sha256 = createHash('sha256').update(raw).digest('hex');
        // exactly as tools/migrate.py applies one migration: its bytes, then its ledger row, inside the chain's transaction and lock
        await admin.begin(async tx => { await tx`SELECT pg_advisory_xact_lock(63010, 1)`; await tx.unsafe(raw.toString('utf8'));
            await tx`INSERT INTO foundation.migration(sequence, name, sha256) VALUES (110, ${M110}, ${o.sha256})`; });
        applied = true;
        o.ledger = (await admin`SELECT max(sequence)::int AS n, (SELECT name FROM foundation.migration WHERE sequence = 110) AS m FROM foundation.migration`)[0];
        ok(o.ledger.n === 110 && o.ledger.m === M110, 'the ledger ends at 110');
        const after = await defs(), censusAfter = await census();
        o.changed = [...new Set(Object.keys({...censusBefore, ...censusAfter}).filter(k => censusBefore[k]?.[0] !== censusAfter[k]?.[0])
            .map(k => (censusAfter[k] ?? censusBefore[k])[1]))].sort();
        ok(JSON.stringify(o.changed) === JSON.stringify(SEVEN), 'exactly the seven functions change, no other');
        o.config = Object.fromEntries(SEVEN.map(f => [f, after[f]?.c ?? null]));
        ok(SEVEN.every(f => JSON.stringify(after[f]?.c) === JSON.stringify(AFTER)), 'each is pinned search_path=pg_catalog, pg_temp');
        o.owner_acl_kept = SEVEN.every(f => after[f]?.owner === before[f].owner && after[f]?.acl === before[f].acl);
        ok(o.owner_acl_kept, 'owners and grants kept');
        o.body_equal_unqualified = Object.fromEntries(SEVEN.map(f => [f, after[f]?.s.replace(/pg_catalog\.(pg_\w+)/g, '$1') === before[f].s]));
        ok(Object.values(o.body_equal_unqualified).every(Boolean), 'each body equals its 001..109 body once pg_catalog. is removed from its catalog names');
        o.qualified = Object.fromEntries(SEVEN.map(f => [f, [...new Set(after[f]?.s.match(/pg_catalog\.pg_\w+/g) ?? [])].sort()]));
        ok(JSON.stringify(o.qualified['iam.grantable_action_check']) === JSON.stringify(['pg_catalog.pg_namespace', 'pg_catalog.pg_proc'])
           && JSON.stringify(o.qualified['aud.check_evidence_subject_kind']) === JSON.stringify(['pg_catalog.pg_attribute'])
           && JSON.stringify(o.qualified['pol.capability_reconciliation']) === JSON.stringify(['pg_catalog.pg_namespace', 'pg_catalog.pg_proc']),
           'the three catalog readers name their catalogs pg_catalog.<relation>');
    });

    await test('H111-T03', async (o, ok) => {
        const att = pool(ATT);
        o.role = (await admin`SELECT r.rolcanlogin AS login, r.rolsuper AS su, (SELECT count(*)::int FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) AS memberships
            FROM pg_catalog.pg_roles r WHERE r.rolname = ${ATT}`)[0];
        ok(o.role.login && !o.role.su && o.role.memberships === 0, 'a LOGIN role, not superuser, member of no role');
        o.temp_privilege = (await admin`SELECT has_database_privilege(${ATT}, current_database(), 'TEMP') AS t`)[0].t;
        ok(o.temp_privilege === true, 'it holds TEMP (the database default)');
        o.created = await rolledBack(att, async tx => {
            for (const [v, q] of Object.entries(SHADOWS)) await tx.unsafe(`CREATE TEMP VIEW ${v} AS ${q}`);
            return (await tx`SELECT string_agg(c.relname, ',' ORDER BY c.relname) AS s FROM pg_catalog.pg_class c WHERE c.relnamespace = pg_catalog.pg_my_temp_schema()`)[0].s;
        });
        ok(o.created === 'pg_attribute,pg_namespace,pg_proc', 'in its own session it creates temp views named pg_proc, pg_namespace and pg_attribute');
        o.direct_call = await refusal(async () => (await att`SELECT iam.grantable_action_check(gen_random_uuid(), 'GrantAuthority') AS k`)[0].k);
        ok(o.direct_call.startsWith('42501:'), 'it may not execute the function itself (42501): TEMP is all it holds');
    });

    await test('H111-T04', async (o, ok) => {
        ok(applied, '110 applied');
        o.unshadowed = await plain(grantable);
        o.shadowed = await shadowed(grantable);
        o.shadow_owner = o_owner.splice(0);
        ok(o.unshadowed === 'NONMONETARY', 'without a shadow: NONMONETARY');
        ok(o.shadow_owner.length === 1 && o.shadow_owner[0] === `pg_attribute:${ATT},pg_namespace:${ATT},pg_proc:${ATT}`, 'the attacker\'s shadows exist in that session');
        ok(o.shadowed === 'NONMONETARY', 'with the attacker\'s pg_proc / pg_namespace shadows: NONMONETARY, the shadow is ignored');
    });

    await test('H111-T05', async (o, ok) => {
        ok(applied, '110 applied');
        o.unshadowed = await plain(admitKind);
        o.shadowed = await shadowed(admitKind);
        o.shadow_owner = o_owner.splice(0);
        ok(o.unshadowed === '23514:evidence_subject_kind_not_a_tenant_table', 'without a shadow: refused 23514');
        ok(o.shadow_owner.length === 1 && o.shadow_owner[0] === `pg_attribute:${ATT},pg_namespace:${ATT},pg_proc:${ATT}`, 'the attacker\'s shadows exist in that session');
        ok(o.shadowed === '23514:evidence_subject_kind_not_a_tenant_table', 'with the attacker\'s pg_attribute shadow: still refused 23514, the shadow is ignored');
        o.rows = (await admin`SELECT count(*)::int AS n FROM aud.evidence_subject_kind WHERE kind = ${NOT_TENANT}`)[0].n;
        ok(o.rows === 0, 'nothing admitted');
    });

    await test('H111-T06', async (o, ok) => {
        ok(applied, '110 applied');
        const after = await defs();
        o.unqualified = Object.fromEntries(SEVEN.map(f => [f, after[f] ? unqualified(after[f].s) : ['absent']]));
        ok(SEVEN.every(f => o.unqualified[f].length === 0), 'no catalog relation named unqualified in any of the seven bodies');
        o.before_unqualified = Object.fromEntries(SEVEN.map(f => [f, before ? unqualified(before[f].s) : ['absent']]).filter(([, v]) => v.length));
        ok(JSON.stringify(o.before_unqualified) === JSON.stringify({'aud.check_evidence_subject_kind': ['pg_attribute'],
            'iam.grantable_action_check': ['pg_proc', 'pg_namespace'], 'pol.capability_reconciliation': ['pg_proc', 'pg_namespace']}),
           'the detector is not vacuous: on 001..109 it finds exactly the three catalog readers');
    });
} catch (e) {
    OUT.setup = {status: 'FAIL', observed: {}, failed: ['exception: ' + fmt(e)]};
} finally {
    for (const p of pools.slice(1)) await p.end({timeout: 5}).catch(() => {});   // the attacker's session ends before its role is dropped
    try { if (pools[0]) await pools[0].unsafe(`DROP ROLE IF EXISTS ${ATT}`); } catch (e) { OUT.cleanup = {status: 'FAIL', observed: {}, failed: ['exception: ' + fmt(e)]}; }
    if (pools[0]) await pools[0].end({timeout: 5}).catch(() => {});
    const failed = Object.entries(OUT).filter(([, v]) => v.status !== 'PASS').map(([k]) => k);
    ok = failed.length === 0;
    console.log(JSON.stringify({h111_search_path_postgres: ok ? 'pass' : 'fail', failed, tests: OUT}, null, 1));
}
process.exit(ok ? 0 : 1);
