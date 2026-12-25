// S1 synthetic platform-root harness, part 1 (CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01, M039 G1). TEST-ONLY.
// Arms ONE disposable database for synthetic platform trust by creating the least-privileged provisioning role
// c10_synthetic_provisioner (NOLOGIN, no membership either way) and inserting the per-database isolation marker AS THAT ROLE.
// Migration 039 ships neither the role nor any grant or policy for it; only this harness, run as the throwaway cluster's superuser,
// creates them. The database stamps the marker with its own database OID and the provisioning role's OID, so the marker is dead
// anywhere else (restore, import, another database, a cluster without this exact role). Never point this at a hosted database: it refuses unless the server is a
// local socket cluster whose superuser is the caller (a hosted project's migration owner is not a superuser).
// CLI: node tests/lib-synthetic-root.mjs <unix-socket-dir> <database>   -> prints {"marker": "<uuid>"}
import {createHash, randomUUID as uuid} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import postgres from 'postgres';

export const PROVISIONER = 'c10_synthetic_provisioner';
const purpose = db => createHash('sha256').update('CORE10/B02/S1/synthetic-isolation/v1/' + db).digest('hex');

export async function provisionIsolation(admin, database) {
    const [me] = await admin`SELECT rolsuper FROM pg_roles WHERE rolname=current_user`;
    if (!me?.rolsuper) throw new Error('synthetic isolation is provisioned only by the disposable local cluster superuser');
    const id = uuid();
    await admin.begin(async tx => {
        await tx.unsafe(`DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${PROVISIONER}') THEN
                CREATE ROLE ${PROVISIONER} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
            END IF; END $$`);
        await tx.unsafe(`GRANT USAGE ON SCHEMA foundation TO ${PROVISIONER}`);
        await tx.unsafe(`GRANT INSERT ON foundation.synthetic_isolation_marker TO ${PROVISIONER}`);
        await tx.unsafe(`GRANT EXECUTE ON FUNCTION foundation.synthetic_provisioner_oid() TO ${PROVISIONER}`);
        await tx.unsafe(`DROP POLICY IF EXISTS synthetic_provisioner_insert ON foundation.synthetic_isolation_marker`);   // a restored copy carries it
        await tx.unsafe(`CREATE POLICY synthetic_provisioner_insert ON foundation.synthetic_isolation_marker FOR INSERT TO ${PROVISIONER} WITH CHECK (true)`);
        await tx.unsafe(`SET LOCAL ROLE ${PROVISIONER}`);
        // The values below are deliberately wrong: the database replaces them with its own attested identity.
        await tx`INSERT INTO foundation.synthetic_isolation_marker (id,database_oid,provisioner_oid,purpose_digest,created_at)
                 VALUES (${id},0,0,${purpose(database)},'2000-01-01T00:00:00Z')`;
    });
    const [live] = await admin`SELECT foundation.live_synthetic_marker() AS m`;
    if (live.m !== id) throw new Error('isolation marker is not live after provisioning');
    return id;
}

const requireArmed = async admin => {
    const [m] = await admin`SELECT foundation.live_synthetic_marker() AS m`;
    if (!m?.m) throw new Error('synthetic trust is created only in an armed disposable database (no live isolation marker)');
    return m.m;
};

// A synthetic platform root ceremony with synthetic root and witness principals (ESTABLISH). Default deny: refuses unless the database
// carries a live isolation marker, so the harness can never create operational trust by accident.
export async function syntheticRoot(admin, opts = {}) {
    await requireArmed(admin);
    return ceremonyRoot(admin, opts);
}

// A root ceremony row with no arming check: used ONLY by negative probes that must show what an unarmed (operational-shaped) database
// does with such a write. Never used to create trust for a positive test.
export async function ceremonyRoot(admin, {rootPrincipal = uuid(), witnessPrincipal = uuid(), policyKey = 'synthetic-root-' + uuid(), effectiveAt = new Date(Date.now() - 86400000), validUntil = null} = {}) {
    for (const [p, n] of [[rootPrincipal, 'root'], [witnessPrincipal, 'witness']])
        await admin`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${'synthetic-' + n + '-' + p.slice(0, 8)},'ACTIVE') ON CONFLICT (id) DO NOTHING`;
    const id = uuid(), h = c => c.repeat(64);
    await admin`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,effective_at,valid_until)
                VALUES (${id},${rootPrincipal},${h('a')},${witnessPrincipal},${h('b')},${policyKey},'ESTABLISH',${effectiveAt},${validUntil})`;
    return {id, rootPrincipal, witnessPrincipal, policyKey, marker: await classification(admin, id)};
}

// The server-derived isolation classification of a trust row (null = operational; undefined = unclassified).
export async function classification(admin, recordId) {
    const [c] = await admin`SELECT isolation_marker_id FROM sas.trust_isolation_class WHERE record_id=${recordId}`;
    return c ? c.isolation_marker_id : undefined;
}

// An ACTIVE PLATFORM authority grant issued under a root ceremony (the restricted verifier's input shape). With `tenant`, the grant is
// TENANT-scoped to exactly that tenant (an explicit tenant-specific authorization, e.g. ResumeTenant in M045); otherwise PLATFORM-scoped.
export async function platformGrant(admin, root, {principal, capability, tenant = null, validFrom = new Date(Date.now() - 3600000), validTo = new Date(Date.now() + 86400000)}) {
    await requireArmed(admin);
    const id = uuid();
    await admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
                VALUES (${id},${principal},${capability},${tenant ? 'TENANT' : 'PLATFORM'},${tenant},${validFrom},${validTo},'ACTIVE',${'c'.repeat(64)},${root.id})`;
    return id;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [socketDir, database] = process.argv.slice(2);
    const admin = postgres({host: socketDir, user: 'postgres', database, max: 1, onnotice: () => {}});
    try { process.stdout.write(JSON.stringify({marker: await provisionIsolation(admin, database)}) + '\n'); }
    finally { await admin.end(); }
}
