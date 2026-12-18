// H-13.5 preview Owner bootstrap (deploy/supabase/preview/bootstrap-owner.sql) and its read-only readback (readback-preview.sql) on real
// PostgreSQL. LOCAL disposable databases only; SYNTHETIC data only (the "Owner" is a random local UUID in a local stand-in auth.users).
// The unit is sent the way the db-apply path sends it (deploy/supabase/apply-simple.mjs: one simple-query message, one implicit transaction),
// connected as a NON-superuser login shaped like the hosted migration owner (NOSUPERUSER CREATEROLE BYPASSRLS, owning the CORE 10 schemas,
// tables, sequences and plain functions; the c10_definer-owned SECURITY DEFINER functions keep their owner, as on the hosted project).
// Proves: unarmed / 0 users / 2 users / non-ACTIVE principal refuse and write nothing; armed with one user it writes exactly the expected rows
// (existing-principal path in database A, new-principal path in database B); a second run writes nothing; a workspace that no longer verifies
// is refused; without a pinned subject key (compatibility stage) the bound-subject reads and writers stay HELD (E0); then, end to end as the signed-in Owner (a SYNTHETIC ES256 key pinned in iam.subject_trust_key, as ui/tests/lib-ui.mjs does), the
// real console route over the restricted writer role lists the workspace and runs the built commands of setup, people and access, items,
// units, parties and settings. After the bootstrap the only fixture writes are the other member's principal (a principal has no writer) and
// two synthetic units (061 private writer; units have no workspace writer), exactly as ui/tests/ui-live-server.mjs does them.
// Usage: node tests/preview-bootstrap-postgres.mjs local <unix-socket-dir> <database>   (the database: freshly migrated 001..N, unarmed)
import {generateKeyPairSync, randomUUID as uuid} from 'node:crypto';
import {readFileSync} from 'node:fs';
import postgres from 'postgres';
import {SignJWT, importJWK} from 'jose';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {createRestrictedLifecycle, createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';

const [mode, socketDir, database] = process.argv.slice(2);
if (mode !== 'local' || !socketDir || !database) { console.error('usage: node tests/preview-bootstrap-postgres.mjs local <unix-socket-dir> <database>'); process.exit(2); }
const root = new URL('..', import.meta.url);
const UNIT = readFileSync(new URL('deploy/supabase/preview/bootstrap-owner.sql', root), 'utf8');
const READBACK = readFileSync(new URL('deploy/supabase/preview/readback-preview.sql', root), 'utf8');
const run = uuid().slice(0, 8), OWNER = `c10_pv_owner_${run}`, W = `c10_pv_w_${run}`, DB_B = `${database}_pvb`;
const fmt = e => e?.code ? `${e.code}:${e.message}` : String(e?.message ?? e);
const code = async p => { try { await p; return 'OK'; } catch (e) { return fmt(e); } };
const conn = (db, user = 'postgres', notices) => postgres({host: socketDir, user, database: db, max: 2, onnotice: n => notices?.push(n.message)});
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
    await a.unsafe(`CREATE SCHEMA IF NOT EXISTS auth; CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY)`);
    await a.unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='${OWNER}') THEN
        CREATE ROLE ${OWNER} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS NOCREATEDB NOREPLICATION; END IF; END $$`);
    await a.unsafe(`GRANT USAGE ON SCHEMA auth TO ${OWNER}; GRANT SELECT ON auth.users TO ${OWNER}`);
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
async function apply(db, text = UNIT) {
    const notices = [], s = conn(db, OWNER, notices);
    try { const r = await s.unsafe(text).simple(); const rows = Array.isArray(r[0]) ? r.filter(x => x.length).at(-1) : r; return {row: rows?.[0] ?? null, notices}; }
    finally { await s.end(); }
}
const readback = async db => (await apply(db, READBACK)).row;
const onlyCountsAndBooleans = row => !!row && Object.values(row).every(v => typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)));
const EXPECTED_WRITE = {'iam.scope_registry': 1, 'sas.tenant': 1, 'iam.membership': 1, 'iam.authority_grant': ACTIONS.length, 'sas.plan_version': 1, 'pro.profile_version': 1};

const A = conn(database), B = conn(DB_B);
const OWNER_SUB = uuid(), OWNER_SUB_B = uuid();
OUT.setup = {a: await shape(A), b: await shape(B)};

// ---- refusals (database A: the Owner's principal already exists, as on Protected DEV) ----
await A`INSERT INTO auth.users (id) VALUES (${OWNER_SUB})`;
const PRINCIPAL = uuid();
await A`INSERT INTO iam.principal VALUES (${PRINCIPAL},1,now(),now(),${OWNER_SUB},'SUSPENDED')`;
await test('P1_unarmed_refused_nothing_written', async (o, ok) => {
    const before = await census(A); o.result = await code(apply(database)); o.delta = delta(before, await census(A));
    ok(o.result.startsWith('55000:HELD: PREVIEW_NOT_ARMED'), 'refused as not armed'); ok(same(o.delta, {}), 'nothing written');
});
OUT.arming = {marker_live: !!(await provisionIsolation(A, database)) && !!(await provisionIsolation(B, DB_B))};
await test('P2_zero_auth_users_refused', async (o, ok) => {
    await A`DELETE FROM auth.users`;
    const before = await census(A); o.result = await code(apply(database)); o.delta = delta(before, await census(A));
    ok(o.result.startsWith('55000:HELD: PREVIEW_OWNER_NOT_UNIQUE'), 'refused: not exactly one sign-in'); ok(same(o.delta, {}), 'nothing written');
});
await test('P3_two_auth_users_refused', async (o, ok) => {
    await A`INSERT INTO auth.users (id) VALUES (${OWNER_SUB}), (${uuid()})`;
    const before = await census(A); o.result = await code(apply(database)); o.delta = delta(before, await census(A));
    ok(o.result.startsWith('55000:HELD: PREVIEW_OWNER_NOT_UNIQUE'), 'refused: not exactly one sign-in'); ok(same(o.delta, {}), 'nothing written');
    await A`DELETE FROM auth.users WHERE id<>${OWNER_SUB}`;
});
await test('P4_owner_principal_not_active_refused', async (o, ok) => {
    const before = await census(A); o.result = await code(apply(database)); o.delta = delta(before, await census(A));
    ok(o.result.startsWith('55000:HELD: PREVIEW_OWNER_PRINCIPAL_NOT_ACTIVE'), 'refused: principal not ACTIVE'); ok(same(o.delta, {}), 'nothing written');
    await A`UPDATE iam.principal SET state='ACTIVE' WHERE id=${PRINCIPAL}`;
});
// ---- readback before (read-only: writes nothing) ----
let rbBefore;
await test('R1_readback_before_read_only', async (o, ok) => {
    const before = await census(A); rbBefore = o.row = await readback(database); o.delta = delta(before, await census(A));
    ok(onlyCountsAndBooleans(o.row), 'counts and booleans only'); ok(same(o.delta, {}), 'nothing written');
    ok(Number(o.row.auth_users) === 1 && Number(o.row.active_principals_of_auth_users) === 1 && o.row.armed === true && o.row.subject_key_pinned === false
        && Number(o.row.plan_versions) === 0 && Number(o.row.ready_profiles) === 0, 'expected values before');
});
// ---- the bootstrap, existing ACTIVE principal (database A) ----
await test('P5_armed_one_user_bootstrap_as_hosted_shaped_owner', async (o, ok) => {
    const before = await census(A); const r = await apply(database); o.readback = r.row; o.notices = r.notices; o.delta = delta(before, await census(A));
    ok(same(o.delta, EXPECTED_WRITE), 'exactly the expected rows (principal reused, no business rows)');
    ok(onlyCountsAndBooleans(r.row), 'read-back is counts and booleans only');
    ok(Number(r.row.preview_tenants) === 1 && r.row.tenant_active && r.row.root_scope_current && Number(r.row.owner_memberships) === 1
        && Number(r.row.owner_root_grants) === ACTIONS.length && r.row.profile_ready && r.row.armed, 'read-back values');
    const [t] = await A`SELECT t.state, t.bootstrap_principal_id=${PRINCIPAL} AS owner_boot, (SELECT count(*)::int FROM iam.current_root_membership(${OWNER_SUB},t.id,s.id)) AS m,
        (SELECT array_agg(x ORDER BY x) FROM unnest(${ACTIONS}::text[]) x WHERE iam.root_grant_fact(${OWNER_SUB},t.id,s.id,x)='ROOT_ALLOW_FACT') AS facts
        FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key='demo-preview-owner'`;
    o.tenant_state = t.state; o.root_allow_facts = t.facts?.length;
    ok(t.state === 'ACTIVE' && t.owner_boot && t.m === 1 && t.facts?.length === ACTIONS.length, 'tenant, membership and every grant resolve for the Owner');
});
await test('P6_second_run_writes_nothing', async (o, ok) => {
    const before = await census(A); const r = await apply(database); o.notices = r.notices; o.delta = delta(before, await census(A));
    ok(same(o.delta, {}), 'nothing duplicated or written'); ok(r.notices.some(n => n.includes('already bootstrapped')), 'NOTICE already bootstrapped');
    ok(Number(r.row.preview_tenants) === 1 && Number(r.row.owner_memberships) === 1, 'still one workspace, one membership');
});
await test('R2_readback_after', async (o, ok) => {
    o.row = await readback(database);
    ok(onlyCountsAndBooleans(o.row) && Number(o.row.plan_versions) === 1 && Number(o.row.ready_profiles) === 1 && o.row.ledger_max === rbBefore.ledger_max, 'after values');
});
// ---- database B: no principal yet (the unit inserts it); then drift is refused ----
await test('P7_new_principal_path_and_drift', async (o, ok) => {
    await B`INSERT INTO auth.users (id) VALUES (${OWNER_SUB_B})`;
    const before = await census(B); const r = await apply(DB_B); o.delta = delta(before, await census(B));
    ok(same(o.delta, {...EXPECTED_WRITE, 'iam.principal': 1}), 'exactly the expected rows plus the Owner principal');
    const [p] = await B`SELECT count(*)::int n FROM iam.principal WHERE auth_subject=${OWNER_SUB_B} AND state='ACTIVE'`;
    ok(p.n === 1, 'one ACTIVE principal for the subject');
    ok(Number(r.row.owner_memberships) === 1, 'membership');
    const again = await census(B); await apply(DB_B); ok(same(delta(again, await census(B)), {}), 'second run writes nothing');
    await B`UPDATE iam.authority_grant SET revoked_at=now() WHERE action_key='RegisterParty'`;
    const d0 = await census(B); o.drift = await code(apply(DB_B)); o.drift_delta = delta(d0, await census(B));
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
    // Disclosed finding: the three setup actions outside the 048 grantable-action registry resolve ACTION_NOT_REGISTERED in the 051 resolver
    // (iam.resolve_scope_fact, which the screens' authority facts use), although their writers admit the root grant (E3 commits them).
    const UNREGISTERED = ['ConfigureLocation','ProvisionBusiness','ProvisionLegalEntity'];
    ok(r.status === 200 && o.my_authority_root_allow === ACTIONS.length - UNREGISTERED.length
        && JSON.stringify(o.my_authority_other) === JSON.stringify(UNREGISTERED.map(k => k + ':ACTION_NOT_REGISTERED')), 'my_authority facts as disclosed');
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
    // fixture (as ui-live-server.mjs): units have no workspace writer; 061 private synthetic writer under the live marker
    const U = {};
    for (const [c, d, p] of [['pc','COUNT',0],['box','COUNT',0]]) U[c] = (await A`SELECT api._publish_synthetic_unit(${T}::uuid,${c},${d},${p}::integer) AS id`)[0].id;
    E.item = await cmd(o, ok, 'register_item', {item_name: 'Synthetic Rice 5kg', item_kind: 'GOODS', base_uom_id: U.pc}, 'item_id');
    await cmd(o, ok, 'publish_conversion', {from_uom_id: U.box, to_uom_id: U.pc, numerator: '12', denominator: '1', rounding: 'HALF_EVEN', effective_from: iso(Date.now() + 1000)});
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

const failed = Object.entries(OUT).filter(([, v]) => v.status && v.status !== 'PASS').map(([k]) => k);
console.log(JSON.stringify({preview_bootstrap_postgres: failed.length ? 'fail' : 'pass', failed, tests: OUT}, null, 1));
process.exit(failed.length ? 1 : 0);
