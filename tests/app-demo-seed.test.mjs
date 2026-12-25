// The demo seed (migrations/NNN_demo_bakery_seed.sql) through the protected batch, on the hosted shape (ui/tests/lib-ui-money.mjs). Checked here:
//   * a clean database, and a database that is armed but has no demo workspace: the batch applies and the seed writes nothing but its ledger row;
//   * the demo workspace: exactly the bakery below, nothing else (no stock, no journal, no order, no money, no method definition);
//   * nothing usable stays: every grant of the seed principal is revoked, no helper function is left, c10_definer is ADMIN only again;
//   * the same file again writes nothing; a seed that is not whole is refused and writes nothing;
//   * every receipt says that it is the seed, each with one occurrence and one audit record, and none names the Owner as its actor;
//   * another workspace gets nothing;
//   * a workspace that somebody used already (units kg and pc, an entity with its own accounts): its units are used, nothing of it changes.
// The seed is rendered alone here, so that the rows counted are its own, whatever files follow it; the slice test applies it with all of them in one unit.
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import test from 'node:test';
import {demoWorkspace,withPostgres,DEMO_KEY,SEED_NUMBER} from '../ui/tests/lib-ui-money.mjs';

if (process.argv.length===2) {
  test('The demo bakery is written once, through the protected batch, and only into the demo workspace',()=>{
    assert.deepEqual(withPostgres('tests/app-demo-seed.test.mjs',[],['flow','bare','armed','used']),{seed:'pass'});
  });
} else await exercise(process.argv[2]);

async function exercise(host) {
  const LEDGER={'foundation.migration':1};
  for (const [db,armed,said] of [['bare',false,'no live synthetic marker'],['armed',true,'no demo workspace']]) {
    const D=await demoWorkspace(host,db);
    try {
      if(armed)await D.arm();
      const before=await D.census(),notices=await D.apply(D.batch(SEED_NUMBER));
      assert.ok(notices.some(n=>n.includes(said)),db+': '+notices.join(' | '));
      assert.deepEqual(D.delta(before,await D.census()),LEDGER,db);
    } finally {await D.end();}
  }

  {
    const D=await demoWorkspace(host,'used'),{admin}=D;
    try {
      await D.arm();await D.signIn();await D.bootstrap();
      const [{id:T}]=await admin`SELECT id FROM sas.tenant WHERE setup_key=${DEMO_KEY}`,entity=uuid();
      await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,base_currency,state,setup_key,jurisdiction_key,effective_from)
        VALUES (${entity},${T},1,now(),now(),'Synthetic entity made by a person','BDT','ACTIVE','a-person','BD',now())`;
      const mine={};
      for(const [code,dimension,digits] of [['kg','MASS',2],['pc','COUNT',0]])[{u:mine[code]}]=await admin`SELECT api._publish_synthetic_unit(${T}::uuid,${code},${dimension},${digits}) u`;
      await admin`SELECT api._publish_synthetic_account(${T}::uuid,${entity}::uuid,'1300','EXPENSE',NULL)`;
      const theirs=()=>admin`SELECT (SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id) FROM mdm.unit u) units,(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM fin.account a WHERE a.entity_id=${entity}) accounts`.then(r=>JSON.stringify(r));
      const kept=await theirs(),before=await D.census();
      assert.ok((await D.apply(D.batch(SEED_NUMBER))).some(n=>n.includes('one bakery, two sites, ten items, one supplier written')));
      const d=D.delta(before,await D.census());
      assert.deepEqual([d['mdm.unit'],d['mdm.item'],d['fin.account'],d['ops.command_receipt']],[undefined,10,11,36]);
      assert.equal(await theirs(),kept);
      assert.deepEqual((await admin`SELECT DISTINCT base_uom_id u FROM mdm.item WHERE tenant_id=${T}`).map(r=>r.u).sort(),Object.values(mine).sort());
    } finally {await D.end();}
  }

  const D=await demoWorkspace(host,'flow'),{admin}=D;
  try {
    await D.arm();await D.signIn();await D.bootstrap();
    // a second workspace beside it, which must stay empty
    const other=uuid();
    await admin`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      SELECT ${other},1,now(),now(),'Synthetic other workspace',plan_version_id,'RESERVED','another-workspace',bootstrap_principal_id,bootstrap_fingerprint FROM sas.tenant WHERE setup_key=${DEMO_KEY}`;
    const [{id:T}]=await admin`SELECT id FROM sas.tenant WHERE setup_key=${DEMO_KEY}`;
    const before=await D.census(),notices=await D.apply(D.batch(SEED_NUMBER)),after=await D.census();
    assert.ok(notices.some(n=>n.includes('one bakery, two sites, ten items, one supplier written')),notices.join(' | '));
    assert.deepEqual(D.delta(before,after),{'aud.audit_record':36,'fin.account':11,'fin.account_role_assignment':9,'fin.fiscal_period':1,'foundation.migration':1,
      'iam.authority_grant':10,'iam.membership':1,'iam.principal':1,'iam.scope_decision':38,'iam.scope_registry':6,'mdm.business_item_profile':10,'mdm.item':10,
      'mdm.party':1,'mdm.party_role':1,'mdm.unit':2,'ops.command_receipt':36,'ops.occurrence':36,'org.business':1,'org.business_entity':1,'org.legal_entity':1,
      'org.locale_policy':1,'org.location':2,'org.site':2});
    assert.equal(Number((await admin`SELECT max(sequence) n FROM foundation.migration`)[0].n),SEED_NUMBER);

    // what it is
    const names=q=>q.then(r=>r.map(x=>Object.values(x).join('|')));
    assert.deepEqual(await names(admin`SELECT site_code,name,state FROM org.site WHERE tenant_id=${T} ORDER BY 1`),['DEMO-1|ডেমো শাখা ১|ACTIVE','DEMO-2|ডেমো শাখা ২|ACTIVE']);
    assert.deepEqual(await names(admin`SELECT s.site_code,l.location_code,l.kind FROM org.location l JOIN org.site s ON s.id=l.site_id WHERE l.tenant_id=${T} ORDER BY 1`),
      ['DEMO-1|STORE-DEMO-1|STORE','DEMO-2|STORE-DEMO-2|STORE']);
    assert.deepEqual(await names(admin`SELECT r.role_key,a.account_code,a.account_kind FROM fin.account_role_assignment r JOIN fin.account a ON a.id=r.account_id WHERE r.tenant_id=${T} ORDER BY 2`),
      ['INVENTORY|1300|ASSET','SUPPLIER_ADVANCE|1400|ASSET','GOODS_RECEIVED_NOT_INVOICED|2100|LIABILITY','SUPPLIER_PAYABLE|2200|LIABILITY','OPENING_EQUITY|3100|EQUITY',
        'COST_OF_GOODS|5100|EXPENSE','STOCK_WASTE|5200|EXPENSE','STOCK_COUNT_DIFFERENCE|5300|EXPENSE','CASH_OVER_SHORT|5400|EXPENSE']);
    assert.deepEqual((await names(admin`SELECT p.roles[1],count(*) n,bool_and(p.can_stock AND p.stock_cost_per_site AND NOT p.negative_stock_allowed AND p.stock_uom_id=i.base_uom_id)
      FROM mdm.business_item_profile p JOIN mdm.item i ON i.id=p.item_id WHERE p.tenant_id=${T} GROUP BY 1 ORDER BY 1`)),['PACKAGING|2|true','RAW_MATERIAL|5|true','SELLABLE|3|true']);
    const [period]=await admin`SELECT to_char(starts_on,'MM-DD') s,to_char(ends_on,'MM-DD') e,state,daterange(starts_on,ends_on,'[]') @> (now() AT TIME ZONE 'Asia/Dhaka')::date today FROM fin.fiscal_period WHERE tenant_id=${T}`;
    assert.deepEqual(period,{s:'07-01',e:'06-30',state:'OPEN',today:true});
    assert.equal((await admin`SELECT count(*)::int n FROM mdm.item WHERE name<>normalize(name,NFC)`)[0].n,0);

    // who wrote it, and that nothing usable stays
    const [w]=await admin`SELECT count(*)::int n,count(DISTINCT actor_id)::int actors,bool_and(p.auth_subject='synthetic-seed/demo-bakery') seed,bool_and(c.contract_version='demo-seed.synthetic.r1') said,
        bool_and((SELECT count(*) FROM aud.audit_record a WHERE a.tenant_id=c.tenant_id AND a.occurrence_id=c.occurrence_id)=1) audited
      FROM ops.command_receipt c JOIN iam.principal p ON p.id=c.actor_id WHERE c.tenant_id=${T}`;
    assert.deepEqual(w,{n:36,actors:1,seed:true,said:true,audited:true});
    // the chart and the fiscal year have no review, and say so (K-159 (2)); nothing in the workspace looks like an approval
    assert.deepEqual(await names(admin`SELECT action_key,result_projection->>'review' AS review,result_projection->>'note' AS note,
        CASE action_key WHEN 'PublishChartOfAccounts' THEN (SELECT count(*) FROM jsonb_each(result_projection->'account_ids')) END accounts
      FROM ops.command_receipt WHERE tenant_id=${T} AND result_projection ? 'review' ORDER BY 1`),
      ['DefineFiscalPeriod|NOT_REVIEWED_DEMO|not reviewed (demo)|','PublishChartOfAccounts|NOT_REVIEWED_DEMO|not reviewed (demo)|11']);
    assert.deepEqual((await admin`SELECT (SELECT count(*)::int FROM pol.review_decision) reviews,(SELECT count(*)::int FROM pol.action_request) requests,
      (SELECT count(*)::int FROM pol.registered_definition) definitions,(SELECT count(*)::int FROM fin.account_plan) plans`)[0],{reviews:0,requests:0,definitions:0,plans:0});
    const [left]=await admin`SELECT (SELECT count(*)::int FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id JOIN iam.principal p ON p.id=m.principal_id
        WHERE p.auth_subject='synthetic-seed/demo-bakery' AND g.revoked_at IS NULL) grants,
      (SELECT count(*)::int FROM pg_proc WHERE proname LIKE '%demo_seed%') functions,
      (SELECT count(*)::int FROM iam.subject_binding) bindings,
      (SELECT bool_or(inherit_option OR set_option) FROM pg_auth_members WHERE roleid='c10_definer'::regrole AND member=${D.OWNER_ROLE}::regrole) definer,
      (SELECT count(*)::int FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id JOIN iam.principal p ON p.id=m.principal_id WHERE p.auth_subject=${D.owner}) owner_grants`;
    assert.deepEqual(left,{grants:0,functions:0,bindings:0,definer:false,owner_grants:17});
    assert.equal((await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${other}`)[0].n,0);

    // once
    const said=await D.again();
    assert.ok(said.some(n=>n.includes('already seeded, whole; nothing written')),said.join(' | '));
    assert.deepEqual(D.delta(after,await D.census()),{});
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;     // damage the seed: one site belongs to nobody any more
      await tx`UPDATE org.business SET setup_key='moved-away' WHERE tenant_id=${T}`;});
    await assert.rejects(D.again(),/HELD: DEMO_SEED_DRIFT/);
    assert.deepEqual(D.delta(after,await D.census()),{});
    process.stdout.write(JSON.stringify({seed:'pass'}));
  } finally {await D.end();}
}
