// H-2.1 hosted demo marker (migration 107), fail-first PostgreSQL suite. Design docs/H-2.1_DEMO_MARKER_DESIGN.md section 6 (T01-T15,
// T18-T20; T16, T17, T21, T22 and T23 are release-tooling drills of deploy/release-check.py and the renderers, written in their own unit,
// so their numbers are kept free here). CORE10 control H-13.1..H-13.3 (Q1-Q12) as cut by the Owner's H-13.5 (18 Dec 2026 19:22): the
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
    const obs = {}, fails = [];
    const ok = (c, l) => { if (!c) fails.push(l); };
    try { await f(obs, ok); } catch (e) { fails.push('exception: ' + fmt(e)); }
    OUT[id] = {status: fails.length ? 'FAIL' : 'PASS', observed: obs, ...(fails.length ? {failed: fails} : {})};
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
const probes = (own, su) => {
    const asRole = (role, f) => su.begin(async tx => { await tx.unsafe(`SET LOCAL ROLE ${role}`); return f(tx); });
    const unit = f => own.begin(async tx => { await tx`SELECT pg_advisory_xact_lock(63010, 1)`; return f(tx); });
    return {
        asRole, unit,
        live: async () => (await own`SELECT foundation.live_synthetic_marker() AS m`)[0].m,
        definerLive: () => asRole('c10_definer', async tx => (await tx`SELECT sas.live_synthetic_marker() AS a, sas.live_isolation_marker() AS b`)[0]),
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

try {
    // ---------------------------------------------------------------- set-up: A (hosted, migrated)
    const A = await cluster();
    migrateHosted(A);
    const ao = pool(A.sock, OWNER, 'postgres'), asu = pool(A.sock, 'postgres', 'postgres');
    const a = probes(ao, asu);
    let marker = null, rootId = null, armedDump = null;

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
        await a.arm(new Date(Date.now() + 2000));   // a new epoch that ends in 2 s (no revocation in 107: H-13.5)
        await sleep(3000);
        o.usable_ended = await usable(); o.live_ended = await a.live();
        o.rearmed_digest = await a.arm(later(30));
        o.usable_rearmed = await usable();
        ok(o.classified === marker, 'the root ceremony is classified under the hosted marker');
        ok(o.usable_armed === true && o.usable_ended === false && o.live_ended === null, 'it dies with the binding');
        ok(o.usable_rearmed === true, 'a new epoch of the same marker revives it (the marker identity is unchanged)');
    });

    await test('H21-T10', async (o, ok) => {   // stale_epoch_refused: only the highest epoch counts
        const old = await a.latest();
        o.old_still_valid = (await ao`SELECT valid_until > clock_timestamp() + interval '1 day' AS v FROM foundation.demo_environment_binding WHERE id=${old.id}`)[0].v;
        o.new_digest = await a.arm(new Date(Date.now() + 2000));
        const cur = await a.latest();
        o.epochs = [old.epoch, cur.epoch]; o.live_new = await a.live();
        await sleep(3000);
        o.live_after = await a.live(); o.gate_after = await a.gate(); o.status = await a.status();
        o.rearm = await a.arm(later(30));
        ok(cur.epoch === old.epoch + 1 && cur.binding_digest === o.new_digest && o.live_new === marker, 'epoch + 1, live');
        ok(o.old_still_valid === true && o.live_after === null && o.gate_after === HELD, 'the newest epoch ended: not live, although the older epoch is still within its end date');
        ok(o.status?.live === false && o.status.epoch === cur.epoch && o.status.binding_digest === o.new_digest, 'status names the newest epoch');
        ok((await a.live()) === marker, 're-armed for the next cases');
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

    const B = await cluster();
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

    await test('H21-T09', async (o, ok) => {   // expired_binding_not_live
        o.digest = await a.arm(new Date(Date.now() + 2000));
        o.live_before = await a.live();
        await sleep(3000);
        o.live_after = await a.live(); o.gate = await a.gate(); o.status_live = (await a.status())?.live;
        ok(o.live_before === marker, 'live before valid_until');
        ok(o.live_after === null && o.gate === HELD && o.status_live === false, 'not live after valid_until');
        o.rearm = await a.arm(later(30));
        ok((await a.live()) === marker, 're-armed for the next cases');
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
        o.arm_reuses_marker = await a.arm(later(30)).then(async () => (await a.census()).marker);
        ok([...Object.values(o.marker), ...Object.values(o.binding)].every(v => code(v) === '23514'), 'UPDATE / DELETE / TRUNCATE refused');
        ok(code(o.second_marker) === '23505' && o.arm_reuses_marker === 1, 'one marker only');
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
        ok(o.status?.live === false && code(o.hosted_arm) === '55000' && o.census.binding === 0, 'no hosted binding here');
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
