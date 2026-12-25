// Center H-21.36 (1), H-21.37 (1)(2), Owner E-123: the Owner reads every workspace of his account, whoever set it up, and nobody else gains
// anything (migration h2136_workspace_owner). Throwaway synthetic database only; every read goes through the production route with the restricted
// application login. Workspaces:
//   HOME   the one the preview sets up for the Owner           PROV   provisioned for the Owner by an operator (api.provision_independent_tenant)
//   OTHER  of his account, set up under another principal       RIVAL  another customer's; he is also staff in HOME and OTHER
//   GUEST  another customer's, where the Owner is only staff at the root: never recorded as his (migration owner_step_named)
// Checked: before the owner is recorded OTHER refuses him; the one-time step records exactly OTHER and is safe to repeat; then he reads
// everything in each; staff, the one who set OTHER up, the other customer, an ended or suspended owner and an outsider do not;
// no application role can record an owner, a row cannot be changed, reading gives no right to write, and without the marker it is HELD.
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness, refusal} from '../ui/tests/lib-ui.mjs';
import {world} from './lib-settings-flow.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {platformGrant, syntheticRoot} from './lib-synthetic-root.mjs';
import {CONSOLE_OPS, createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';

if (process.argv.length === 2) {
  test('The Owner reads every workspace of his account, and nobody else gains anything', () => {
    const result = JSON.parse(execFileSync('python3', ['-c', String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-owner-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_owner')
        psql(run_pg.migration_sql(Path('migrations')),db='app_owner')
        subprocess.run(['node','tests/app-owner-reads-all-workspaces.test.mjs',str(sock),'app_owner'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`], {encoding: 'utf8'}));
    assert.equal(result.owner, 'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir, database) {
  // maker is the Owner of the account
  const H = await uiHarness('ow', ['creator', 'rival', 'staff', 'operator', 'opReview', 'heir', 'outsider'], {socketDir, database});
  const {admin, w, bearer, verify, key, P, S, PLAN, as} = H;
  const route = createWorkspaceConsoleRoute(createWorkspaceConsole(w, verify));
  const call = async (who, x, op, input = {}, scope = x.R) => route({method: 'POST', path: '/api/v1/workspace/' + op, authorization: await bearer(who),
    body: {tenant_id: x.T, scope_id: scope, input, ...(CONSOLE_OPS[op].kind === 'command' ? {idempotency_key: key(op)} : {})}});
  try {
    const {HOME, RIVAL0} = await H.setup({HOME: ['maker', 'staff', 'rival'], RIVAL0: []});
    await admin`UPDATE sas.tenant SET setup_key='demo-preview-owner' WHERE id=${HOME.T}`;
    const setUpBy = (who, tag, members) => world(admin, {...P, me: P.maker, maker: P[who]}, PLAN, tag, members);
    const OTHER = await setUpBy('creator', 'other', ['me', 'creator', 'staff', 'rival', 'heir']);
    const RIVAL = await setUpBy('rival', 'rival', ['rival']);
    const GUEST = await setUpBy('rival', 'guest', ['me', 'rival']);
    await admin`UPDATE sas.tenant SET setup_key='setup-demo-foods' WHERE id=${OTHER.T}`;
    // ---- without the marker nothing is recorded
    const step = async () => (await admin`SELECT iam.record_preview_owner_workspaces() AS n`)[0].n;
    const record = (x, who, reason = 'synthetic test') => refusal(() => admin`SELECT iam.record_workspace_owner(${x.T}::uuid,${P[who]}::uuid,${reason})`);
    const rows = async () => (await admin`SELECT tenant_id, seq, principal_id FROM iam.workspace_owner ORDER BY recorded_at`).map(r => [r.tenant_id, r.seq, r.principal_id]);
    assert.equal(await step(), 0);
    assert.match(await record(OTHER, 'maker'), /^55000:HELD: WORKSPACE_OWNER_SYNTHETIC_ONLY/);
    assert.deepEqual(await rows(), []);
    await H.normalMode();
    // PROV: the public provisioning command, carried out by an operator after another one's review; the Owner is the first owner it was reserved for
    const PROV = {T: uuid(), R: uuid()}, since = new Date(Date.now() - 86_400_000);
    await admin.begin(async tx => {
      await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
        VALUES (${PROV.T},1,${since},${since},'Synthetic provisioned',${PLAN},'RESERVED','ow-provisioned',${P.maker},${'3'.repeat(64)})`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${PROV.R},${PROV.T},'TENANT',${since})`;
      await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${PROV.T}`;
    });
    const consent = (await makeFixtures(admin, P.maker).seedEvidence(PROV.T, PROV.R, new Date(Date.now() - 3_600_000), {key: 'ow', body: '{"consent":"synthetic"}'})).artifact;
    const root = await syntheticRoot(admin);
    for (const [who, c] of [['operator', 'ProvisionTenant'], ['opReview', 'ReviewTenantProvisioning'], ['operator', 'TransitionActivationLane'], ['opReview', 'ReviewActivationLane']])
      await platformGrant(admin, root, {principal: P[who], capability: c});
    const reviewed = async (action, digest) => (await as('opReview', tx => tx`SELECT review_id FROM api.review_platform_command(${S('opReview')},${action},${digest},'APPROVE','synthetic review',${new Date(Date.now() + 3_600_000)})`))[0].review_id;
    const [{d: lane}] = await admin`SELECT api._lane_request_digest('INDEPENDENT_ONBOARDING','ACTIVE',0::bigint)::text AS d`, laneReview = await reviewed('TransitionActivationLane', lane);
    await as('operator', tx => tx`SELECT * FROM api.transition_activation_lane(${S('operator')},'INDEPENDENT_ONBOARDING','ACTIVE',0::bigint,${laneReview}::uuid,${key('lane')})`);
    const [{d: ask}] = await admin`SELECT api._independent_provisioning_digest(${PROV.T}::uuid,${consent}::uuid)::text AS d`, review = await reviewed('ProvisionTenant', ask);
    await as('operator', tx => tx`SELECT * FROM api.provision_independent_tenant(${S('operator')},${PROV.T}::uuid,${review}::uuid,${consent}::uuid,${key('prov')})`);
    assert.equal((await admin`SELECT count(*)::int AS n FROM iam.owner_bootstrap WHERE tenant_id=${PROV.T} AND principal_id=${P.maker}`)[0].n, 1);

    // ---- a business and a site in OTHER, made by a member with the grants; the Owner has none there
    for (const a of ['ProvisionLegalEntity', 'ProvisionBusiness', 'CreateSite']) await OTHER.grant('creator', a);
    const {PROFILE} = await H.profileCatalog(OTHER, 'ow');
    const make = async (op, input) => {const r = await call('creator', OTHER, op, input); assert.equal(r.status, 200, op + JSON.stringify(r.body)); return r.body.receipt;};
    const at = () => new Date(Date.now() - 50).toISOString(), wait = () => new Promise(r => setTimeout(r, 300));
    const entity = await make('provision_legal_entity', {legal_name: 'Synthetic Holdings Ltd', base_currency: 'BDT', jurisdiction_key: 'BD', effective_from: at()}); await wait();
    const business = await make('provision_business', {entity_id: entity.entity_id, business_name: 'Synthetic Bakery', profile_version_id: PROFILE.basic, locale: 'BN',
      base_currency: 'BDT', timezone: 'Asia/Dhaka', effective_from: at()}); await wait();
    const site = await make('create_site', {business_id: business.business_id, site_name: 'Synthetic Shop', site_kind: 'SHOP', site_code: 'S1', effective_from: at()});
    const [{id: siteScope}] = await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${OTHER.T} AND site_id=${site.site_id} AND scope_kind='SITE'`;

    // ---- every read that needs no input, and the paged reads of the first slice for one business
    const plain = Object.entries(CONSOLE_OPS).filter(([, o]) => o.kind === 'read' && o.outcome !== 'HELD' && Object.values(o.fields).every(f => typeof f === 'string' && f.endsWith('?')));
    const reads = plain.map(([op]) => [op, {}]);
    for (const must of ['hierarchy', 'my_requests', 'reviews', 'status', 'b04_books', 'opening_staging', 'support']) assert.ok(reads.some(([op]) => op === must), must);
    const slice = [['journals', {business_id: business.business_id}], ['trial_balance', {business_id: business.business_id}], ['stock_on_hand', {business_id: business.business_id}],
      ['stock_valuation', {business_id: business.business_id}], ['purchase_requests', {site_id: site.site_id}]];
    // the reads every member of the workspace had before; every other one is for a grant holder or the Owner
    const open = new Set(['status', 'lifecycle', 'resource', 'openings', 'my_requests', 'work_context']);
    const refused = async (who, x, list, scope) => {const out = []; for (const [op, input] of list) {const r = await call(who, x, op, input, scope); if (r.status !== 200) out.push(op + ' ' + r.status);} return out;};
    const closed = async (who, x, list, scope) => {for (const [op, input] of list) if (!open.has(op)) assert.equal((await call(who, x, op, input, scope)).status, 403, who + ' ' + op);};

    // ---- before: OTHER refuses the Owner, as the preview did
    assert.equal((await call('maker', OTHER, 'hierarchy')).status, 403);
    // ---- the one-time step: exactly the workspace that was set up under another principal, once
    assert.equal(await step(), 1);
    assert.deepEqual(await rows(), [[OTHER.T, 1, P.maker]]);
    assert.equal(await step(), 0);
    // where he is only staff he still is only staff, and the customer keeps his own reads
    await closed('maker', GUEST, reads);
    assert.deepEqual(await refused('rival', GUEST, reads), []);

    // ---- the Owner reads everything in each of his workspaces
    for (const [name, x] of Object.entries({HOME, OTHER, PROV})) assert.deepEqual(await refused('maker', x, reads), [], name);
    assert.deepEqual(await refused('maker', OTHER, slice), []);
    const seen = (await call('maker', OTHER, 'hierarchy')).body.rows.map(r => r.kind);
    assert.ok(['ENTITY', 'BUSINESS', 'SITE'].every(k => seen.includes(k)));
    const people = async (who, scope) => (await call(who, OTHER, 'staff', {}, scope)).status;
    assert.equal(await people('maker', siteScope), 200, 'and at a place below the root');
    // the support screen is about the whole workspace: it answers at the root only, for the Owner too
    assert.equal((await call('maker', OTHER, 'support', {}, siteScope)).status, 403);

    // ---- and nobody else: staff, the other customer who is staff here, the one who set OTHER up (his own grants stay his), an outsider
    for (const who of ['staff', 'rival', 'outsider']) for (const x of [HOME, OTHER]) await closed(who, x, reads);
    await closed('creator', OTHER, reads.filter(([op]) => op !== 'hierarchy'));
    for (const who of ['staff', 'rival', 'creator', 'outsider']) {await closed(who, OTHER, slice); assert.equal(await people(who, siteScope), 403, who);}
    await closed('maker', RIVAL, reads);
    assert.deepEqual(await refused('rival', RIVAL, reads), [], 'the other customer still reads his own');
    assert.equal((await call('maker', {T: RIVAL.T, R: HOME.R}, 'hierarchy')).status, 403);
    for (const [t, r] of [[OTHER.T, HOME.R], [OTHER.T, RIVAL.R], [RIVAL.T, OTHER.R]]) assert.equal((await call('maker', {T: t, R: r}, 'staff')).status, 403, 'a place of another workspace');

    // ---- reading gives no right to write
    for (const [who, x] of [['maker', OTHER]]) {
      const r = await call(who, x, 'provision_legal_entity', {legal_name: 'Not allowed Ltd', base_currency: 'BDT', jurisdiction_key: 'BD', effective_from: at()});
      assert.equal(r.status, 403);
    }
    assert.match(await refusal(() => as('maker', tx => tx`SELECT * FROM api.choose_first_owner_actions(${S('maker')},${OTHER.T}::uuid,ARRAY['RegisterParty'],${key('f')})`)),
      /first_owner_choice_requires_bootstrap_principal/);

    // ---- who may record an owner: no application role; a row stays as it was written
    for (const sql of ['SELECT * FROM iam.workspace_owner', `SELECT iam.workspace_owner('${OTHER.T}')`, `SELECT iam.record_workspace_owner('${OTHER.T}','${P.staff}','x')`,
      'SELECT iam.record_preview_owner_workspaces()', `INSERT INTO iam.workspace_owner (id,tenant_id,seq,principal_id,reason) VALUES (gen_random_uuid(),'${OTHER.T}',2,'${P.staff}','x')`])
      assert.match(await refusal(() => as('staff', tx => tx.unsafe(sql))), /^42501:/, sql);
    for (const sql of ["UPDATE iam.workspace_owner SET reason='x'", 'DELETE FROM iam.workspace_owner', 'TRUNCATE iam.workspace_owner']) assert.notEqual(await refusal(() => admin.unsafe(sql)), 'OK', sql);
    const [acl] = await admin`SELECT (SELECT count(*)::int FROM unnest(ARRAY['iam.record_workspace_owner(uuid,uuid,text)','iam.record_preview_owner_workspaces()']) f,
        unnest(ARRAY['c10_app_writer','c10_app_reader','c10_definer']) r WHERE has_function_privilege(r,f::regprocedure,'EXECUTE')) AS runs,
      (SELECT count(*)::int FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) k, unnest(ARRAY['c10_app_writer','c10_app_reader','c10_definer']) r WHERE has_table_privilege(r,'iam.workspace_owner',k)) AS writes`;
    assert.deepEqual({...acl}, {runs: 0, writes: 0});
    assert.equal(await record(OTHER, 'outsider'), '23514:workspace_owner_not_a_current_member');
    assert.equal(await record(OTHER, 'maker', '  '), 'OK', 'he already is the Owner: nothing is written');
    assert.match(await record(OTHER, 'heir', '  '), /^23514:/);

    // ---- the newest row counts: a new Owner reads, the one before him no longer
    assert.equal(await record(OTHER, 'heir'), 'OK');
    assert.equal((await call('heir', OTHER, 'hierarchy')).status, 200);
    await closed('maker', OTHER, reads);
    assert.equal(await record(OTHER, 'maker'), 'OK');
    assert.deepEqual((await rows()).map(r => r[1]), [1, 2, 3]);
    assert.equal((await call('maker', OTHER, 'hierarchy')).status, 200);
    // ---- an Owner whose membership is suspended or has ended reads nothing
    await admin`UPDATE iam.membership SET state='SUSPENDED' WHERE id=${OTHER.m.me}`;
    await closed('maker', OTHER, reads);
    await admin`UPDATE iam.membership SET state='ACTIVE' WHERE id=${OTHER.m.me}`;
    assert.equal((await call('maker', OTHER, 'hierarchy')).status, 200);
    await admin`UPDATE iam.membership SET valid_to=now() WHERE id=${OTHER.m.me}`;
    await closed('maker', OTHER, [...reads, ...slice]);
    await closed('creator', OTHER, reads.filter(([op]) => op !== 'hierarchy'));
    assert.ok(RIVAL0.T);
    process.stdout.write(JSON.stringify({owner: 'pass'}));
  } finally {
    await w.end({timeout: 5}); await admin.end({timeout: 5});
  }
}
