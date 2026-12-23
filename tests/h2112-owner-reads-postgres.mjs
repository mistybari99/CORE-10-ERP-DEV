// Center H-21.12 (Owner E-123): the Owner reads everything of his own, everywhere (migration 114, K-3 slice H2112-OWNER-READS). Fail-first
// PostgreSQL suite, modelled on tests/h111-search-path-postgres.mjs (the migration is applied by the suite) and ui/tests/ui-b02h-postgres.mjs
// (the synthetic world and its hierarchy, built through the console route). SYNTHETIC ONLY: a throwaway database, synthetic principals and a
// synthetic signing key; nothing here is a deployment value or a secret.
//
// The Owner is the principal the tenant was created for (sas.tenant.bootstrap_principal_id; tests/lib-settings-flow.mjs world() sets it to
// P.maker) while he holds the tenant's current root membership. In world A he is a member with NO action grant at all.
// The database is migrated through the migration before H-21.12 by the caller (tests/postgres.py). The suite proves the refusal there,
// applies migrations/NNN_h2112_*.sql exactly as tools/migrate.py does (its bytes, then its ledger row with the file's sha256, in one
// transaction under the chain's lock) and proves the fix:
//   H2112-T01 before the migration (precondition, no vacuous pass): the ledger ends one below it; the Owner, a root member without grants,
//             is refused 42501 'authority held' by each of the 14 reads.
//   H2112-T02 the migration applied: exactly the 14 reads change and one helper (api._ui_owner_reads) is created; nothing else changes;
//             every read keeps its owner (c10_definer) and ACL; the helper is owned by c10_definer and c10_app_writer may not execute it.
//   H2112-T03 the Owner (no action grant) reads all 14 at the tenant root, and api.ui_staff_authority at a SITE and a BUSINESS scope below it;
//             the hierarchy read shows the entity, the business and the site that another member created.
//   H2112-T04 staff stay limited to their own grants: a member with RegisterParty at the root reads parties and is refused the other reads;
//             a member with GrantAuthority at one SITE reads staff and authority there, and is refused at the business and at the root.
//   H2112-T05 another tenant gets nothing: a member of tenant B is refused all 14 on tenant A; A's Owner is refused all 14 on tenant B (not a
//             member there) and on tenant A with B's root scope.
//   H2112-T06 reading never gives writing: the Owner's reads write nothing; on a published synthetic form his per-row write hint stays
//             false (can_capture) while a member holding CaptureOccurrence sees true; his own
//             authority facts stay unchanged (RegisterParty not allowed); api.register_party still refuses him 42501.
//   H2112-T07 an Owner whose root membership has ended is not admitted (tenant C).
//   H2112-T08 the reads that already admit every root member, ui_b04_effect_basis and ui_require_demo_environment are not changed.
//   H2112-T09 not admitted either: the Owner with a SUSPENDED (still current) root membership (tenant E), and a tenant whose bootstrap
//             principal is not ACTIVE (tenant F, built here as world() builds a tenant).
// CLI: node tests/h2112-owner-reads-postgres.mjs <socket-dir> <database>   -> one receipt JSON {h2112_owner_reads_postgres, failed, tests}
import {createHash, randomUUID as uuid} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {uiHarness, refusal} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';

const [socketDir, database] = process.argv.slice(2);
if (!socketDir || !database) throw new Error('usage: <socket-dir> <database>');
const MIGRATIONS = new URL('../migrations/', import.meta.url);
const FILE = readdirSync(MIGRATIONS).find(f => /^[0-9]{3}_h2112_[a-z0-9_]+\.sql$/.test(f));
const NUM = FILE ? Number(FILE.slice(0, 3)) : null;
const READS = ['ui_b04_books', 'ui_b04_treasury', 'ui_business_hierarchy', 'ui_attribute_schemas', 'ui_devices', 'ui_duplicate_cases', 'ui_grant_places',
               'ui_item_master', 'ui_paper_forms', 'ui_parties', 'ui_profile_catalog', 'ui_review_queue', 'ui_reviewer_roles', 'ui_staff_authority'].sort();
const KEPT = ['ui_my_authority', 'ui_my_requests', 'ui_opening_status', 'ui_resource_mode', 'ui_tenant_lifecycle', 'ui_work_context', 'ui_workspace_status',
              'ui_b04_effect_basis', 'ui_require_demo_environment'];
const HELD = '42501:authority held';

const H = await uiHarness('h2112', ['builder', 'staff', 'sitestaff', 'bmember', 'capturer'], {socketDir, database});
const {P, S, as, census, delta, test, setup, finish, bearer, verify, key, w, admin, PLAN} = H;
const route = createWorkspaceConsoleRoute(createWorkspaceConsole(w, verify));
const call = async (who, op, body) => route({method: 'POST', path: '/api/v1/workspace/' + op, authorization: await bearer(who), body});
const now = (ms = 0) => new Date(Date.now() + ms).toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = (who, fn, tenant, scope) => as(who, tx => tx.unsafe(`SELECT * FROM api.${fn}($1, $2::uuid, $3::uuid)`, [S(who), tenant, scope]));
const tryRead = (who, fn, tenant, scope) => refusal(() => read(who, fn, tenant, scope));
const all = async (who, tenant, scope) => Object.fromEntries(await Promise.all(READS.map(async fn => [fn, await tryRead(who, fn, tenant, scope)])));
const defs = async () => Object.fromEntries((await admin`SELECT p.proname AS f, md5(p.prosrc) AS s, pg_catalog.pg_get_userbyid(p.proowner) AS owner,
    coalesce(p.proacl::text, '') AS acl, p.prosecdef AS d FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'api' AND (p.proname LIKE 'ui\\_%' OR p.proname = '_ui_owner_reads')`).map(r => [r.f, r]));
const fnCensus = async () => Object.fromEntries((await admin`SELECT p.oid::regprocedure::text AS k, md5(p.prosrc)||'|'||coalesce(p.proconfig::text,'')||'|'||
    pg_catalog.pg_get_userbyid(p.proowner)||'|'||coalesce(p.proacl::text,'')||'|'||p.prosecdef::text||'|'||p.provolatile::text AS v
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'`).map(r => [r.k, r.v]));

let ok = false;
try {
    const {A, B, C, E} = await setup({A: ['maker', 'builder', 'staff', 'sitestaff', 'capturer'], B: ['bmember'], C: [], E: []});
    await H.normalMode();
    // the hierarchy below A's root, made by another member through the console route (the Owner holds no grant at all)
    for (const a of ['ProvisionLegalEntity', 'ProvisionBusiness', 'CreateSite']) await A.grant('builder', a);
    await A.grant('staff', 'RegisterParty');
    await A.grant('capturer', 'CaptureOccurrence');
    const base = {tenant_id: A.T, scope_id: A.R};
    const {PROFILE} = await H.profileCatalog(A, 'h2112');
    const ent = (await call('builder', 'provision_legal_entity', {...base, input: {legal_name: 'Synthetic Owner Holdings Ltd', base_currency: 'BDT', jurisdiction_key: 'BD',
        effective_from: now(-1000)}, idempotency_key: key('e')})).body.receipt;
    await sleep(300);
    const biz = (await call('builder', 'provision_business', {...base, input: {entity_id: ent.entity_id, business_name: 'Synthetic Sweet Shop', profile_version_id: PROFILE.basic,
        locale: 'BN', base_currency: 'BDT', timezone: 'Asia/Dhaka', effective_from: now(-100)}, idempotency_key: key('b')})).body.receipt;
    await sleep(300);
    const site = (await call('builder', 'create_site', {...base, input: {business_id: biz.business_id, site_name: 'Synthetic Factory', site_kind: 'SHOP', site_code: 'FACTORY',
        effective_from: now(-50)}, idempotency_key: key('s')})).body.receipt;
    const [siteScope] = await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site.site_id}`;
    const [bizScope] = await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='BUSINESS' AND business_id=${biz.business_id}`;
    // GrantAuthority for one member at exactly that SITE (fixture row, as world().grant writes root grants)
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m.sitestaff},'GrantAuthority',${siteScope.id},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    // tenant C: the same Owner principal, whose root membership has ended
    await admin`INSERT INTO iam.membership VALUES (${uuid()},${C.T},1,${C.vf},${C.vf},${P.maker},${C.R},${C.vf},${new Date(Date.now() - 86_400_000)},'ACTIVE')`;
    // tenant E: the same Owner principal, whose current root membership is SUSPENDED
    await admin`INSERT INTO iam.membership VALUES (${uuid()},${E.T},1,${E.vf},${E.vf},${P.maker},${E.R},${E.vf},NULL,'SUSPENDED')`;
    // tenant F: a tenant whose bootstrap principal exists but is not ACTIVE, with that principal's ACTIVE root membership (as world() does)
    const F = {T: uuid(), R: uuid(), vf: new Date(Date.now() - 3 * 86_400_000)}, ghost = uuid();
    await admin.begin(async tx => {
        await tx`INSERT INTO iam.principal VALUES (${ghost},1,now(),now(),${S('ghost')},'DISABLED')`;
        await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
          VALUES (${F.T},1,${F.vf},${F.vf},'Synthetic h2112-F',${PLAN},'RESERVED',${'setup-h2112-F-' + F.T.slice(0, 6)},${ghost},${'3'.repeat(64)})`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${F.R},${F.T},'TENANT',${F.vf})`;
        await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${F.T}`;
        await tx`INSERT INTO iam.membership VALUES (${uuid()},${F.T},1,${F.vf},${F.vf},${ghost},${F.R},${F.vf},NULL,'ACTIVE')`;
    });
    // one live synthetic paper form at A's root (the 063/111 synthetic publisher, as the B03 suites use it), so the write hint is not vacuous
    const field = (k, kind, ext = {}) => ({key: k, kind, label_key: 'b03.form.' + k, required: true, sensitive: false, ...ext});
    const [{t1}] = await admin`SELECT to_char((clock_timestamp()-interval '2 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS t1`;
    await admin`SELECT * FROM api._publish_synthetic_form_version(${A.T}::uuid, ${admin.json({form_id: uuid(), schema_version: 'synthetic-form-v1', scope_id: A.R,
        effective_from: t1, field_schema: {schema_version: 'synthetic-form-v1', fields: [field('lot', 'KEY'), field('qty', 'DECIMAL', {precision: 3})],
        print_template_version_id: uuid(), allowed_action_keys: ['CaptureOccurrence'], identity_keys: ['lot']}})}::jsonb)`;

    let before = null, censusBefore = null, applied = false;
    await test('H2112-T01', async (o, ok) => {
        o.file = FILE ?? 'absent'; ok(!!FILE, 'migrations/NNN_h2112_*.sql exists');
        o.ledger = (await admin`SELECT max(sequence)::int AS n FROM foundation.migration`)[0].n;
        ok(NUM !== null && o.ledger === NUM - 1, 'the database ends one below the H-21.12 migration');
        o.owner = await all('maker', A.T, A.R);
        ok(READS.every(fn => o.owner[fn] === HELD), 'before the fix the Owner without grants is refused by each of the 14 reads (the defect)');
        before = await defs(); censusBefore = await fnCensus();
        ok(!before._ui_owner_reads, 'the helper does not exist yet');
    });

    await test('H2112-T02', async (o, ok) => {
        if (!FILE || !before) { ok(false, 'precondition'); return; }
        const raw = readFileSync(new URL(FILE, MIGRATIONS)); o.sha256 = createHash('sha256').update(raw).digest('hex');
        // exactly as tools/migrate.py applies one migration: its bytes, then its ledger row, inside the chain's transaction and lock
        await admin.begin(async tx => { await tx`SELECT pg_advisory_xact_lock(63010, 1)`; await tx.unsafe(raw.toString('utf8'));
            await tx`INSERT INTO foundation.migration(sequence, name, sha256) VALUES (${NUM}, ${FILE}, ${o.sha256})`; });
        applied = true;
        o.ledger = (await admin`SELECT max(sequence)::int AS n FROM foundation.migration`)[0].n;
        ok(o.ledger === NUM, 'the ledger ends at the H-21.12 migration');
        const after = await defs(), censusAfter = await fnCensus();
        o.changed = Object.keys({...censusBefore, ...censusAfter}).filter(k => censusBefore[k] !== censusAfter[k]).map(k => k.replace(/\(.*$/, '')).sort();
        ok(JSON.stringify(o.changed) === JSON.stringify(['api._ui_owner_reads', ...READS.map(f => 'api.' + f)].sort()),
           'exactly the 14 reads change and the one helper is created; no other function changes');
        o.kept = READS.filter(f => after[f]?.owner === 'c10_definer' && after[f].acl === before[f]?.acl && after[f].d === true);
        ok(o.kept.length === READS.length, 'each read keeps its owner, ACL and SECURITY DEFINER');
        o.helper = after._ui_owner_reads ? {owner: after._ui_owner_reads.owner, acl: after._ui_owner_reads.acl, definer: after._ui_owner_reads.d} : null;
        ok(o.helper?.owner === 'c10_definer' && o.helper.definer === false && o.helper.acl === '{c10_definer=X/c10_definer}',
           'the helper is owned by c10_definer, runs as invoker and only c10_definer may execute it');
        o.app_writer = await refusal(() => w.begin(tx => tx`SELECT api._ui_owner_reads(${S('maker')}, ${A.T}::uuid, ${A.R}::uuid)`));
        ok(o.app_writer.startsWith('42501:'), 'c10_app_writer may not execute the helper');
    });

    await test('H2112-T03', async (o, ok) => {
        ok(applied, 'migration applied');
        o.root = await all('maker', A.T, A.R);
        ok(READS.every(fn => o.root[fn] === 'OK'), 'the Owner without grants reads each of the 14 at the root');
        const h = await read('maker', 'ui_business_hierarchy', A.T, A.R);
        o.hierarchy = h.filter(r => ['ENTITY', 'BUSINESS', 'SITE'].includes(r.kind)).map(r => r.kind + ':' + r.label).sort();
        ok(h.some(r => r.kind === 'SITE' && r.id === site.site_id && r.label === 'Synthetic Factory') && h.some(r => r.kind === 'BUSINESS' && r.id === biz.business_id),
           'the Owner sees the business and the site another member created');
        const places = await read('maker', 'ui_grant_places', A.T, A.R);
        o.places = places.map(p => p.scope_kind).sort();
        ok(places.some(p => p.scope_id === siteScope.id) && places.some(p => p.scope_id === bizScope.id), 'the place list holds every scope below the root');
        o.site = await tryRead('maker', 'ui_staff_authority', A.T, siteScope.id);
        o.business = await tryRead('maker', 'ui_staff_authority', A.T, bizScope.id);
        ok(o.site === 'OK' && o.business === 'OK', 'below the root: the Owner reads staff and authority at a site and at a business');
        const g = await read('maker', 'ui_staff_authority', A.T, siteScope.id);
        ok(g.some(r => r.kind === 'GRANT' && r.membership_id === A.m.sitestaff && r.action_key === 'GrantAuthority'), 'and sees the grant held at that site');
    });

    await test('H2112-T04', async (o, ok) => {
        ok(applied, 'migration applied');
        o.staff = await all('staff', A.T, A.R);
        ok(o.staff.ui_parties === 'OK', 'staff with RegisterParty reads parties');
        ok(READS.filter(f => f !== 'ui_parties').every(f => o.staff[f] === HELD), 'and is refused every other read (own grants only)');
        o.site = await tryRead('sitestaff', 'ui_staff_authority', A.T, siteScope.id);
        o.business = await tryRead('sitestaff', 'ui_staff_authority', A.T, bizScope.id);
        o.root = await tryRead('sitestaff', 'ui_staff_authority', A.T, A.R);
        ok(o.site === 'OK' && o.business === HELD && o.root === HELD, 'GrantAuthority at one site: that site only, not the business or the root');
        o.builder_hierarchy = await tryRead('builder', 'ui_business_hierarchy', A.T, A.R);
        ok(o.builder_hierarchy === 'OK', 'today\'s rule still admits a writer of the hierarchy');
    });

    await test('H2112-T05', async (o, ok) => {
        ok(applied, 'migration applied');
        o.other_member_on_A = await all('bmember', A.T, A.R);
        ok(READS.every(f => o.other_member_on_A[f] === HELD), 'a member of tenant B is refused every read on tenant A');
        o.owner_on_B = await all('maker', B.T, B.R);
        ok(READS.every(f => o.owner_on_B[f] === HELD), 'A\'s Owner is refused every read on tenant B, where he is no member');
        o.owner_A_with_B_scope = await all('maker', A.T, B.R);
        ok(READS.every(f => o.owner_A_with_B_scope[f] === HELD), 'and on tenant A with tenant B\'s scope');
        o.unknown_scope = await tryRead('maker', 'ui_staff_authority', A.T, uuid());
        ok(o.unknown_scope === HELD, 'an unknown scope is refused');
    });

    await test('H2112-T06', async (o, ok) => {
        ok(applied, 'migration applied');
        const c0 = await census();
        for (const fn of READS) await tryRead('maker', fn, A.T, A.R);
        o.changed = delta(c0, await census());
        ok(Object.keys(o.changed).length === 0, 'the Owner\'s reads write nothing');
        const forms = await read('maker', 'ui_paper_forms', A.T, A.R);
        o.can_capture = forms.filter(r => r.kind === 'FORM').map(r => r.can_capture);
        ok(o.can_capture.length > 0 && o.can_capture.every(x => x === false), 'per-row write hints stay the caller\'s own: the published form offers the Owner no capture');
        o.capturer = (await read('capturer', 'ui_paper_forms', A.T, A.R)).filter(r => r.kind === 'FORM').map(r => r.can_capture);
        ok(o.capturer.length > 0 && o.capturer.every(x => x === true), 'while a member holding CaptureOccurrence is offered it (the hint is not dead)');
        const facts = await as('maker', tx => tx`SELECT * FROM api.ui_my_authority(${S('maker')}, ${A.T}::uuid, ${A.R}::uuid, ${['RegisterParty', 'ReviewAction']})`);
        o.facts = Object.fromEntries(facts.map(f => [f.action_key, f.allowed]));
        ok(o.facts.RegisterParty === false && o.facts.ReviewAction === false, 'his authority facts are unchanged: reading gave no action');
        o.write = await refusal(() => as('maker', tx => tx`SELECT * FROM api.register_party(${S('maker')}, ${A.T}::uuid,
            ${tx.json({party_name: 'Synthetic supplier', party_kind: 'ORGANIZATION', roles: [{scope_id: A.R, role_key: 'supplier'}]})}, ${key('p')})`));
        ok(o.write.startsWith('42501:'), 'api.register_party still refuses the Owner 42501');
    });

    await test('H2112-T07', async (o, ok) => {
        ok(applied, 'migration applied');
        o.ended = await all('maker', C.T, C.R);
        ok(READS.every(f => o.ended[f] === HELD), 'an Owner whose root membership has ended is not admitted');
    });

    await test('H2112-T08', async (o, ok) => {
        ok(applied && !!before, 'migration applied');
        const after = await defs();
        o.unchanged = KEPT.filter(f => after[f] && after[f].s === before[f]?.s && after[f].acl === before[f]?.acl);
        ok(o.unchanged.length === KEPT.length, 'the member-gated reads, ui_b04_effect_basis and ui_require_demo_environment are not changed');
        o.member_reads = Object.fromEntries(await Promise.all(['ui_workspace_status', 'ui_tenant_lifecycle', 'ui_opening_status', 'ui_my_requests', 'ui_work_context']
            .map(async fn => [fn, await tryRead('maker', fn, A.T, A.R)])));
        ok(Object.values(o.member_reads).every(v => v === 'OK'), 'and they admit the Owner as before');
    });

    await test('H2112-T09', async (o, ok) => {
        ok(applied, 'migration applied');
        o.suspended_membership = await all('maker', E.T, E.R);
        ok(READS.every(f => o.suspended_membership[f] === HELD), 'an Owner whose current root membership is SUSPENDED is not admitted');
        o.inactive_principal = await all('ghost', F.T, F.R);
        ok(READS.every(f => o.inactive_principal[f] === HELD), 'a bootstrap principal that is not ACTIVE is not admitted');
    });
    ok = true;
} catch (e) {
    H.OUT.setup = {status: 'FAIL', observed: {}, failed: ['exception: ' + (e?.code ? e.code + ':' + e.message : String(e?.message ?? e))]};
}
const passed = await finish('h2112_owner_reads_postgres');
process.exit(ok && passed ? 0 : 1);
