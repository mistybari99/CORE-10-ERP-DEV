// Disposable cluster only, launched by tests/ej13.py. No public journal command.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';

const [socketDir,database]=process.argv.slice(2);
assert.ok(socketDir?.startsWith('/') && database==='ej13');
const members=['maker','owner',...ROUTE_MEMBERS];
const H=await uiHarness('ej13',members,{socketDir,database});
const {admin,w,key}=H;
try {
    const {A}=await H.setup({A:members});
    await H.normalMode();
    await H.demoMarker();
    const fixture=moneyFixtures(H,A);
    const {PublishBudget:policy}=await fixture.routeMoney(['PublishBudget']);
    const {business}=await H.profileCatalog(A,'ledger');
    const [{entity_id:entity}]=await admin`SELECT entity_id FROM org.business_entity WHERE tenant_id=${A.T} AND business_id=${business}`;
    await A.grant('owner','CreateSite');
    const create=(tx,code)=>tx`SELECT * FROM api.command_create_site(${H.S('owner')},${A.T},${A.R},${business},
        'Synthetic site','SHOP',clock_timestamp(),${code},${key(code)})`;
    const [{site_id:site}]=await H.as('owner',tx=>create(tx,'ONE'));
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const [{dr,cr}]=await admin`SELECT api._publish_synthetic_account(${A.T},${entity},'T01','ASSET',null) AS dr,
      api._publish_synthetic_account(${A.T},${entity},'WH-123','INCOME',null) AS cr`;
    const [{id:occ}]=await admin`SELECT id FROM ops.occurrence WHERE tenant_id=${A.T} ORDER BY created_at DESC LIMIT 1`;
    const [{login}]=await w`SELECT current_user AS login`;
    const [{restricted}]=await admin`SELECT NOT rolsuper AND NOT rolbypassrls AND pg_has_role(oid,'c10_app_writer','member')
        AND NOT pg_has_role(oid,'c10_definer','member') AS restricted FROM pg_roles WHERE rolname=${login}`;
    assert.equal(restricted,true);
    await assert.rejects(w`SELECT * FROM fin.journal_line`,{code:'42501'});
    await assert.rejects(w`SELECT api._post_native_journal(${A.T},${entity},${occ},'Synthetic','direct',${policy},now(),'[]'::jsonb)`,{code:'42501'});

    // Only the fixture can call the private engine. Bind every argument except the
    // two fixed cases to locally generated UUIDs. No application role switch.
    for (const id of [A.T,entity,occ,policy,dr,cr,business,site]) assert.match(id,/^[a-f0-9-]{36}$/);
    await admin.unsafe(`BEGIN;
      CREATE FUNCTION api.ej13_fixture(bad boolean) RETURNS uuid LANGUAGE sql SECURITY DEFINER
      SET search_path=pg_catalog,pg_temp AS $$
        SELECT api._post_native_journal('${A.T}','${entity}','${occ}','Synthetic',
          CASE WHEN bad THEN 'bad' ELSE 'good' END,'${policy}',now(),
          jsonb_build_array(
            jsonb_build_object('account_id','${dr}','business_id','${business}','site_id','${site}',
              'side','DEBIT','transaction_amount','100','currency','USD','fx_rate','2'),
            jsonb_build_object('account_id','${cr}','business_id','${business}','site_id','${site}',
              'side','CREDIT','transaction_amount',CASE WHEN bad THEN '99.99999999' ELSE '100' END,'currency','USD','fx_rate','2')))
      $$;
      ALTER FUNCTION api.ej13_fixture(boolean) OWNER TO c10_definer;
      REVOKE ALL ON FUNCTION api.ej13_fixture(boolean) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION api.ej13_fixture(boolean) TO c10_app_writer;
      COMMIT;`);
    const read=async id=>(await admin`SELECT count(*)::int AS n, sum(debit_base)=200 AND sum(credit_base)=200 AS balanced
      FROM fin.journal_line WHERE journal_id=${id}`)[0];
    let staged,failed;
    async function commit(bad) {
      return H.as('owner',async tx=>{
        if (bad) [ {site_id:staged} ]=await create(tx,'ROLLBACK');
        const [{id}]=await tx`SELECT api.ej13_fixture(${bad}) AS id`;
        const [who]=await tx`SELECT current_user AS login,session_user AS session`;
        assert.equal(who.login,login);
        assert.equal(who.session,login);
        assert.equal((await read(id)).n,0);
        if (bad) failed=id;
        return id; // postgres.js issues real COMMIT only after this callback returns
      });
    }
    // Independent context check. Roll back this probe so the two real COMMITs
    // below each exercise fresh inserts and the default deferred timing.
    const probe=new Error('discard context probe');
    await assert.rejects(H.as('owner',async tx=>{
      const foreign=randomUUID();
      await tx`SELECT set_config('c10.aud_tenant',${foreign},true)`;
      await tx`SELECT api.ej13_fixture(false)`;
      await tx`SET CONSTRAINTS ALL IMMEDIATE`;
      const [{restored}]=await tx`SELECT current_setting('c10.aud_tenant') AS restored`;
      assert.equal(restored,foreign);
      throw probe;
    }),e=>e===probe);
    assert.equal((await admin`SELECT id FROM fin.journal`).length,0);
    const good=await commit(false);
    assert.deepEqual({...await read(good)},{n:2,balanced:true});
    const before=await H.census();
    await assert.rejects(commit(true),{code:'23514',message:'journal_unbalanced'});
    assert.ok(staged && failed && failed!==good);
    assert.equal((await read(failed)).n,0);
    assert.equal((await admin`SELECT id FROM fin.journal WHERE id=${failed}`).length,0);
    assert.equal((await admin`SELECT id FROM org.site WHERE id=${staged}`).length,0);
    assert.deepEqual(H.delta(before,await H.census()),{});
    assert.equal((await read(good)).balanced,true);
} finally {
    await w.end();
    await admin.end();
}
