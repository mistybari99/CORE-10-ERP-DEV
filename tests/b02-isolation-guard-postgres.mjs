// M039 G1 synthetic isolation guard on real PostgreSQL (CR-MC04-B02-SYNTHETIC-FIRST-DISPOSITION-01 item 4): default deny enforced in
// the database, a server-attested per-database marker that only the least-privileged harness role can write, and the negative probes
// MC04 requires: forged marker (each reachable role, the session flag, direct SQL), restricted roles, cross-scope use, replay,
// provisioning-role shape drift, leakage; synthetic authority resolves for the restricted definer only under its own live marker.
// Restore/import probes run in tests/postgres.py (they need pg_dump); the operational-shaped probe runs in deploy/release-check.py.
// SYNTHETIC principals in throwaway databases.
// Usage: node tests/b02-isolation-guard-postgres.mjs local <unix-socket-dir> <armed-db> <other-armed-db> <plain-db>
//        node tests/b02-isolation-guard-postgres.mjs operational <host> <db>      (non-superuser migration owner; PGPORT from env)
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {PROVISIONER, classification, platformGrant, syntheticRoot} from './lib-synthetic-root.mjs';

const [mode, ...args] = process.argv.slice(2);
const code = async p => { try { await p; return 'OK'; } catch (e) { return e.code ?? String(e.message); } };
const h = c => c.repeat(64);
const results = {};
const writeClass = (sql, id, marker) => sql`INSERT INTO sas.trust_isolation_class (record_id,record_kind,isolation_marker_id,classified_at) VALUES (${id},'ROOT',${marker},now())`;
const keyRow = (root, principal, provenance) => ({id: uuid(), principal, provenance, root});
// key_id must be sha256(spki): compute it in SQL so only the guard under test can refuse.
const insertKeyHashed = (sql, k, salt = 7) => sql`INSERT INTO sas.platform_trust_key (id,principal_id,key_id,algorithm,public_key_spki,provenance,root_trust_record_id,enrolled_by,possession_proof_digest,created_at)
    SELECT ${k.id},${k.principal},encode(sha256(s),'hex'),'ed25519',s,${k.provenance},${k.root},${k.principal},${h('d')},now()
    FROM (SELECT decode('302a300506032b6570032100','hex')||decode(repeat(lpad(to_hex(${salt}::int),2,'0'),32),'hex') AS s) x`;

if (mode === 'operational') {
    // Operational-shaped database (the hosted Supabase image as its non-superuser migration owner): no provisioning role, no marker.
    const [host, database] = args;
    const sql = postgres({host, user: 'postgres', database, max: 1, onnotice: () => {}});
    const [me] = await sql`SELECT rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname=current_user`;
    assert.equal(me.rolsuper, false);
    const root = await syntheticRoot(sql);
    const k = keyRow(root.id, root.rootPrincipal, 'SYNTHETIC_TEST');
    results.operational = {
        live_marker: (await sql`SELECT foundation.live_synthetic_marker() AS m`)[0].m,
        provisioning_role_present: (await sql`SELECT foundation.synthetic_provisioner_oid() AS o`)[0].o !== null,
        marker_by_migration_owner: await code(sql`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${uuid()},1,1,${h('e')},now())`),
        root_classified_operational: root.marker === null,
        root_claiming_foreign_marker: await code(writeClass(sql, uuid(), uuid())),
        synthetic_key_with_session_flag: await code(sql.begin(async tx => { await tx`SELECT set_config('core10.allow_synthetic_trust','on',true)`; await insertKeyHashed(tx, k); })),
        runtime_roles_write_isolation: (await sql`SELECT count(*)::int n FROM pg_roles r WHERE r.rolname LIKE 'c10\\_%' AND (has_table_privilege(r.oid,'foundation.synthetic_isolation_marker','INSERT,UPDATE,DELETE,TRUNCATE')
            OR has_table_privilege(r.oid,'sas.trust_isolation_class','INSERT,UPDATE,DELETE,TRUNCATE'))`)[0].n,
        app_roles_read_marker: (await sql`SELECT count(*)::int n FROM pg_roles r WHERE r.rolname IN ('c10_app_writer','c10_app_reader','c10_runtime') AND has_table_privilege(r.oid,'foundation.synthetic_isolation_marker','SELECT')`)[0].n,
    };
    await sql.end();
    process.stdout.write(JSON.stringify(results) + '\n');
    process.exit(0);
}

assert.equal(mode, 'local');
const [socketDir, A, B, PLAIN] = args;
const db = (database, user = 'postgres') => postgres({host: socketDir, user, database, max: 1, onnotice: () => {}});
const a = db(A), b = db(B), plain = db(PLAIN);
const run = uuid().slice(0, 8), W = 'c10_iso_w_' + run, R = 'c10_iso_r_' + run;
await a.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
await a.unsafe(`CREATE ROLE ${R} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_reader`);
const aw = db(A, W), ar = db(A, R);
const asDefiner = (sql, fn) => sql.begin(async tx => { await tx`SET LOCAL ROLE c10_definer`; return fn(tx); });
const markerA = (await a`SELECT foundation.live_synthetic_marker() AS m`)[0].m;
const markerB = (await b`SELECT foundation.live_synthetic_marker() AS m`)[0].m;
assert.ok(markerA && markerB && markerA !== markerB);

// ---- the marker is server-attested and immutable ----
const [stamp] = await a`SELECT m.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) AS dbo,
    m.provisioner_oid=${PROVISIONER}::regrole AS prov, m.created_at>'2001-01-01' AS at FROM foundation.synthetic_isolation_marker m`;
results.marker_server_attested = {database_oid: stamp.dbo, provisioner: stamp.prov, created_at: stamp.at};
results.marker_immutable = {
    update: await code(a`UPDATE foundation.synthetic_isolation_marker SET purpose_digest=${h('f')}`),
    delete: await code(a`DELETE FROM foundation.synthetic_isolation_marker`),
    truncate: await code(a`TRUNCATE foundation.synthetic_isolation_marker CASCADE`),
};

// ---- forged marker: every reachable role, the superuser, the session flag, replay ----
const pw = db(PLAIN, W), pr = db(PLAIN, R);
const forge = sql => sql`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${uuid()},1,1,${h('e')},now())`;
results.forged_marker = {
    superuser_direct: await code(forge(plain)),
    app_writer: await code(forge(pw)),
    app_reader: await code(forge(pr)),
    definer: await code(asDefiner(plain, forge)),
    session_flag_only: await code(plain.begin(async tx => { await tx`SELECT set_config('core10.allow_synthetic_trust','on',true)`;
        const [m] = await tx`SELECT foundation.live_synthetic_marker() AS m`; if (m.m !== null) throw new Error('flag armed'); await forge(tx); })),
    second_marker_by_provisioner: await code(a.begin(async tx => { await tx.unsafe(`SET LOCAL ROLE ${PROVISIONER}`); await forge(tx); })),
    replayed_marker_id: await code(a.begin(async tx => { await tx.unsafe(`SET LOCAL ROLE ${PROVISIONER}`);
        await tx`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at) VALUES (${markerA},1,1,${h('e')},now())`; })),
    plain_still_unarmed: (await plain`SELECT foundation.live_synthetic_marker() IS NULL AS u`)[0].u,
};

// ---- the provisioning role must keep its least-privileged shape, or every marker dies (rolled back; catalog changes are transactional) ----
const deadWhen = async ddl => a.begin(async tx => { await tx.unsafe(ddl); const [m] = await tx`SELECT foundation.live_synthetic_marker() AS m`;
    const [g] = await tx`SELECT count(*)::int n FROM sas.platform_root_trust_record`; throw Object.assign(new Error('rollback'), {state: {live: m.m, superuser_rows: g.n}}); })
    .catch(e => e.state ?? e.message);
results.provisioner_shape = {
    given_login: (await deadWhen(`ALTER ROLE ${PROVISIONER} LOGIN`)).live,
    granted_to_login_role: (await deadWhen(`GRANT ${PROVISIONER} TO ${W}`)).live,
    member_of_app_writer: (await deadWhen(`GRANT c10_app_writer TO ${PROVISIONER}`)).live,
    given_bypassrls: (await deadWhen(`ALTER ROLE ${PROVISIONER} BYPASSRLS`)).live,
};

// ---- operational (unarmed) database: synthetic trust cannot be created, claimed or switched on ----
const opRoot = await syntheticRoot(plain);
results.unarmed = {
    root_classified_operational: opRoot.marker === null,
    synthetic_key_with_session_flag: await code(plain.begin(async tx => { await tx`SELECT set_config('core10.allow_synthetic_trust','on',true)`;
        await insertKeyHashed(tx, keyRow(opRoot.id, opRoot.rootPrincipal, 'SYNTHETIC_TEST')); })),
    direct_classification_write: await code(writeClass(plain, uuid(), null)),
    reclassify_root: await code(plain`UPDATE sas.trust_isolation_class SET isolation_marker_id=NULL WHERE record_id=${opRoot.id}`),
    declassify_root: await code(plain`DELETE FROM sas.trust_isolation_class WHERE record_id=${opRoot.id}`),
    operational_key: await code(insertKeyHashed(plain, keyRow(opRoot.id, opRoot.rootPrincipal, 'OPERATIONAL'), 9)),
};

// ---- armed database: synthetic root, grant and key; the definer resolves platform authority only under the live marker ----
const sRoot = await syntheticRoot(a);
const CAP = 'b02.synthetic.platform_probe';
const grant = await platformGrant(a, sRoot, {principal: sRoot.rootPrincipal, capability: CAP});
const subject = (await a`SELECT auth_subject FROM iam.principal WHERE id=${sRoot.rootPrincipal}`)[0].auth_subject;
const evidence = async (sql = a) => asDefiner(sql, async tx => (await tx`SELECT sas.provisioning_authority_evidence(${subject},${CAP}) AS e`)[0].e);
const ev = await evidence();
results.armed_positive = {
    root_classified_synthetic: sRoot.marker === markerA,
    grant_inherits: (await classification(a, grant)) === markerA,
    definer_resolves_history: ev?.history?.length === 1,
    definer_resolves_grant: ev?.grants?.length === 1 && ev.grants[0].record.id === grant,
    synthetic_key_with_flag: await code(a.begin(async tx => { await tx`SELECT set_config('core10.allow_synthetic_trust','on',true)`;
        await insertKeyHashed(tx, keyRow(sRoot.id, sRoot.rootPrincipal, 'SYNTHETIC_TEST'), 11); })),
    synthetic_key_without_flag: await code(insertKeyHashed(a, keyRow(sRoot.id, sRoot.rootPrincipal, 'SYNTHETIC_TEST'), 12)),
    operational_label_inherits_synthetic: await code(insertKeyHashed(a, keyRow(sRoot.id, sRoot.rootPrincipal, 'OPERATIONAL'), 13))
        .then(async c => c === 'OK' && (await a`SELECT bool_and(c.isolation_marker_id=${markerA}) AS ok FROM sas.platform_trust_key k JOIN sas.trust_isolation_class c ON c.record_id=k.id`)[0].ok),
    expired_ceremony_synthetic_key: await code(syntheticRoot(a, {effectiveAt: new Date(Date.now() - 3 * 86400000), validUntil: new Date(Date.now() - 86400000)})
        .then(r => a.begin(async tx => { await tx`SELECT set_config('core10.allow_synthetic_trust','on',true)`; await insertKeyHashed(tx, keyRow(r.id, r.rootPrincipal, 'SYNTHETIC_TEST'), 14); }))),
};
// A trust row that reaches the database without its classification (trigger-less load) is invisible to the runtime.
results.armed_positive.unclassified_root_invisible = await a.begin(async tx => {
    await tx`SET LOCAL session_replication_role=replica`;
    const id = uuid();
    await tx`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,effective_at)
        VALUES (${id},${sRoot.rootPrincipal},${h('a')},${sRoot.witnessPrincipal},${h('b')},${'p-' + uuid()},'ESTABLISH',now())`;
    await tx`SET LOCAL session_replication_role=origin`; await tx`SET LOCAL ROLE c10_definer`;
    const [r] = await tx`SELECT count(*)::int n FROM sas.platform_root_trust_record WHERE id=${id}`;
    throw Object.assign(new Error('rollback'), {state: r.n === 0});
}).catch(e => e.state ?? e.message);
// While the provisioning role is drifted, the same definer read resolves nothing (rolled back).
results.armed_positive.definer_resolves_nothing_when_marker_dead = await a.begin(async tx => {
    await tx.unsafe(`ALTER ROLE ${PROVISIONER} LOGIN`); await tx`SET LOCAL ROLE c10_definer`;
    const [r] = await tx`SELECT sas.provisioning_authority_evidence(${subject},${CAP}) AS e`;
    throw Object.assign(new Error('rollback'), {state: r.e.history.length === 0 && r.e.grants.length === 0});
}).catch(e => e.state ?? e.message);

// ---- cross-scope: material of armed database A presented to armed database B ----
await b`INSERT INTO iam.principal VALUES (${sRoot.rootPrincipal},1,now(),now(),${subject},'ACTIVE'), (${sRoot.witnessPrincipal},1,now(),now(),${'w-' + run},'ACTIVE')`;
const bRoot = await syntheticRoot(b);
results.cross_scope = {
    classification_with_other_marker: await code(writeClass(b, uuid(), markerA)),
    grant_under_other_db_root: await code(b`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
        SELECT ${uuid()},${bRoot.rootPrincipal},${CAP},'PLATFORM',now()-interval '1 hour',now()+interval '1 day','ACTIVE',${h('c')},r.id FROM (SELECT ${sRoot.id}::uuid AS id) r`),
    grant_reclassify: await code(a`UPDATE sas.trust_isolation_class SET isolation_marker_id=NULL WHERE record_id=${grant}`),
    other_db_grant_invisible: (await evidence(b))?.grants?.length ?? 0,
};

// ---- restricted roles: no read, no write, no identity leak ----
results.restricted_roles = {
    writer_reads_marker: await code(aw`SELECT 1 FROM foundation.synthetic_isolation_marker`),
    reader_reads_marker: await code(ar`SELECT 1 FROM foundation.synthetic_isolation_marker`),
    writer_marker_fn: await code(aw`SELECT foundation.live_synthetic_marker()`),
    reader_marker_fn: await code(ar`SELECT foundation.live_synthetic_marker()`),
    definer_writes_classification: await code(asDefiner(a, tx => writeClass(tx, uuid(), null))),
    no_security_definer_added: (await a`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef`)[0].n,
    writer_reads_roots: await code(aw`SELECT 1 FROM sas.platform_root_trust_record`),
    writer_inserts_root: await code(aw`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,effective_at)
        VALUES (${uuid()},${sRoot.rootPrincipal},${h('a')},${sRoot.witnessPrincipal},${h('b')},${'p-' + uuid()},'ESTABLISH',now())`),
    definer_inserts_root: await code(asDefiner(a, tx => tx`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,effective_at)
        VALUES (${uuid()},${sRoot.rootPrincipal},${h('a')},${sRoot.witnessPrincipal},${h('b')},${'p-' + uuid()},'ESTABLISH',now())`)),
    definer_inserts_grant: await code(asDefiner(a, tx => platformGrant(tx, sRoot, {principal: sRoot.rootPrincipal, capability: CAP + '.2'}))),
    no_api_function_touches_marker: (await a`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='api' AND p.prosrc ILIKE '%synthetic_isolation_marker%'`)[0].n,
};

for (const s of [aw, ar, pw, pr, a, b, plain]) await s.end();
const cleanup = db('postgres'); await cleanup.unsafe(`DROP ROLE ${W}`); await cleanup.unsafe(`DROP ROLE ${R}`); await cleanup.end();
process.stdout.write(JSON.stringify(results) + '\n');
