// The account of goods on the way in the demo bakery (migrations/227_b05_demo_transit_account.sql, K-202 (9)), through the hosted shape
// (ui/tests/lib-ui-money.mjs), as tests/app-demo-sale-accounts.test.mjs checks the four of a sale. The file itself runs in every case; every count is
// read from the tables. Checked here:
//   * no marker, no demo workspace, a demo workspace without the seeded bakery: it applies and writes no account;
//   * the demo workspace: one account, its role, and exactly the records that go with them; nothing usable stays; no right for anybody;
//   * every receipt says what it is; the chart's says that nobody reviewed it; none names the Owner;
//   * once more: nothing; an account a person gave for the business alone stays, and a number in use is not taken.
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import test from 'node:test';
import {demoWorkspace,withPostgres,DEMO_KEY} from '../ui/tests/lib-ui-money.mjs';

const FILE=readdirSync('migrations').find(f=>/^\d{3}_b05_demo_transit_account\.sql$/.test(f)),BEFORE=Number(FILE.slice(0,3))-1;
if (process.argv.length===2) test('The demo bakery gets the account of goods on the way once, and nothing a person decided is changed',()=>{
  assert.deepEqual(withPostgres('tests/app-demo-transit-account.test.mjs',[],['flow','bare','armed','mine']),{accounts:'pass'});
});
else await exercise(process.argv[2]);

async function exercise(host) {
  const file=readFileSync('migrations/'+FILE,'utf8'),run=D=>D.apply(`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${file}\nREVOKE c10_definer FROM CURRENT_USER;`);
  const says=(notices,text)=>assert.ok(notices.includes('demo transit account: '+text),notices.join(' | '));
  const roles=async(admin,T)=>(await admin`SELECT r.role_key,a.account_code,a.account_kind,r.business_id IS NULL whole,r.revision::int rev FROM fin.account_role_assignment r JOIN fin.account a ON a.id=r.account_id
    WHERE r.tenant_id=${T} AND r.role_key ='GOODS_IN_TRANSIT' ORDER BY 2`).map(x=>Object.values(x).join('|'));
  for (const [db,armed,text] of [['bare',false,'no live synthetic marker; nothing written'],['armed',true,'no demo workspace; nothing written']]) {
    const D=await demoWorkspace(host,db);
    try {if(armed)await D.arm();await D.apply(D.batch(BEFORE));const before=await D.census();says(await run(D),text);assert.deepEqual(D.delta(before,await D.census()),{},db);}
    finally {await D.end();}
  }

  const D=await demoWorkspace(host,'flow');
  try {
    const {admin}=D;await D.arm();await D.signIn();await D.bootstrap();await D.apply(D.batch(BEFORE));
    const [{id:T}]=await admin`SELECT id FROM sas.tenant WHERE setup_key=${DEMO_KEY}`,before=await D.census();
    assert.deepEqual(await roles(admin,T),[]);
    says(await run(D),'GOODS_IN_TRANSIT 1700 written');
    const after=await D.census();
    assert.deepEqual(D.delta(before,after),{'aud.audit_record':2,'fin.account':1,'fin.account_role_assignment':1,'iam.authority_grant':2,'iam.membership':1,'iam.principal':1,'iam.scope_decision':2,
      'ops.command_receipt':2,'ops.occurrence':2});
    assert.deepEqual(await roles(admin,T),['GOODS_IN_TRANSIT|1700|ASSET|true|1']);
    const [w]=await admin`SELECT count(*)::int n,bool_and(p.auth_subject='synthetic-seed/demo-transit-account') own,count(*) FILTER (WHERE c.result_projection->>'review'='NOT_REVIEWED_DEMO')::int unreviewed,
        bool_and((SELECT count(*) FROM aud.audit_record a WHERE a.tenant_id=c.tenant_id AND a.occurrence_id=c.occurrence_id AND a.action_key=c.action_key)=1) audited
      FROM ops.command_receipt c JOIN iam.principal p ON p.id=c.actor_id WHERE c.tenant_id=${T} AND c.contract_version='demo-transit-account.synthetic.r1'`;
    assert.deepEqual({...w},{n:2,own:true,unreviewed:1,audited:true});
    const [left]=await admin`SELECT (SELECT count(*)::int FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id JOIN iam.principal p ON p.id=m.principal_id
        WHERE p.auth_subject='synthetic-seed/demo-transit-account' AND (g.revoked_at IS NULL OR g.revoked_at>g.updated_at)) grants,
      (SELECT count(*)::int FROM pg_proc WHERE proname LIKE '%demo_transit%') functions,(SELECT count(*)::int FROM iam.subject_binding) bindings,
      (SELECT bool_or(inherit_option OR set_option) FROM pg_auth_members WHERE roleid='c10_definer'::regrole AND member=${D.OWNER_ROLE}::regrole) definer`;
    assert.deepEqual({...left},{grants:0,functions:0,bindings:0,definer:false});
    says(await run(D),'goods on the way have an account already; nothing written');assert.deepEqual(D.delta(after,await D.census()),{});
  } finally {await D.end();}

  // a person was there first
  const M=await demoWorkspace(host,'mine');
  try {
    const m=M.admin;await M.arm();await M.signIn();await M.bootstrap();await M.apply(M.batch(BEFORE));
    const [{t:T,e:E,b:B}]=await m`SELECT e.tenant_id t,e.id e,b.id b FROM org.legal_entity e JOIN org.business b ON b.tenant_id=e.tenant_id AND b.setup_key=e.setup_key WHERE e.setup_key='demo-seed/bakery'`;
    // the seeded bakery under another key: the file does not know it, and leaves it alone
    const rename=(from,to)=>m.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE org.legal_entity SET setup_key=${to} WHERE setup_key=${from}`;});
    await rename('demo-seed/bakery','a-person');says(await run(M),'no seeded bakery; nothing written');
    assert.deepEqual(await roles(m,T),[]);assert.equal((await m`SELECT count(*)::int n FROM fin.account WHERE tenant_id=${T} AND account_code='1700'`)[0].n,0);
    await rename('a-person','demo-seed/bakery');
    // 1700 in use for something else: the next number is taken (setup rows)
    const account=async(code,kind)=>(await m`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL) id`)[0].id;
    const give=async(role,acc,business)=>m.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,predecessor_id,command_receipt_id,synthetic_marker_id)
        SELECT ${uuid()},a.tenant_id,1,now(),now(),a.entity_id,${business},${role},a.id,1,now(),NULL,c.id,a.synthetic_marker_id FROM fin.account a JOIN ops.command_receipt c ON c.tenant_id=a.tenant_id
          AND NOT EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.command_receipt_id=c.id) WHERE a.id=${acc} LIMIT 1`;});
    await account('1700','ASSET');let before=await M.census();says(await run(M),'GOODS_IN_TRANSIT 1710 written');
    const d=M.delta(before,await M.census());assert.deepEqual([d['fin.account'],d['fin.account_role_assignment'],d['ops.command_receipt'],d['aud.audit_record']],[1,1,2,2]);
    assert.deepEqual(await roles(m,T),['GOODS_IN_TRANSIT|1710|ASSET|true|1']);
    // an account that a person gave for the business alone stays, and none is made beside it
    await m.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.account_role_assignment WHERE tenant_id=${T} AND role_key='GOODS_IN_TRANSIT'`;});
    await give('GOODS_IN_TRANSIT',await account('1900','ASSET'),B);before=await M.census();
    says(await run(M),'goods on the way have an account already; nothing written');assert.deepEqual(M.delta(before,await M.census()),{});
    assert.deepEqual(await roles(m,T),['GOODS_IN_TRANSIT|1900|ASSET|false|1']);
  } finally {await M.end();}
  process.stdout.write(JSON.stringify({accounts:'pass'}));
}
