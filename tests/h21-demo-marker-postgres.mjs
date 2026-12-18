// H-2.1 hosted demo marker (migration 107), fail-first PostgreSQL suite. Design docs/H-2.1_DEMO_MARKER_DESIGN.md section 6 (T01-T15,
// T18-T20; T16, T17, T21, T22 and T23 are release-tooling drills of deploy/release-check.py and the renderers, written in their own unit,
// so their numbers are kept free here; T07b, T09b, T09c, T24, T25 and T26 come from the review rounds on PR #105). CORE10 control H-13.1..H-13.3
// (Q1-Q12) as cut by the Owner's H-13.5 (18 Dec 2026 19:22): the
// revocation (T08) and the operational seal (T18) are not in 107, so those two cases are NOT_RUN with their re-entry; the Worker digest
// overload is not in 107, so no case calls it. SYNTHETIC ONLY: throwaway clusters, synthetic project ref, commit and principals; nothing
// here is a deployment value or a secret.
//
// Three throwaway PostgreSQL clusters, all on the image tests/postgres.py pins:
//   local   the caller's cluster (argv): its bootstrap superuser runs the 039 harness (tests/lib-synthetic-root.mjs) on <database>
//           (T15);
//   A, B    started here, each with the HOSTED shape of the Supabase image: the bootstrap superuser `postgres` is OID 10 and only sets the
//           shape up (and plays the superuser for restores and for T19); the migration owner c10_hosted_owner is NOSUPERUSER CREATEROLE
//           BYPASSRLS, owns the `postgres` database (OID 5, as on every hosted project) and creates the c10 roles itself, so it holds the
//           creator's ADMIN membership (grantor OID 10) exactly as the hosted owner does; it applies the migration chain under the
//           temporary c10_definer grant of deploy/supabase/render_release.py. A is armed by the owner inside a release unit
//           (pg_advisory_xact_lock(63010,1), as render_increment.py takes it); B is a separate initdb (another system_identifier) that
//           receives a dump of armed A.
// The 044 / 046 / 100 writers reach the marker only through sas.live_synthetic_marker() / sas.live_isolation_marker() and the 072 gate,
// so those wrappers (as c10_definer) and the gate (as c10_app_writer) are what the cases observe.
// CLI: node tests/h21-demo-marker-postgres.mjs local <socket-dir> <database> [image]   -> one receipt JSON {h21_demo_marker_postgres, ...}
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import postgres from 'postgres';
import {fmt, refusal, uuid} from './lib-b03.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const [mode, socketDir, database, imageArg] = process.argv.slice(2);
if (mode !== 'local' || !socketDir || !database) throw new Error('usage: local <socket-dir> <database> [image]');
const IMAGE = imageArg || 'postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7';   // tests/postgres.py `image`
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OWNER = 'c10_hosted_owner', REF = 'synthetic-demo-ref', COMMIT = 'c0ffee00'.repeat(5);
const DAY = 86_400_000, sleep = ms => new Promise(r => setTimeout(r, ms));
const code = s => String(s).split(':')[0];
const docker = (args, input) => execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args],
    {input, encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe']});

// ---------------------------------------------------------------- receipt (house style: every test recorded, an exception is a failure)
const OUT = {};
const test = async (id, f) => {
    const obs = {}, fails = [], t0 = Date.now();
    const ok = (c, l) => { if (!c) fails.push(l); };
    try { await f(obs, ok); } catch (e) { fails.push('exception: ' + fmt(e)); }
    OUT[id] = {status: fails.length ? 'FAIL' : 'PASS', ms: Date.now() - t0, observed: obs, ...(fails.length ? {failed: fails} : {})};
};

// A case whose subject is not in 107 (H-13.5): recorded NOT_RUN with its re-entry, never counted as a pass.
const notRun = (id, reentry) => { OUT[id] = {status: 'NOT_RUN', observed: {not_run_reentry: reentry}}; };

// ---------------------------------------------------------------- throwaway hosted-shape clusters
const started = [], pools = [];
const pool = (host, user, db) => { const p = postgres({host, user, database: db, max: 2, onnotice: () => {}}); pools.push(p); return p; };
async function cluster() {
    const dir = mkdtempSync(join(tmpdir(), 'core10-h21-')), sock = join(dir, 'socket');
    mkdirSync(sock);
    const cid = docker(['run', '--pull=never', '--rm', '-d', '--network', 'none', '--mount', `type=bind,src=${sock},dst=/var/run/postgresql`,
        '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE, '-c', 'listen_addresses=']).trim();
    started.push({cid, dir});
    for (let i = 0; ; i++) {
        let ready = false;
        try { docker(['exec', cid, 'pg_isready', '-U', 'postgres']); ready = docker(['exec', cid, 'cat', '/proc/1/comm']).trim() === 'postgres'; } catch {}
        if (ready) break;
        if (i > 240) throw new Error('throwaway PostgreSQL did not start');
        await sleep(250);
    }
    const psql = (sql, {db = 'postgres', user = 'postgres'} = {}) => docker(['exec', '-i', cid, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', db], sql);
    // the hosted owner shape (deploy/release-check.py asserts it on the Supabase image: not superuser, BYPASSRLS, CREATEROLE)
    psql(`CREATE ROLE ${OWNER} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS NOCREATEDB NOREPLICATION; ALTER DATABASE postgres OWNER TO ${OWNER};`);
    psql(['c10_definer', 'c10_app_writer', 'c10_app_reader'].map(r => `CREATE ROLE ${r} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;`).join('\n'),
        {user: OWNER});
    return {cid, sock, psql, dump: db => docker(['exec', cid, 'pg_dump', '-U', 'postgres', db])};
}
const migrateHosted = c => {
    const chain = execFileSync('python3', [join(ROOT, 'tools/migrate.py')], {encoding: 'utf8', maxBuffer: 1 << 30});
    c.psql('GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;', {user: OWNER});   // render_release.py: this unit only
    c.psql(chain, {user: OWNER});
    c.psql('REVOKE c10_definer FROM CURRENT_USER;', {user: OWNER});
};

// ---------------------------------------------------------------- probes over a (owner, superuser) pair of pools
// Every owner probe of the marker, and every c10_definer probe through sas (round 3, S1), also evaluates the COMPOSED reference (the
// c1f40c7 body: 039 branch OR hosted_provisioner_oid() AND live_demo_binding()) from the same role, so the flattened hosted branch of 107
// (review S2) is checked against it in every state the cases create. c10_definer has no USAGE on schema foundation (by design), so its
// reference runs in a transaction that grants it USAGE and is always rolled back.
const EQUIV = {n: 0, definer_n: 0, mismatches: []};
const REFERENCE = `SELECT m.id FROM foundation.synthetic_isolation_marker m WHERE m.database_oid=(SELECT d.oid FROM pg_database d WHERE d.datname=current_database())
    AND (m.provisioner_oid=foundation.synthetic_provisioner_oid() OR (m.provisioner_oid=foundation.hosted_provisioner_oid() AND foundation.live_demo_binding(m.id) IS NOT NULL))`;
const probes = (own, su) => {
    const asRole = (role, f) => su.begin(async tx => { await tx.unsafe(`SET LOCAL ROLE ${role}`); return f(tx); });
    const unit = f => own.begin(async tx => { await tx`SELECT pg_advisory_xact_lock(63010, 1)`; return f(tx); });
    return {
        asRole, unit,
        live: async () => {
            const [r] = await own.unsafe(`SELECT foundation.live_synthetic_marker() AS m, (${REFERENCE}) AS ref`);
            EQUIV.n++; if (r.m !== r.ref) EQUIV.mismatches.push({view: 'owner', ...r});
            return r.m;
        },
        definerLive: async () => {
            const r = await asRole('c10_definer', async tx => (await tx`SELECT sas.live_synthetic_marker() AS a, sas.live_isolation_marker() AS b`)[0]);
            const ref = await su.begin(async tx => {
                await tx.unsafe('GRANT USAGE ON SCHEMA foundation TO c10_definer'); await tx.unsafe('SET LOCAL ROLE c10_definer');
                const [x] = await tx.unsafe(`SELECT (${REFERENCE}) AS ref`);
                throw Object.assign(new Error('rollback'), {ref: x.ref});
            }).catch(e => { if (e.message === 'rollback') return e.ref; throw e; });
            EQUIV.definer_n++; if (r.a !== ref) EQUIV.mismatches.push({view: 'c10_definer', m: r.a, ref});
            return r;
        },
        gate: () => refusal(() => asRole('c10_app_writer', async tx => (await tx`SELECT api.ui_require_demo_environment() AS g`)[0].g)),
        status: () => asRole('c10_app_reader', async tx => (await tx`SELECT api.demo_environment_status() AS s`)[0].s),
        arm: (until, ref = REF, commit = COMMIT) => unit(async tx => (await tx`SELECT foundation.arm_demo_environment(${ref}, ${commit}, ${until}) AS d`)[0].d),
        latest: async () => (await own`SELECT id, epoch, binding_digest, database_oid::text AS database_oid, provisioner_oid::text AS provisioner_oid,
            system_identifier::text AS system_identifier FROM foundation.demo_environment_binding ORDER BY epoch DESC LIMIT 1`)[0],
        census: async () => (await own`SELECT (SELECT count(*) FROM foundation.synthetic_isolation_marker)::int AS marker,
            (SELECT count(*) FROM foundation.demo_environment_binding)::int AS binding,
            EXISTS (SELECT FROM pg_roles WHERE rolname='c10_synthetic_provisioner') AS provisioner_role`)[0],
        identity: async () => (await su`SELECT (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid,
            (SELECT oid::text FROM pg_roles WHERE rolname='c10_synthetic_provisioner') AS provisioner_oid,
            (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier`)[0]};
};
const HELD = '55000:HELD: ENVIRONMENT_NOT_DEMO: this database is not a verified DEMO environment';
const later = days => new Date(Date.now() + days * DAY);
const soon = () => new Date(Date.now() + 5000);   // a short end date (review N3: 5 s, then wait on the SERVER clock, never a guessed sleep)
const waitPast = async (sql, until) => {
    for (let i = 0; i < 300; i++) {
        if ((await sql`SELECT clock_timestamp() > ${until}::timestamptz AS p`)[0].p) return;
        await sleep(100);
    }
    throw new Error('the server clock did not pass valid_until');
};
// binding_digest recomputed outside the database (review N1): sha256 (lowercase hex) of the UTF-8 jsonb text output of the ten fields;
// jsonb orders keys by length, then bytewise, and prints {"k": v, "k": v} (": " and ", "); uuids, OIDs, system_identifier, the claims
// and both times are JSON strings (system_identifier null when not stamped), epoch a JSON number; times are UTC YYYY-MM-DDTHH:MI:SS.ffffffZ.
const utcMicros = t => { const [d, h] = t.split(' '); const [hms, frac = ''] = h.split('.'); return `${d}T${hms}.${frac.padEnd(6, '0')}Z`; };
const canonicalDigest = r => {
    const o = {id: r.id, marker_id: r.marker_id, epoch: r.epoch, database_oid: r.database_oid, provisioner_oid: r.provisioner_oid,
               system_identifier: r.system_identifier, project_ref_claim: r.project_ref_claim, deployment_commit: r.deployment_commit,
               valid_until: utcMicros(r.valid_until_utc), created_at: utcMicros(r.created_at_utc)};
    const keys = Object.keys(o).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
    const text = '{' + keys.map(k => JSON.stringify(k) + ': ' + JSON.stringify(o[k])).join(', ') + '}';
    return {text, digest: createHash('sha256').update(text, 'utf8').digest('hex')};
};

try {
    // ---------------------------------------------------------------- set-up: A (hosted, migrated)
    const A = await cluster();
    const pendingB = cluster();   // B (another initdb) boots while A migrates (CI time, round 3); awaited before T06
    pendingB.catch(() => {});
    migrateHosted(A);
    const ao = pool(A.sock, OWNER, 'postgres'), asu = pool(A.sock, 'postgres', 'postgres');
    const a = probes(ao, asu);
    let marker = null, rootId = null, armedDump = null;
    // ONE short epoch (5 s) serves T20, T10 and T09 (CI time, round 3): T20 arms it over the long epoch, records every before / after fact
    // around a single wait on the server clock, and re-arms; T10 and T09 assert their facts from this record.
    let SHORT = null;

    await test('H21-T01', async (o, ok) => {   // fresh_ledger_has_no_marker
        o.ledger = (await ao`SELECT count(*)::int AS n, max(name) AS last FROM foundation.migration`)[0];
        o.census = await a.census(); o.live = await a.live(); o.gate = await a.gate(); o.status = await a.status();
        ok(o.census.marker === 0 && o.census.binding === 0 && !o.census.provisioner_role, 'nothing armed by the chain');
        ok(o.live === null && o.gate === HELD, 'not live, gate HELD');
        ok(o.status?.live === false && o.status.epoch === null && Object.keys(o.status).sort().join() === 'binding_digest,epoch,live,valid_until', 'status: not live, four fields');
    });

    await test('H21-T02', async (o, ok) => {   // hosted_owner_cannot_pass_039_shape
        await ao.unsafe('CREATE ROLE c10_synthetic_provisioner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION');
        o.membership = await ao`SELECT member::regrole::text AS member, grantor::int AS grantor, admin_option, inherit_option, set_option
            FROM pg_auth_members WHERE roleid='c10_synthetic_provisioner'::regrole`;
        const [r] = await ao`SELECT foundation.synthetic_provisioner_oid()::text AS strict, foundation.hosted_provisioner_oid()::text AS hosted,
            (SELECT oid::text FROM pg_roles WHERE rolname='c10_synthetic_provisioner') AS role`;
        Object.assign(o, r);
        const ins = sql => sql`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${uuid()},0,0,${'a'.repeat(64)},now())`;
        o.owner_insert = await refusal(() => ins(ao));
        o.owner_insert_in_unit = await refusal(() => a.unit(ins));
        o.census = await a.census();
        ok(o.membership.length === 1 && o.membership[0].member === OWNER && o.membership[0].grantor === 10 && o.membership[0].admin_option
           && !o.membership[0].inherit_option && !o.membership[0].set_option, 'PostgreSQL records exactly the creator ADMIN row, grantor OID 10 (limit 1)');
        ok(o.strict === null, 'the 039 strict shape refuses the hosted-made role');
        ok(o.hosted !== null && o.hosted === o.role, 'the 107 hosted shape accepts it (Q1)');
        ok(code(o.owner_insert) === '42501' && code(o.owner_insert_in_unit) === '42501', 'a plain owner INSERT gets 42501 (release fact marker_by_migration_owner)');
        ok(o.census.marker === 0, 'no marker');
    });

    await test('H21-T12', async (o, ok) => {   // claims_are_not_proof
        const forge = async (tx, lock) => {
            if (lock) await tx`SELECT pg_advisory_xact_lock(63010, 1)`;
            await tx`SELECT set_config('core10.allow_synthetic_trust', 'on', true), set_config('core10.demo_environment_write', 'arm:'||txid_current(), true)`;
        };
        const rollback = f => ao.begin(async tx => { const r = await f(tx); throw Object.assign(new Error('rollback'), {r}); }).catch(e => e.r ?? fmt(e));
        o.forged_token_no_lock = await rollback(async tx => { await forge(tx, false); return refusal(() => tx`INSERT INTO foundation.synthetic_isolation_marker
            (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${uuid()},0,0,${'a'.repeat(64)},now())`); });
        o.forged_binding = await rollback(async tx => { await forge(tx, true); return refusal(() => tx`INSERT INTO foundation.demo_environment_binding
            (id,marker_id,epoch,database_oid,provisioner_oid,project_ref_claim,deployment_commit,valid_until,created_at,binding_digest)
            VALUES (${uuid()},${uuid()},1,5,1,${REF},${COMMIT},${later(1)},now(),${'b'.repeat(64)})`); });
        // disclosed limit (c): the owner who forges BOTH accident guards can write a marker row, but with no binding it is not live
        o.both_guards_forged = await rollback(async tx => { await forge(tx, true);
            await tx`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${uuid()},0,0,${'a'.repeat(64)},now())`;
            return {live: (await tx`SELECT foundation.live_synthetic_marker() AS m`)[0].m}; });
        o.gate = await a.gate();
        o.live = await a.live(); o.census = await a.census();
        ok(code(o.forged_token_no_lock) === '42501', 'a forged token without the release lock: 42501');
        ok(code(o.forged_binding) === '42501', 'a forged binding: 42501');
        ok(o.both_guards_forged?.live === null, 'flag + forged token + lock, no binding: not live');
        ok(o.gate === HELD && o.live === null && o.census.marker === 0 && o.census.binding === 0, 'nothing kept; gate HELD');
    });

    await test('H21-T13', async (o, ok) => {   // arm_outside_release_unit_refused (+ Q4 bounds and formats)
        o.no_lock = await refusal(() => ao`SELECT foundation.arm_demo_environment(${REF}, ${COMMIT}, ${later(30)})`);
        o.not_owner = await refusal(() => asu.begin(async tx => { await tx`SELECT pg_advisory_xact_lock(63010, 1)`; return tx`SELECT foundation.arm_demo_environment(${REF}, ${COMMIT}, ${later(30)})`; }));
        o.valid_until_past = await refusal(() => a.arm(new Date(Date.now() - 1000)));
        o.valid_until_91_days = await refusal(() => a.arm(later(91)));
        o.bad_commit = await refusal(() => a.arm(later(30), REF, 'not-a-commit'));
        o.bad_ref = await refusal(() => a.arm(later(30), 'X', COMMIT));
        o.census = await a.census(); o.live = await a.live();
        ok(code(o.no_lock) === '55000', 'no release lock: refused');
        ok(code(o.not_owner) === '42501', 'not the marker owner: refused');
        ok(['valid_until_past', 'valid_until_91_days', 'bad_commit', 'bad_ref'].every(k => code(o[k]) === '22023'), 'Q4 / format refusals 22023');
        ok(o.census.marker === 0 && o.census.binding === 0 && o.live === null, 'nothing written');
    });

    await test('H21-T03', async (o, ok) => {   // armed_unit_makes_marker_live
        o.digest = await a.arm(later(30));
        o.census = await a.census(); marker = o.marker = await a.live(); o.binding = await a.latest(); o.identity = await a.identity();
        o.definer = await a.definerLive(); o.gate = await a.gate(); o.status = await a.status();
        o.provisioner_shape = (await ao`SELECT count(*)::int AS rows FROM pg_auth_members WHERE roleid='c10_synthetic_provisioner'::regrole`)[0].rows;
        ok(o.census.marker === 1 && o.census.binding === 1 && o.binding.epoch === 1 && o.binding.binding_digest === o.digest, 'one marker, binding epoch 1');
        ok(marker !== null && o.definer.a === marker && o.definer.b === marker, 'live for the owner and through the 044 / 046 wrappers as c10_definer');
        ok(o.binding.database_oid === '5' && o.binding.database_oid === o.identity.database_oid && o.binding.provisioner_oid === o.identity.provisioner_oid
           && o.binding.system_identifier !== null && o.binding.system_identifier === o.identity.system_identifier, 'server-stamped identity (database OID 5, role OID, system_identifier)');
        ok(o.gate === 'DEMO', 'the 072 gate answers DEMO');
        ok(o.status?.live === true && o.status.epoch === 1 && o.status.binding_digest === o.digest && typeof o.status.valid_until === 'string'
           && Object.keys(o.status).length === 4, 'status: live, epoch, digest, end date; no raw identity');
        ok(o.provisioner_shape === 1, 'the provisioner keeps exactly its one ADMIN row');
    });

    await test('H21-T20', async (o, ok) => {   // armed_db_classifies_all_new_roots_synthetic
        const [p, w] = [uuid(), uuid()]; rootId = uuid();
        for (const [id, n] of [[p, 'root'], [w, 'witness']]) await ao`INSERT INTO iam.principal VALUES (${id},1,now(),now(),${'synthetic-' + n + '-' + id.slice(0, 8)},'ACTIVE')`;
        await ao`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,effective_at,valid_until)
            VALUES (${rootId},${p},${'a'.repeat(64)},${w},${'b'.repeat(64)},${'synthetic-h21-' + rootId},'ESTABLISH',${new Date(Date.now() - DAY)},NULL)`;
        const usable = () => a.asRole('c10_definer', async tx => (await tx`SELECT sas.trust_row_usable(${rootId}, 'ROOT') AS u`)[0].u);
        o.classified = (await ao`SELECT isolation_marker_id AS m FROM sas.trust_isolation_class WHERE record_id=${rootId}`)[0]?.m;
        o.usable_armed = await usable();
        const S = SHORT = {};
        S.old = await a.latest();
        S.old_still_valid = (await ao`SELECT valid_until > clock_timestamp() + interval '1 day' AS v FROM foundation.demo_environment_binding WHERE id=${S.old.id}`)[0].v;
        const until = soon(); S.digest = await a.arm(until);   // a new epoch that ends in 5 s (no revocation in 107: H-13.5)
        S.cur = await a.latest(); S.live_before = await a.live();
        await waitPast(ao, until);
        S.live_after = await a.live(); S.gate_after = await a.gate(); S.status_after = await a.status();
        o.usable_ended = await usable(); o.live_ended = S.live_after;
        o.rearmed_digest = S.rearm = await a.arm(later(30));
        o.usable_rearmed = await usable(); S.live_rearmed = await a.live();
        ok(o.classified === marker, 'the root ceremony is classified under the hosted marker');
        ok(o.usable_armed === true && o.usable_ended === false && o.live_ended === null, 'it dies with the binding');
        ok(o.usable_rearmed === true, 'a new epoch of the same marker revives it (the marker identity is unchanged)');
    });

    await test('H21-T10', async (o, ok) => {   // stale_epoch_refused: only the highest epoch counts (the shared short epoch of T20)
        const S = SHORT, old = S.old, cur = S.cur;
        o.old_still_valid = S.old_still_valid; o.new_digest = S.digest;
        o.epochs = [old.epoch, cur.epoch]; o.live_new = S.live_before;
        o.live_after = S.live_after; o.gate_after = S.gate_after; o.status = S.status_after; o.rearm = S.rearm;
        ok(cur.epoch === old.epoch + 1 && cur.binding_digest === o.new_digest && o.live_new === marker, 'epoch + 1, live');
        ok(o.old_still_valid === true && o.live_after === null && o.gate_after === HELD, 'the newest epoch ended: not live, although the older epoch is still within its end date');
        ok(o.status?.live === false && o.status.epoch === cur.epoch && o.status.binding_digest === o.new_digest, 'status names the newest epoch');
        ok(S.live_rearmed === marker && (await a.live()) === marker, 're-armed for the next cases');
    });

    armedDump = A.dump('postgres');

    await test('H21-T05', async (o, ok) => {   // same_cluster_other_database_not_live
        A.psql('CREATE DATABASE h21_copy;');
        A.psql(armedDump, {db: 'h21_copy'});
        const c = probes(pool(A.sock, OWNER, 'h21_copy'), pool(A.sock, 'postgres', 'h21_copy'));
        o.census = await c.census(); o.live = await c.live(); o.gate = await c.gate(); o.binding = await c.latest(); o.identity = await c.identity();
        ok(o.census.marker === 1 && o.census.binding > 0, 'the copy carries the marker and the bindings');
        ok(o.identity.database_oid !== o.binding.database_oid && o.identity.provisioner_oid === o.binding.provisioner_oid, 'only the database OID differs');
        ok(o.live === null && o.gate === HELD, 'not live, gate HELD');
    });

    const B = await pendingB;
    const bo = pool(B.sock, OWNER, 'postgres'), bsu = pool(B.sock, 'postgres', 'postgres');
    const b = probes(bo, bsu);
    await test('H21-T06', async (o, ok) => {   // restore_without_role_not_live
        B.psql(armedDump);
        o.census = await b.census(); o.live = await b.live(); o.gate = await b.gate(); o.definer = await b.definerLive();
        ok(o.census.marker === 1 && !o.census.provisioner_role, 'the restore carries the marker row but no provisioner role');
        ok(o.live === null && o.gate === HELD && o.definer.a === null && o.definer.b === null, 'not live, gate HELD');
    });

    await test('H21-T04', async (o, ok) => {   // binding_X_not_live_under_identity_Y
        const x = await a.latest();
        const m = (bd, bp, bs, id, ip, is) => ao`SELECT foundation.demo_binding_matches(${bd}::oid, ${bp}::oid, ${bs}::bigint, ${id}::oid, ${ip}::oid, ${is}::bigint) AS r`.then(r => r[0].r);
        const X = [x.database_oid, x.provisioner_oid, x.system_identifier];
        o.pure = {same: await m(...X, ...X), other_system_identifier: await m(...X, X[0], X[1], '1'), other_database_oid: await m(...X, '6', X[1], X[2]),
                  other_provisioner_oid: await m(...X, X[0], '1', X[2]), identity_unreadable: await m(...X, X[0], X[1], null),
                  armed_unreadable_q2: await m(X[0], X[1], null, ...X), binding_without_database_oid: await m(null, X[1], X[2], ...X)};
        // real: a dump of armed A restored into B (another initdb), the hosted-shaped provisioner re-created there
        await bo.unsafe('CREATE ROLE c10_synthetic_provisioner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION');
        const y = await b.identity();
        o.real = {hosted_shape: (await bo`SELECT foundation.hosted_provisioner_oid()::text AS h`)[0].h !== null, same_database_oid: y.database_oid === x.database_oid,
                  same_provisioner_oid: y.provisioner_oid === x.provisioner_oid, other_system_identifier: y.system_identifier !== x.system_identifier,
                  live: await b.live(), gate: await b.gate(), definer: await b.definerLive(), status_live: (await b.status())?.live};
        ok(o.pure.same === true && o.pure.armed_unreadable_q2 === true, 'X matches X; a binding armed unreadable rests on the OIDs (Q2 fallback)');
        ok(['other_system_identifier', 'other_database_oid', 'other_provisioner_oid', 'identity_unreadable', 'binding_without_database_oid'].every(k => o.pure[k] === false), 'false for every Y != X');
        ok(o.real.hosted_shape && o.real.same_database_oid && o.real.other_system_identifier, 'B: the role has the hosted shape, database OID 5 as A, another system_identifier');
        ok(o.real.live === null && o.real.gate === HELD && o.real.definer.a === null && o.real.definer.b === null && o.real.status_live === false, 'not live in B');
    });

    await test('H21-T07', async (o, ok) => {   // shape_drift_kills_marker
        o.armed_before = await a.live();
        ok(marker !== null && o.armed_before === marker, 'armed and live before any drift (no vacuous pass)');
        await ao.unsafe('CREATE ROLE c10_h21_other NOLOGIN');
        const drifts = {
            login: ['ALTER ROLE c10_synthetic_provisioner LOGIN', 'ALTER ROLE c10_synthetic_provisioner NOLOGIN'],
            bypassrls: ['ALTER ROLE c10_synthetic_provisioner BYPASSRLS', 'ALTER ROLE c10_synthetic_provisioner NOBYPASSRLS'],
            owner_set_membership: [`GRANT c10_synthetic_provisioner TO ${OWNER} WITH INHERIT FALSE, SET TRUE`, `REVOKE c10_synthetic_provisioner FROM ${OWNER}`],
            owner_inherit_membership: [`GRANT c10_synthetic_provisioner TO ${OWNER} WITH INHERIT TRUE, SET FALSE`, `REVOKE c10_synthetic_provisioner FROM ${OWNER}`],
            member_of_another_role: ['GRANT c10_h21_other TO c10_synthetic_provisioner', 'REVOKE c10_h21_other FROM c10_synthetic_provisioner'],
            second_admin_member: ['GRANT c10_synthetic_provisioner TO c10_h21_other WITH ADMIN TRUE', 'REVOKE c10_synthetic_provisioner FROM c10_h21_other']};
        for (const [k, [drift, undo]] of Object.entries(drifts)) {
            await ao.unsafe(drift);
            const drifted = await a.live(), gate = await a.gate();
            await ao.unsafe(undo);
            o[k] = {drifted, gate, restored: await a.live()};
            ok(drifted === null && gate === HELD, k + ': not live while drifted');
            ok(o[k].restored === marker, k + ': live again once the exact shape is back');
        }
    });

    await test('H21-T19', async (o, ok) => {   // identity_unreadable_fails_closed (+ the Q2 fallback)
        await asu.unsafe('REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM PUBLIC');
        o.unreadable = {owner: await refusal(async () => String((await ao`SELECT foundation.live_synthetic_marker() AS m`)[0].m)),
                        definer: await a.definerLive(), gate: await a.gate(), status_live: (await a.status())?.live,
                        identity: (await ao`SELECT system_identifier FROM foundation.demo_environment_identity()`)[0].system_identifier};
        o.fallback_digest = await a.arm(later(30));
        o.fallback = {binding_system_identifier: (await a.latest()).system_identifier, live: await a.live(), gate: await a.gate()};
        await asu.unsafe('GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO PUBLIC');
        o.readable_again = {live: await a.live()};
        o.rearm_digest = await a.arm(later(30));
        o.readable_again.binding_system_identifier = (await a.latest()).system_identifier;
        ok(o.unreadable.owner === 'null' && o.unreadable.definer.a === null && o.unreadable.gate === HELD && o.unreadable.status_live === false
           && o.unreadable.identity === null, 'a binding with a system_identifier is not live while it is unreadable (NULL, not an error); gate HELD');
        ok(o.fallback.binding_system_identifier === null && o.fallback.live === marker && o.fallback.gate === 'DEMO', 'Q2 fallback: armed while unreadable, the binding rests on the OIDs');
        ok(o.readable_again.live === marker && o.readable_again.binding_system_identifier !== null, 'readable again: a new epoch stamps it');
    });

    notRun('H21-T08', ['H-13.5 (Owner 2026-12-18 19:22): revocation is not in 107; this case re-enters with the revocation unit']);   // revoked_binding_not_live

    await test('H21-T09', async (o, ok) => {   // expired_binding_not_live (the shared short epoch of T20)
        const S = SHORT;
        o.digest = S.digest; o.live_before = S.live_before;
        o.live_after = S.live_after; o.gate = S.gate_after; o.status_live = S.status_after?.live; o.rearm = S.rearm;
        ok(o.live_before === marker, 'live before valid_until');
        ok(o.live_after === null && o.gate === HELD && o.status_live === false, 'not live after valid_until');
        ok(S.live_rearmed === marker && (await a.live()) === marker, 're-armed for the next cases');
    });

    await test('H21-T09b', async (o, ok) => {   // identity_readable_by_owner_only: stamped only what c10_definer can read (L-1)
        // hosted shape: the owner may execute pg_control_system() (e.g. through pg_monitor) while c10_definer, who evaluates every api
        // read and the 072 gate, may not. The binding must then rest on the OIDs (system_identifier NULL), or the preview stays HELD.
        await asu.unsafe(`REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM PUBLIC; GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO ${OWNER}`);
        try {
            o.digest = await a.arm(later(30));
            o.binding_system_identifier = (await a.latest()).system_identifier;
            o.live_owner = await a.live(); o.definer = await a.definerLive(); o.gate = await a.gate(); o.status = await a.status();
        } finally {
            await asu.unsafe(`REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM ${OWNER}; GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO PUBLIC`);
        }
        ok(o.binding_system_identifier === null, 'the binding carries no system_identifier the definer cannot read');
        ok(o.live_owner === marker && o.definer.a === marker && o.gate === 'DEMO', 'live for the owner AND through c10_definer; the 072 gate answers DEMO');
        ok(o.status?.live === true && o.status.binding_digest === o.digest, 'status (as c10_definer): live, this epoch');
        o.rearm = await a.arm(later(30));
        o.rearmed_system_identifier = (await a.latest()).system_identifier;
        ok((await a.live()) === marker && o.rearmed_system_identifier !== null, 're-armed with the grants restored: system_identifier stamped again');
    });

    await test('H21-T09c', async (o, ok) => {   // identity_readable_by_definer_only: every view goes NULL together (round 2, S1)
        // the converse of T09b: armed with system_identifier stamped, then pg_control_system() is executable by c10_definer but NOT by the
        // marker owner. The owner must not see "not live" while the console (c10_definer, the 072 gate) sees DEMO: owner-context writes
        // would then be classified OPERATIONAL in a database the console treats as DEMO. Both must see the same answer.
        o.digest = await a.arm(later(30));
        o.binding_system_identifier = (await a.latest()).system_identifier;
        await asu.unsafe(`REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM PUBLIC; GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO c10_definer`);
        try {
            o.stamped = {live_owner: await a.live(), definer: await a.definerLive(), gate: await a.gate(), status_live: (await a.status())?.live,
                         identity_owner: (await ao`SELECT system_identifier::text AS s FROM foundation.demo_environment_identity()`)[0].s};
            o.rearm_digest = await a.arm(later(30));
            o.rearmed = {binding_system_identifier: (await a.latest()).system_identifier, live_owner: await a.live(), definer: await a.definerLive(),
                         gate: await a.gate(), status: await a.status()};
        } finally {
            await asu.unsafe(`REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM c10_definer; GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO PUBLIC`);
        }
        ok(o.binding_system_identifier !== null, 'armed with the system_identifier stamped (no vacuous pass)');
        ok(o.stamped.live_owner === null && o.stamped.definer.a === null && o.stamped.definer.b === null && o.stamped.gate === HELD
           && o.stamped.status_live === false, 'owner and c10_definer agree: not live (fail closed), the 072 gate HELD');
        ok(o.stamped.identity_owner === null, 'the owner reads no system_identifier (it may not execute pg_control_system())');
        ok(o.rearmed.binding_system_identifier === null && o.rearmed.live_owner === marker && o.rearmed.definer.a === marker && o.rearmed.gate === 'DEMO'
           && o.rearmed.status?.live === true && o.rearmed.status.binding_digest === o.rearm_digest, 're-armed in that state: the binding rests on the OIDs, live for both');
        o.restored_digest = await a.arm(later(30));
        o.restored_system_identifier = (await a.latest()).system_identifier;
        ok((await a.live()) === marker && o.restored_system_identifier !== null, 'grants restored and re-armed: system_identifier stamped again');
    });

    await test('H21-T26', async (o, ok) => {   // temp_schema_shadowing_cannot_fake_live (round 3, M1)
        // A non-owner LOGIN role with TEMP (the database default) shadows the catalogs 107 reads (pg_auth_members, pg_roles, pg_class,
        // pg_namespace) with temp views. A function whose search_path is `pg_catalog` alone searches pg_temp FIRST for relations, so in three
        // states that must be HELD the shadows would make the marker live. Each state is checked HELD without the shadows first (no vacuous
        // pass), then with them: api.demo_environment_status() and the 072 gate as the attacker, sas.live_synthetic_marker() as c10_definer
        // in a session with the same shadows.
        await asu.unsafe(`CREATE ROLE c10_h21_attacker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE c10_app_reader, c10_app_writer`);
        const att = pool(A.sock, 'c10_h21_attacker', 'postgres');
        const oidOf = async n => (await asu`SELECT oid::text AS o FROM pg_roles WHERE rolname=${n}`)[0].o;   // a stored view takes no regrole constant
        const [prov, writer, definer] = [await oidOf('c10_synthetic_provisioner'), await oidOf('c10_app_writer'), await oidOf('c10_definer')];
        const pass = {pg_auth_members: 'SELECT * FROM pg_catalog.pg_auth_members', pg_roles: 'SELECT * FROM pg_catalog.pg_roles',
                      pg_class: 'SELECT * FROM pg_catalog.pg_class', pg_namespace: 'SELECT * FROM pg_catalog.pg_namespace'};
        const views = shadow => Object.entries({...pass, ...shadow}).map(([v, q]) => `CREATE TEMP VIEW ${v} AS ${q}; GRANT SELECT ON ${v} TO PUBLIC;`).join('\n');
        const rolledBack = (sql, f) => sql.begin(async tx => { const r = await f(tx); throw Object.assign(new Error('rollback'), {r}); })
            .catch(e => { if (e.message === 'rollback') return e.r; throw e; });
        const observe = shadow => ({
            attacker: () => rolledBack(att, async tx => {
                if (shadow) await tx.unsafe(views(shadow));
                const status = (await tx`SELECT api.demo_environment_status() AS s`)[0].s;
                const gate = await refusal(() => tx.savepoint(async sp => (await sp`SELECT api.ui_require_demo_environment() AS g`)[0].g));
                return {status_live: status?.live, gate};
            }),
            definer: () => rolledBack(asu, async tx => {
                if (shadow) await tx.unsafe(views(shadow));
                await tx.unsafe('SET LOCAL ROLE c10_definer');
                return (await tx`SELECT sas.live_synthetic_marker() AS a`)[0].a;
            })});
        const held = r => r.attacker.status_live === false && r.attacker.gate === HELD && r.definer === null;
        const states = {
            extra_member: {break: 'GRANT c10_synthetic_provisioner TO c10_app_writer', undo: 'REVOKE c10_synthetic_provisioner FROM c10_app_writer',
                           shadow: {pg_auth_members: `SELECT * FROM pg_catalog.pg_auth_members WHERE member <> ${writer}::oid`}},
            login_drift: {break: 'ALTER ROLE c10_synthetic_provisioner LOGIN', undo: 'ALTER ROLE c10_synthetic_provisioner NOLOGIN',
                          shadow: {pg_roles: `SELECT r.rolname, r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb,
                              (r.rolcanlogin AND r.rolname <> 'c10_synthetic_provisioner') AS rolcanlogin, r.rolreplication, r.rolbypassrls, r.oid FROM pg_catalog.pg_roles r`}},
            identifier_definer_only: {
                break: 'REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM PUBLIC; GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO c10_definer',
                undo: 'REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM c10_definer; GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO PUBLIC',
                // the marker table "owned" by c10_definer (who may read pg_control_system), and the provisioner's ADMIN row rewritten to match
                shadow: {pg_class: `SELECT c.oid, c.relname, c.relnamespace, c.relkind, CASE WHEN c.relname='synthetic_isolation_marker' THEN ${definer}::oid ELSE c.relowner END AS relowner FROM pg_catalog.pg_class c`,
                         pg_auth_members: `SELECT m.oid, m.roleid, CASE WHEN m.roleid=${prov}::oid THEN ${definer}::oid ELSE m.member END AS member, m.grantor, m.admin_option, m.inherit_option, m.set_option FROM pg_catalog.pg_auth_members m`}}};
        o.armed_with_identifier = (await a.latest()).system_identifier !== null && (await a.live()) === marker;
        ok(o.armed_with_identifier, 'armed, live, system_identifier stamped (no vacuous pass)');
        for (const [k, st] of Object.entries(states)) {
            await asu.unsafe(st.break);
            try {
                const plain = observe(null), shadowed = observe(st.shadow);
                o[k] = {plain: {attacker: await plain.attacker(), definer: await plain.definer()},
                        shadowed: {attacker: await shadowed.attacker(), definer: await shadowed.definer()}};
            } finally { await asu.unsafe(st.undo); }
            ok(held(o[k].plain), k + ': HELD without shadows (the state is a real refusal)');
            ok(held(o[k].shadowed), k + ': still HELD with temp-schema shadows of pg_auth_members, pg_roles, pg_class, pg_namespace');
        }
        await att.end({timeout: 5});
        await asu.unsafe('DROP ROLE c10_h21_attacker');
        o.restored = await a.live();
        ok(o.restored === marker, 'every state undone: live again');
    });

    await test('H21-T14', async (o, ok) => {   // marker_and_binding_immutable
        o.marker = {update: await refusal(() => ao`UPDATE foundation.synthetic_isolation_marker SET purpose_digest=purpose_digest`),
                    delete: await refusal(() => ao`DELETE FROM foundation.synthetic_isolation_marker`),
                    truncate: await refusal(() => ao`TRUNCATE foundation.synthetic_isolation_marker CASCADE`)};
        o.binding = {update: await refusal(() => ao`UPDATE foundation.demo_environment_binding SET epoch=epoch`),
                     delete: await refusal(() => ao`DELETE FROM foundation.demo_environment_binding`),
                     truncate: await refusal(() => ao`TRUNCATE foundation.demo_environment_binding CASCADE`)};
        o.second_marker = await refusal(() => a.unit(async tx => {
            await tx`SELECT set_config('core10.demo_environment_write', 'arm:'||txid_current(), true)`;
            return tx`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${uuid()},0,0,${'a'.repeat(64)},now())`; }));
        const ownerBinding = tx => tx`INSERT INTO foundation.demo_environment_binding (id,marker_id,epoch,database_oid,provisioner_oid,project_ref_claim,deployment_commit,valid_until,created_at,binding_digest)
            VALUES (${uuid()},${marker},1,0,0,${REF},${COMMIT},${later(30)},now(),${'0'.repeat(64)})`;
        const before = await a.census();
        o.owner_binding_in_unit_no_token = await refusal(() => a.unit(ownerBinding));
        o.owner_binding_token_no_lock = await refusal(() => ao.begin(async tx => {
            await tx`SELECT set_config('core10.demo_environment_write', 'arm:'||txid_current(), true)`; return ownerBinding(tx); }));
        o.owner_binding_written = (await a.census()).binding - before.binding;
        o.arm_reuses_marker = await a.arm(later(30)).then(async () => (await a.census()).marker);
        ok([...Object.values(o.marker), ...Object.values(o.binding)].every(v => code(v) === '23514'), 'UPDATE / DELETE / TRUNCATE refused');
        ok(code(o.second_marker) === '23505' && o.arm_reuses_marker === 1, 'one marker only');
        ok(code(o.owner_binding_in_unit_no_token) === '42501' && code(o.owner_binding_token_no_lock) === '42501' && o.owner_binding_written === 0,
           'the owner cannot append a binding for the REAL marker outside arm (release lock without token, token without lock): 42501');
        ok((await a.live()) === marker, 'still live');
    });

    await test('H21-T11', async (o, ok) => {   // runtime_roles_cannot_arm
        await asu.unsafe("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='c10_runtime') THEN CREATE ROLE c10_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer; END IF; END $$");
        const before = await a.census();
        for (const role of ['c10_runtime', 'c10_app_writer', 'c10_app_reader', 'c10_definer']) {
            const in_ = f => refusal(() => a.asRole(role, async tx => { await tx`SELECT pg_advisory_xact_lock(63010, 1)`; return f(tx); }));
            o[role] = {
                arm: await in_(tx => tx`SELECT foundation.arm_demo_environment(${REF}, ${COMMIT}, ${later(30)})`),
                insert_binding: await in_(tx => tx`INSERT INTO foundation.demo_environment_binding (id,marker_id,epoch,database_oid,provisioner_oid,project_ref_claim,deployment_commit,valid_until,created_at,binding_digest)
                    VALUES (${uuid()},${marker},9,5,1,${REF},${COMMIT},${later(1)},now(),${'b'.repeat(64)})`),
                insert_marker: await in_(tx => tx`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${uuid()},0,0,${'a'.repeat(64)},now())`)};
            ok(Object.values(o[role]).every(v => code(v) === '42501'), role + ': 42501 every time');
        }
        o.census = await a.census(); o.live = await a.live();
        ok(o.census.marker === before.marker && o.census.binding === before.binding && o.live === marker, 'nothing written');
    });

    await test('H21-T25', async (o, ok) => {   // binding_digest_recomputable (review N1)
        const rows = await ao`SELECT id, marker_id, epoch, database_oid::text AS database_oid, provisioner_oid::text AS provisioner_oid,
            system_identifier::text AS system_identifier, project_ref_claim, deployment_commit::text AS deployment_commit,
            (valid_until AT TIME ZONE 'UTC')::text AS valid_until_utc, (created_at AT TIME ZONE 'UTC')::text AS created_at_utc, binding_digest::text AS binding_digest
            FROM foundation.demo_environment_binding ORDER BY epoch`;
        const res = rows.map(r => ({epoch: r.epoch, stored: r.binding_digest, ...canonicalDigest(r)}));
        o.bindings = res.length; o.with_null_system_identifier = rows.filter(r => r.system_identifier === null).length;
        o.mismatches = res.filter(r => r.digest !== r.stored).map(r => ({epoch: r.epoch, stored: r.stored, recomputed: r.digest, text: r.text}));
        o.example = res.at(-1)?.text;
        ok(o.bindings >= 10 && o.with_null_system_identifier >= 2 && o.bindings > o.with_null_system_identifier, 'every epoch of A, with and without system_identifier');
        ok(o.mismatches.length === 0, 'every stored binding_digest equals the sha256 of the documented canonical text');
    });

    await test('H21-T24', async (o, ok) => {   // hosted_marker_cost_bounded (review S2): call counts, not wall-clock
        // Deterministic budget: one evaluation of the marker on an armed hosted database calls each identity fact at most once and never
        // the composed helpers (c1f40c7: 10 nested calls per evaluation, each nested standard-SQL function re-planned on every call and
        // also evaluated by the planner for selectivity). Timings are recorded only (never asserted: a loaded runner must not flake).
        const N = 200, FN = `schemaname IN ('foundation','sas')`;
        const delta = (x, y) => Object.fromEntries(Object.keys(y).map(k => [k, (y[k] - (x[k] ?? 0)) / N]).filter(([, v]) => v > 0));
        // one reserved superuser session per cluster: track_functions on for it alone, stats flushed at its next idle point
        const counted = async (sql, owner) => {
            const conn = await sql.reserve();
            try {
                const read = async () => { await conn`SELECT pg_stat_clear_snapshot()`;
                    return Object.fromEntries((await conn.unsafe(`SELECT schemaname||'.'||funcname AS f, calls::int AS c FROM pg_stat_user_functions WHERE ${FN}`)).map(r => [r.f, r.c])); };
                const run = async (role, expr) => { await conn.unsafe(`SET track_functions = 'all'`); await conn.unsafe(`SET ROLE ${role}`);
                    await conn.unsafe(`SELECT count(${expr}) FROM generate_series(1, ${N})`); await conn.unsafe('RESET ROLE'); await conn.unsafe('RESET track_functions');
                    await conn`SELECT pg_stat_force_next_flush()`; await conn`SELECT 1`; };
                const ms = async (role, expr) => { await conn.unsafe(`SET ROLE ${role}`);
                    const [p] = await conn.unsafe(`EXPLAIN (ANALYZE, FORMAT JSON) SELECT ${expr} FROM generate_series(1, ${N})`); await conn.unsafe('RESET ROLE');
                    return Math.round(p['QUERY PLAN'][0]['Execution Time'] / N * 1000) / 1000; };
                const c0 = await read(); await run('c10_definer', 'sas.live_synthetic_marker()'); const c1 = await read();
                await run(owner, 'foundation.live_synthetic_marker()'); const c2 = await read();
                return {per_evaluation: {definer_via_sas: delta(c0, c1), owner: delta(c1, c2)},
                        ms_per_call_observed: {definer_via_sas: await ms('c10_definer', 'sas.live_synthetic_marker()'), owner: await ms(owner, 'foundation.live_synthetic_marker()')}};
            } finally { conn.release(); }
        };
        Object.assign(o, await counted(asu, OWNER));
        // the CI 039 shape (round 3, S2): the local cluster's superuser-provisioned 039 marker (T15 reuses it), counted in one session
        const lo = pool(socketDir, 'postgres', database);
        if (!(await probes(lo, lo).live())) await provisionIsolation(lo, database);
        const ci = await counted(lo, 'postgres');
        o.per_evaluation_ci_039 = ci.per_evaluation; o.ms_per_call_observed_ci_039 = ci.ms_per_call_observed;
        o.equivalence = {owner_probes: EQUIV.n, definer_probes: EQUIV.definer_n, mismatches: EQUIV.mismatches};
        o.live = await a.live();
        ok(o.live === marker, 'armed and live (no vacuous pass)');
        for (const [who, d] of Object.entries(o.per_evaluation)) {
            ok(d['foundation.live_synthetic_marker'] === 1, who + ': one evaluation per call');
            ok(['foundation.hosted_provisioner_oid', 'foundation.demo_system_identifier', 'foundation.synthetic_provisioner_oid'].every(k => (d[k] ?? 0) <= 1),
               who + ': each identity fact at most once per evaluation');
            ok(['foundation.live_demo_binding', 'foundation.demo_environment_identity', 'foundation.demo_binding_matches'].every(k => !(k in d)),
               who + ': no composed helper on the hot path');
            ok(Object.entries(d).filter(([k]) => k.startsWith('foundation.') && k !== 'foundation.live_synthetic_marker').reduce((t, [, v]) => t + v, 0) <= 2,
               who + ': at most two nested foundation calls per evaluation');
        }
        for (const [who, d] of Object.entries(o.per_evaluation_ci_039)) {
            ok(d['foundation.live_synthetic_marker'] === 1 && (d['foundation.synthetic_provisioner_oid'] ?? 0) === 1, 'CI 039 ' + who + ': one evaluation, the 039 test once');
            ok(['foundation.live_demo_binding', 'foundation.demo_environment_identity', 'foundation.demo_binding_matches'].every(k => !(k in d)), 'CI 039 ' + who + ': no composed helper');
            ok(Object.entries(d).filter(([k]) => k.startsWith('foundation.') && k !== 'foundation.live_synthetic_marker').reduce((t, [, v]) => t + v, 0) <= 2,
               'CI 039 ' + who + ': at most two nested foundation calls per evaluation (hosted_provisioner_oid, then the 039 test)');
        }
        ok(EQUIV.n >= 30 && EQUIV.definer_n >= 6 && EQUIV.mismatches.length === 0, 'the flattened hosted branch equals the composed reference in every probed state, as the owner and as c10_definer');
    });

    await test('H21-T07b', async (o, ok) => {   // marker_of_another_role_refused (review N4, N6); last case on A: it ends A's marker for good
        const old = (await ao`SELECT provisioner_oid::text AS p FROM foundation.synthetic_isolation_marker`)[0].p;
        await ao.unsafe('DROP ROLE c10_synthetic_provisioner');
        // N6: a session whose createrole_self_grant is 'set,inherit' must not change the shape arm gives the role it creates
        o.arm_creates_role = await refusal(() => a.unit(async tx => { await tx`SET LOCAL createrole_self_grant = 'set,inherit'`;
            return tx`SELECT foundation.arm_demo_environment(${REF}, ${COMMIT}, ${later(30)})`; }));
        o.role_after_rollback = (await a.census()).provisioner_role;
        await ao.unsafe('CREATE ROLE c10_synthetic_provisioner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION');
        const [r] = await ao`SELECT foundation.hosted_provisioner_oid()::text AS hosted, (SELECT oid::text FROM pg_roles WHERE rolname='c10_synthetic_provisioner') AS role`;
        o.recreated = {hosted_shape: r.hosted !== null, other_oid: r.role !== old};
        o.arm_recreated = await refusal(() => a.arm(later(30)));
        o.live = await a.live(); o.gate = await a.gate(); o.definer = await a.definerLive();
        const another = v => code(v) === '55000' && String(v).includes('stamped by another provisioning role');
        ok(another(o.arm_creates_role) && o.role_after_rollback === false, 'arm creating the role under createrole_self_grant=set,inherit: refused as another role (55000), not 42501; rolled back');
        ok(o.recreated.hosted_shape && o.recreated.other_oid && another(o.arm_recreated), 'a dropped and recreated role (hosted shape, another OID): refused 55000');
        ok(o.live === null && o.gate === HELD && o.definer.a === null, 'the old marker is not live');
    });

    notRun('H21-T18', ['H-13.5 (Owner 2026-12-18 19:22): the operational seal is not in 107; this case re-enters with the seal unit']);   // sealed_database_never_live

    await test('H21-T15', async (o, ok) => {   // local_ci_path_unchanged
        const lo = pool(socketDir, 'postgres', database);
        const l = probes(lo, lo);
        const pre = await l.live();
        o.marker = pre ?? await provisionIsolation(lo, database);
        o.live = await l.live(); o.definer = await l.definerLive(); o.gate = await l.gate();
        o.status = await l.status();
        o.shapes = (await lo`SELECT foundation.synthetic_provisioner_oid() IS NOT NULL AS strict, foundation.hosted_provisioner_oid() AS hosted`)[0];
        o.hosted_arm = await refusal(() => l.arm(later(30)));
        o.census = await l.census();
        ok(o.live === o.marker && o.definer.a === o.marker && o.gate === 'DEMO', 'the 039 harness still arms a live marker; the 072 gate answers DEMO');
        ok(o.shapes.strict === true && o.shapes.hosted === null, 'strict shape, no hosted shape on the superuser cluster');
        ok(o.status?.live === false && code(o.hosted_arm) === '55000' && String(o.hosted_arm).includes('the local (039) synthetic provisioner exists')
           && o.census.binding === 0, 'no hosted binding here: refused because the local (039) synthetic provisioner exists');
    });
} catch (e) {
    OUT['setup'] = {status: 'FAIL', observed: {}, failed: ['exception: ' + fmt(e)]};
} finally {
    for (const p of pools) await p.end({timeout: 5}).catch(() => {});
    for (const {cid, dir} of started) { try { docker(['stop', '--time', '2', cid]); } catch {} rmSync(dir, {recursive: true, force: true}); }
    const cleanup = postgres({host: socketDir, user: 'postgres', database: 'postgres', max: 1, onnotice: () => {}});
    await cleanup.end();
}
const failed = Object.entries(OUT).filter(([, v]) => v.status !== 'PASS' && v.status !== 'NOT_RUN').map(([k]) => k);
console.log(JSON.stringify({h21_demo_marker_postgres: failed.length ? 'fail' : 'pass', failed, tests: OUT}, null, 1));
process.exit(failed.length ? 1 : 0);
