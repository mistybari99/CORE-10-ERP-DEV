// Issue #381 (CLAUDE-DUET-MST-BUILD-01, Owner directive BUILD RESUMPTION 01): api.ui_hierarchy_places, the server-filtered business and
// site list for the selector (migrations/NNN_ui_hierarchy_places.sql). PostgreSQL suite modelled on tests/h2112-owner-reads-postgres.mjs (#248)
// and ui/tests/lib-ui.mjs (synthetic world, signed ES256 subject bound with api.bind_subject, hierarchy made through the console route).
// SYNTHETIC ONLY: a throwaway database, synthetic principals and a synthetic signing key; nothing here is a deployment value or a secret.
//
// The database is migrated through the whole chain INCLUDING the hierarchy_places migration by the caller (tools/migrate.py order).
// The Owner is the principal the tenant was created for (tests/lib-settings-flow.mjs world() sets sas.tenant.bootstrap_principal_id to P.maker)
// while he holds the tenant's current root membership. In world A he is a member with NO action grant at all.
//   HP-T01 the migration: the read and its private row helper exist, are owned by c10_definer, only the read is SECURITY DEFINER and
//          executable by c10_app_writer; the read reuses 114 api._ui_owner_reads (no Owner predicate of its own); neither helper is
//          executable by c10_app_writer; 074 api.ui_business_hierarchy is unchanged in shape.
//   HP-T02 Owner with zero grants at the tenant root: every business and site, complete = true, server as_of, site parent = business,
//          row scope_id = the current registry scope, subkind = profile key / site kind (FACTORY, WAREHOUSE, SHOWROOM), no totals or counts.
//   HP-T03 Owner at a BUSINESS scope: that business and its own sites only, complete = false.
//   HP-T04 Owner at a SITE scope (direct site request by its registry scope UUID): that site only, its business as a context-only row (no scope,
//          state or profile), no sibling site, complete = false.
//   HP-T05 staff fail closed (AC-381-1 open): a member holding a writer grant at one SITE is refused at that site, its business and the root;
//          the hierarchy writer at the root (074 gate holder) is refused; a member with no grant is refused. No inference from writer grants.
//   HP-T06 isolation: a member of tenant B is refused on A; A's Owner is refused on B and on A with B's scope; an unknown scope, an ENTITY
//          scope and a LOCATION-less wrong kind are refused; the refusal is the same 42501 'authority held' (no existence oracle).
//   HP-T07 expiry and revocation, rechecked on every call: an ended root membership (tenant C) and a SUSPENDED one (tenant E) are refused;
//          in tenant D the Owner reads, his root membership is then ended, and the very next call is refused (no cached access);
//          staff with an expired and a revoked site grant are refused.
//   HP-T08 stale direct site request: after a site's registry scope ends, the Owner's request at that site scope is refused and the site
//          leaves the root list (no stale access after a context change).
//   HP-T09 reading writes nothing: the table census is unchanged by every call above and below (Owner reads and refusals), so no command
//          receipt, audit row or grant is created. (A READ ONLY transaction cannot prove it: api.bind_subject itself records the binding.)
//   HP-T10 row rules of the private builder api._hp_rows (the part a future staff predicate will use): a readable site alone has
//          parent_id NULL and no business row; with its business disclosable the business comes back context-only; a disclosable business
//          that is not the parent of a returned site is not shown; a readable business does not add its sites; a sibling is never added;
//          another tenant's scope ids return nothing.
// CLI: node tests/ui-hierarchy-places-postgres.mjs <socket-dir> <database>   -> one receipt JSON {ui_hierarchy_places_postgres, failed, tests}
import {readdirSync} from 'node:fs';
import {uiHarness, refusal} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';

const [socketDir, database] = process.argv.slice(2);
if (!socketDir || !database) throw new Error('usage: <socket-dir> <database>');
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find(f => /^[0-9]{3}_ui_hierarchy_places\.sql$/.test(f));
const HELD = '42501:authority held';
const ISO = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/;

const H = await uiHarness('hp381', ['builder', 'staff', 'sitestaff', 'oldstaff', 'nogrant', 'bmember'], {socketDir, database});
const {P, S, as, census, delta, test, setup, finish, bearer, verify, key, w, admin} = H;
const route = createWorkspaceConsoleRoute(createWorkspaceConsole(w, verify));
const call = async (who, op, body) => route({method: 'POST', path: '/api/v1/workspace/' + op, authorization: await bearer(who), body});
const now = (ms = 0) => new Date(Date.now() + ms).toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const places = (who, tenant, scope) => as(who, async tx => (await tx`SELECT api.ui_hierarchy_places(${S(who)}, ${tenant}::uuid, ${scope}::uuid) AS r`)[0].r);
const tryPlaces = (who, tenant, scope) => refusal(() => places(who, tenant, scope));
const rowsOf = r => r.rows.map(x => `${x.kind}:${x.label}${x.context_only ? ':ctx' : ''}`).sort();

let ok = false;
try {
    const {A, B, C, D, E} = await setup({A: ['maker', 'builder', 'staff', 'sitestaff', 'oldstaff', 'nogrant'], B: ['bmember'], C: [], D: ['maker'], E: []});
    await H.normalMode();
    for (const a of ['ProvisionLegalEntity', 'ProvisionBusiness', 'CreateSite', 'ConfigureLocation']) await A.grant('builder', a);
    await A.grant('staff', 'RegisterParty');
    const base = {tenant_id: A.T, scope_id: A.R};
    const {PROFILE} = await H.profileCatalog(A, 'hp381');
    const mk = async (op, input, tag) => {
        const r = await call('builder', op, {...base, input, idempotency_key: key(tag)});
        if (r.status !== 200) throw new Error(`${op} ${r.status} ${JSON.stringify(r.body)}`);
        await sleep(300); return r.body.receipt;
    };
    const ent = await mk('provision_legal_entity', {legal_name: 'Synthetic Holdings Ltd', base_currency: 'BDT', jurisdiction_key: 'BD', effective_from: now(-1000)}, 'e');
    const biz1 = await mk('provision_business', {entity_id: ent.entity_id, business_name: 'Synthetic Sweets', profile_version_id: PROFILE.basic, locale: 'BN',
        base_currency: 'BDT', timezone: 'Asia/Dhaka', effective_from: now(-100)}, 'b1');
    const biz2 = await mk('provision_business', {entity_id: ent.entity_id, business_name: 'Synthetic Paint', profile_version_id: PROFILE.basic, locale: 'BN',
        base_currency: 'BDT', timezone: 'Asia/Dhaka', effective_from: now(-100)}, 'b2');
    const site = async (b, name, kind, code) => mk('create_site', {business_id: b.business_id, site_name: name, site_kind: kind, site_code: code, effective_from: now(-50)}, code);
    const s1a = await site(biz1, 'Synthetic Factory', 'FACTORY', 'S1A');
    const s1b = await site(biz1, 'Synthetic Warehouse', 'WAREHOUSE', 'S1B');
    const s1c = await site(biz1, 'Synthetic Old Branch', 'BRANCH', 'S1C');
    const s2a = await site(biz2, 'Synthetic Showroom', 'SHOWROOM', 'S2A');
    const loc = (await as('builder', tx => tx`SELECT * FROM api.configure_location(${S('builder')}, ${A.T}::uuid, ${A.R}::uuid, ${s1a.site_id}::uuid, NULL::uuid,
        'SHELF-1', 'SHELF', NULL::uuid, ${now(-20)}::timestamptz, ${key('loc')})`))[0];
    await sleep(100);
    const scopeOf = async (kind, col, id) => (await admin.unsafe(`SELECT id FROM iam.scope_registry WHERE tenant_id=$1 AND scope_kind=$2 AND ${col}=$3`, [A.T, kind, id]))[0].id;
    const sc = {b1: await scopeOf('BUSINESS', 'business_id', biz1.business_id), b2: await scopeOf('BUSINESS', 'business_id', biz2.business_id),
                s1a: await scopeOf('SITE', 'site_id', s1a.site_id), s1b: await scopeOf('SITE', 'site_id', s1b.site_id),
                s1c: await scopeOf('SITE', 'site_id', s1c.site_id), s2a: await scopeOf('SITE', 'site_id', s2a.site_id),
                ent: await scopeOf('ENTITY', 'entity_id', ent.entity_id), loc: loc.location_scope_id};
    // writer grants at exactly one SITE (fixture rows, as tests/h2112-owner-reads-postgres.mjs writes them): current, expired, revoked
    const siteGrant = (m, action, vt = null, rv = null) => admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,
        scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect) VALUES (${crypto.randomUUID()},${A.T},1,${A.vf},${A.vf},${m},${action},
        ${sc.s1a},NULL,NULL,${A.vf},${vt},${rv},'ALLOW')`;
    for (const a of ['GrantAuthority', 'CreateSite', 'PauseSite']) await siteGrant(A.m.sitestaff, a);
    await siteGrant(A.m.oldstaff, 'GrantAuthority', new Date(Date.now() - 60_000));
    await siteGrant(A.m.oldstaff, 'PauseSite', null, new Date(Date.now() - 60_000));
    // tenant C: the same Owner principal whose root membership has ended; tenant E: whose current root membership is SUSPENDED
    await admin`INSERT INTO iam.membership VALUES (${crypto.randomUUID()},${C.T},1,${C.vf},${C.vf},${P.maker},${C.R},${C.vf},${new Date(Date.now() - 86_400_000)},'ACTIVE')`;
    await admin`INSERT INTO iam.membership VALUES (${crypto.randomUUID()},${E.T},1,${E.vf},${E.vf},${P.maker},${E.R},${E.vf},NULL,'SUSPENDED')`;

    const c0 = await census();
    let root = null;

    await test('HP-T01', async (o, ok) => {
        o.file = FILE ?? 'absent'; ok(!!FILE, 'migrations/NNN_ui_hierarchy_places.sql exists');
        o.ledger = (await admin`SELECT name FROM foundation.migration WHERE name LIKE '%\\_ui\\_hierarchy\\_places.sql'`).map(r => r.name);
        ok(o.ledger.length === 1 && o.ledger[0] === FILE, 'the migration is in the ledger');
        const f = Object.fromEntries((await admin`SELECT p.proname AS f, pg_catalog.pg_get_userbyid(p.proowner) AS owner, coalesce(p.proacl::text,'') AS acl,
            p.prosecdef AS d FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
            WHERE n.nspname='api' AND p.proname IN ('ui_hierarchy_places','_hp_rows','_hp_owner','_ui_owner_reads')`).map(r => [r.f, r]));
        o.functions = f;
        ok(f.ui_hierarchy_places?.owner === 'c10_definer' && f.ui_hierarchy_places.d === true
           && f.ui_hierarchy_places.acl === '{c10_definer=X/c10_definer,c10_app_writer=X/c10_definer}',
           'the read is SECURITY DEFINER, owned by c10_definer, executable by c10_app_writer');
        ok(f._hp_rows?.owner === 'c10_definer' && f._hp_rows.d === false && f._hp_rows.acl === '{c10_definer=X/c10_definer}',
           'the row helper runs as invoker and only c10_definer may execute it');
        ok(!f._hp_owner, 'no Owner predicate of its own: the read reuses 114 api._ui_owner_reads (Directive 03)');
        ok(f._ui_owner_reads?.owner === 'c10_definer' && f._ui_owner_reads.d === false && f._ui_owner_reads.acl === '{c10_definer=X/c10_definer}',
           'the reused 114 Owner predicate runs as invoker and only c10_definer may execute it');
        o.reuse = (await admin`SELECT position('api._ui_owner_reads(p_subject, p_tenant, p_scope)' IN prosrc) > 0 AS r FROM pg_proc
            WHERE oid='api.ui_hierarchy_places(text,uuid,uuid)'::regprocedure`)[0].r;
        ok(o.reuse === true, 'the Owner gate is the 114 predicate');
        o.app_rows = await refusal(() => w.begin(tx => tx`SELECT * FROM api._hp_rows(${A.T}::uuid, ${[sc.s1a]}::uuid[], ${[]}::uuid[], 10)`));
        o.app_owner = await refusal(() => w.begin(tx => tx`SELECT api._ui_owner_reads(${S('maker')}, ${A.T}::uuid, ${A.R}::uuid)`));
        ok(o.app_rows.startsWith('42501:permission denied') && o.app_owner.startsWith('42501:permission denied'), 'c10_app_writer may not call the helpers directly');
        o.unbound = await refusal(() => w.begin(tx => tx`SELECT api.ui_hierarchy_places(${S('maker')}, ${A.T}::uuid, ${A.R}::uuid)`));
        ok(o.unbound.startsWith('42501:'), 'without a bound signed subject the read is refused');
        o.h074 = await refusal(() => as('builder', tx => tx`SELECT * FROM api.ui_business_hierarchy(${S('builder')}, ${A.T}::uuid, ${A.R}::uuid)`));
        ok(o.h074 === 'OK', '074 api.ui_business_hierarchy still admits a hierarchy writer (unchanged)');
        o.ctx_after = await as('maker', async tx => { await tx`SELECT set_config('c10.aud_tenant', 'caller-ctx', true)`;
            await tx`SELECT api.ui_hierarchy_places(${S('maker')}, ${A.T}::uuid, ${A.R}::uuid)`; return (await tx`SELECT current_setting('c10.aud_tenant', true) AS c`)[0].c; });
        ok(o.ctx_after === 'caller-ctx', 'the audit tenant context is restored after a successful read');
    });

    await test('HP-T02', async (o, ok) => {
        root = await places('maker', A.T, A.R);
        o.keys = Object.keys(root).sort(); o.complete = root.complete; o.as_of = root.as_of; o.rows = rowsOf(root);
        ok(JSON.stringify(o.keys) === JSON.stringify(['as_of', 'complete', 'rows', 'scope_id', 'tenant_id']), 'exactly the contract keys, no count or total');
        ok(root.tenant_id === A.T && root.scope_id === A.R && ISO.test(root.as_of), 'tenant, scope and a UTC server as_of');
        ok(root.complete === true, 'the full list at the tenant root is complete');
        ok(JSON.stringify(o.rows) === JSON.stringify(['BUSINESS:Synthetic Paint', 'BUSINESS:Synthetic Sweets', 'BUSINESS:Synthetic shop', 'SITE:Synthetic Factory', 'SITE:Synthetic Old Branch',
           'SITE:Synthetic Showroom', 'SITE:Synthetic Warehouse']), 'the Owner with zero grants sees every business (incl. the fixture catalog business) and site');
        const by = Object.fromEntries(root.rows.map(r => [r.id, r]));
        ok(by[biz1.business_id]?.scope_id === sc.b1 && by[biz1.business_id].parent_id === null && by[biz1.business_id].subkind === 'synthetic-basic-shop'
           && by[biz1.business_id].context_only === false && ISO.test(by[biz1.business_id].effective_from), 'business row: registry scope, no parent, profile key');
        ok(by[s1a.site_id]?.parent_id === biz1.business_id && by[s1a.site_id].scope_id === sc.s1a && by[s1a.site_id].subkind === 'FACTORY'
           && by[s1b.site_id]?.subkind === 'WAREHOUSE' && by[s2a.site_id]?.subkind === 'SHOWROOM' && by[s2a.site_id].parent_id === biz2.business_id
           && by[s1a.site_id].state === 'ACTIVE', 'site rows: parent business, registry scope, site kind classification, lifecycle state');
        ok(root.rows.every(r => Object.keys(r).sort().join() === 'context_only,effective_from,id,kind,label,parent_id,scope_id,state,subkind'),
           'each row carries only the contract fields');
        ok(root.rows.findIndex(r => r.kind === 'SITE') > root.rows.findLastIndex(r => r.kind === 'BUSINESS'), 'businesses first, then sites');
    });

    await test('HP-T03', async (o, ok) => {
        const r = await places('maker', A.T, sc.b1);
        o.rows = rowsOf(r); o.complete = r.complete;
        ok(JSON.stringify(o.rows) === JSON.stringify(['BUSINESS:Synthetic Sweets', 'SITE:Synthetic Factory', 'SITE:Synthetic Old Branch', 'SITE:Synthetic Warehouse']),
           'a business scope: that business and its own sites only');
        ok(r.complete === false && r.scope_id === sc.b1, 'a partial list is never complete');
    });

    await test('HP-T04', async (o, ok) => {
        const r = await places('maker', A.T, sc.s1a);
        o.rows = rowsOf(r); o.complete = r.complete; o.context = r.rows.find(x => x.context_only);
        ok(JSON.stringify(o.rows) === JSON.stringify(['BUSINESS:Synthetic Sweets:ctx', 'SITE:Synthetic Factory']), 'a site scope: the site and its business as context, no sibling');
        ok(o.context && o.context.id === biz1.business_id && o.context.scope_id === null && o.context.state === null && o.context.subkind === null
           && o.context.effective_from === null, 'the context-only parent carries a label only and is never navigable');
        ok(r.rows.find(x => x.kind === 'SITE').parent_id === biz1.business_id && r.complete === false, 'the site points at its context parent; not complete');
    });

    await test('HP-T05', async (o, ok) => {
        o.sitestaff = {site: await tryPlaces('sitestaff', A.T, sc.s1a), business: await tryPlaces('sitestaff', A.T, sc.b1), root: await tryPlaces('sitestaff', A.T, A.R),
                       sibling: await tryPlaces('sitestaff', A.T, sc.s1b)};
        ok(Object.values(o.sitestaff).every(v => v === HELD), 'site writer grants give no hierarchy read anywhere (staff predicate not approved, fail closed)');
        o.builder = await tryPlaces('builder', A.T, A.R);
        ok(o.builder === HELD, 'the root hierarchy writer is refused: no read inferred from writer grants');
        o.staff = await tryPlaces('staff', A.T, A.R); o.nogrant = await tryPlaces('nogrant', A.T, A.R);
        ok(o.staff === HELD && o.nogrant === HELD, 'other members are refused');
    });

    await test('HP-T06', async (o, ok) => {
        o.b_on_a = await tryPlaces('bmember', A.T, A.R);
        o.owner_on_b = await tryPlaces('maker', B.T, B.R);
        o.a_with_b_scope = await tryPlaces('maker', A.T, B.R);
        o.b_scope_on_b_from_a_site = await tryPlaces('maker', B.T, sc.s1a);
        o.unknown = await tryPlaces('maker', A.T, crypto.randomUUID());
        o.entity = await tryPlaces('maker', A.T, sc.ent);
        o.location = await tryPlaces('maker', A.T, sc.loc);
        o.site_id_not_scope = await tryPlaces('maker', A.T, s1a.site_id);
        ok(!!sc.loc && Object.values(o).every(v => v === HELD), 'cross-tenant, unknown, ENTITY, LOCATION and non-registry ids: all the same 42501 refusal');
    });

    await test('HP-T07', async (o, ok) => {
        o.ended = await tryPlaces('maker', C.T, C.R); o.suspended = await tryPlaces('maker', E.T, E.R);
        ok(o.ended === HELD && o.suspended === HELD, 'an ended or suspended Owner membership is not admitted');
        o.before = await tryPlaces('maker', D.T, D.R);
        await admin`UPDATE iam.membership SET valid_to=clock_timestamp() WHERE tenant_id=${D.T} AND principal_id=${P.maker} AND valid_to IS NULL`;
        await sleep(50);
        o.after = await tryPlaces('maker', D.T, D.R);
        ok(o.before === 'OK' && o.after === HELD, 'revocation is seen on the very next call');
        o.oldstaff = {site: await tryPlaces('oldstaff', A.T, sc.s1a), root: await tryPlaces('oldstaff', A.T, A.R)};
        ok(Object.values(o.oldstaff).every(v => v === HELD), 'expired and revoked site grants admit nothing');
    });

    await test('HP-T08', async (o, ok) => {
        o.before = await tryPlaces('maker', A.T, sc.s1c);
        o.end = await refusal(() => admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE tenant_id=${A.T} AND id=${sc.s1c}`);
        await sleep(50);
        o.after = await tryPlaces('maker', A.T, sc.s1c);
        const r = await places('maker', A.T, A.R);
        o.in_root = r.rows.some(x => x.id === s1c.site_id);
        ok(o.before === 'OK' && o.end === 'OK', 'precondition: the site scope was readable and then ended');
        ok(o.after === HELD && !o.in_root, 'an ended site scope is refused directly and leaves the list');
    });

    await test('HP-T10', async (o, ok) => {
        const rows = (rd, cx, lim = 50) => admin`SELECT kind, id, parent_id, context_only FROM api._hp_rows(${A.T}::uuid, ${rd}::uuid[], ${cx}::uuid[], ${lim}::integer)`;
        const lbl = rs => rs.map(r => `${r.kind}:${r.id === biz1.business_id ? 'b1' : r.id === biz2.business_id ? 'b2' : r.id === s1a.site_id ? 's1a'
            : r.id === s1b.site_id ? 's1b' : r.id === s2a.site_id ? 's2a' : r.id}${r.context_only ? ':ctx' : ''}:${r.parent_id === biz1.business_id ? 'p1' : r.parent_id ?? '-'}`);
        o.site_alone = lbl(await rows([sc.s1a], []));
        ok(JSON.stringify(o.site_alone) === JSON.stringify(['SITE:s1a:-']), 'a readable site alone: no business row, parent_id NULL, no sibling');
        o.site_ctx = lbl(await rows([sc.s1a], [sc.b1]));
        ok(JSON.stringify(o.site_ctx) === JSON.stringify(['BUSINESS:b1:ctx:-', 'SITE:s1a:p1']), 'with its business disclosable: a context-only parent');
        o.foreign_ctx = lbl(await rows([sc.s1a], [sc.b2]));
        ok(JSON.stringify(o.foreign_ctx) === JSON.stringify(['SITE:s1a:-']), 'a disclosable business that is not the parent is not shown');
        o.biz_only = lbl(await rows([sc.b1], []));
        ok(JSON.stringify(o.biz_only) === JSON.stringify(['BUSINESS:b1:-']), 'a readable business does not add its sites');
        o.limit = (await rows([sc.b1, sc.s1a, sc.s1b], [], 2)).length;
        ok(o.limit === 2, 'the row cap is applied inside the builder');
        o.other_tenant = (await admin`SELECT count(*)::int AS n FROM api._hp_rows(${B.T}::uuid, ${[sc.b1, sc.s1a]}::uuid[], ${[sc.b1]}::uuid[], 50)`)[0].n;
        ok(o.other_tenant === 0, 'scope ids of another tenant return nothing');
    });

    await test('HP-T09', async (o, ok) => {
        // HP-T08 ended one registry scope by fixture (admin); everything else above was reads and refusals.
        o.changed = delta(c0, await census());
        const allowed = JSON.stringify(o.changed) === '{}';
        ok(allowed, 'no table gained or lost a row: no receipt, audit, grant or command row from any read or refusal');
    });
    ok = true;
} catch (e) {
    H.OUT.setup = {status: 'FAIL', observed: {}, failed: ['exception: ' + (e?.code ? e.code + ':' + e.message : String(e?.message ?? e))]};
}
const passed = await finish('ui_hierarchy_places_postgres');
process.exit(ok && passed ? 0 : 1);
