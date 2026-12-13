// UI slice B02-F (members and reviewer roles): the UI-10 read and the console route over the REAL 048 AddMember and 051 RegisterRoleKey /
// AssignRoleKey writers. Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only. Bootstrap
// (tenants, memberships, starting grants) is FIXTURE setup as every merged suite does it; roles, assignments and the new member go through
// the console route.
//   UF-01 roles read: a holder of RegisterRoleKey or AssignRoleKey reads the role keys, the assignments and the current members; a member
//         without either and a non-member are refused 42501; nothing is written.
//   UF-02 RegisterRoleKey: a reviewer role commits with a receipt, the same key replays it, the list shows it; the same role key again is
//         a conflict with the rule named; a kind other than REVIEWER is refused before the database.
//   UF-03 AssignRoleKey: giving the role to a member (version 0) commits version 1 and the list shows it current; version 0 again is
//         refused (rule named); giving it to yourself is refused 42501; taking it back (version 1, reason) gives version 2 and the list shows it
//         ended; a role that is not registered is refused (rule named).
//   UF-04 AddMember: an active person from elsewhere is added (receipt), the same key replays it, adding them again is a conflict (rule
//         named), a member without AddMember is refused 42501 and nothing is written.
// Usage: node ui/tests/ui-b02f-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uif',['owner','staff','outsider','newcomer'],{socketDir,database});
const {P,census,delta,test,setup,finish,bearer,verify,key,w}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
let ok=false;
try{
  const {A}=await setup({A:['owner','staff'],B:['outsider','newcomer']});
  await H.normalMode();
  for(const a of ['RegisterRoleKey','AssignRoleKey','AddMember'])await A.grant('owner',a);
  const base={tenant_id:A.T,scope_id:A.R};
  const list=async()=>(await call('owner','roles',base)).body.rows??[];

  await test('UF-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','roles',base);o.status=r.status;o.rows=r.body.rows;
    const members=(r.body.rows??[]).filter(x=>x.kind==='MEMBER').map(x=>x.principal_id);
    ok(r.status===200&&members.includes(P.staff)&&members.includes(P.owner),'holder reads the current members');
    ok(!(r.body.rows??[]).some(x=>x.kind==='ROLE'),'no role yet');
    o.staff=(await call('staff','roles',base)).body;ok(o.staff?.code==='not_authorized','member without a role action refused');
    o.outsider=(await call('outsider','roles',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });

  await test('UF-02',async(o,ok)=>{
    const k=key('role');
    const r=await call('owner','register_role_key',{...base,input:{reviewer_role:'stock_checker',role_kind:'REVIEWER'},idempotency_key:k});o.register=r.body;
    ok(r.status===200&&r.body.status==='COMMITTED'&&typeof r.body.receipt?.role_key_id==='string','role registered with a receipt');
    const again=await call('owner','register_role_key',{...base,input:{reviewer_role:'stock_checker',role_kind:'REVIEWER'},idempotency_key:k});o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.role_key_id===r.body.receipt?.role_key_id,'same key replays');
    const row=(await list()).find(x=>x.kind==='ROLE'&&x.reviewer_role==='stock_checker');o.row=row;ok(row?.role_kind==='REVIEWER','list shows the role');
    o.dup=(await call('owner','register_role_key',{...base,input:{reviewer_role:'stock_checker',role_kind:'REVIEWER'},idempotency_key:key('role')})).body;
    ok(o.dup.code==='conflict'&&o.dup.reason==='role_key_already_registered','same role key again: conflict, rule named');
    o.kind=(await call('owner','register_role_key',{...base,input:{reviewer_role:'boss',role_kind:'OWNER'},idempotency_key:key('role')})).body;
    ok(o.kind.code==='invalid_request','other kind refused before the database');
  });

  await test('UF-03',async(o,ok)=>{
    const give={reviewer_role:'stock_checker',principal_id:P.staff,expected_version:0};
    const g=await call('owner','assign_role',{...base,input:give,idempotency_key:key('assign')});o.assign=g.body;
    ok(g.body.status==='COMMITTED'&&g.body.receipt?.operation==='ASSIGN'&&Number(g.body.receipt?.version)===1,'role given: version 1');
    let row=(await list()).find(x=>x.kind==='ASSIGNMENT'&&x.principal_id===P.staff);o.row1=row;
    ok(row?.holds_role===true&&row.operation==='ASSIGN'&&Number(row.version)===1,'list shows it current');
    o.stale=(await call('owner','assign_role',{...base,input:give,idempotency_key:key('assign')})).body;
    ok(o.stale.code==='refused_invalid'&&o.stale.reason==='role_assignment_version_conflict','version 0 again refused, rule named');
    o.self=(await call('owner','assign_role',{...base,input:{...give,principal_id:P.owner},idempotency_key:key('assign')})).body;
    ok(o.self.code==='not_authorized','giving a role to yourself refused');
    const t=await call('owner','revoke_role',{...base,input:{reviewer_role:'stock_checker',principal_id:P.staff,expected_version:1,reason:'Moved to another shop'},idempotency_key:key('revoke')});
    o.revoke=t.body;ok(t.body.status==='COMMITTED'&&t.body.receipt?.operation==='REVOKE'&&Number(t.body.receipt?.version)===2,'role taken back: version 2');
    row=(await list()).find(x=>x.kind==='ASSIGNMENT'&&x.principal_id===P.staff);o.row2=row;
    ok(row?.holds_role===false&&row.operation==='REVOKE'&&row.reason==='Moved to another shop','list shows it ended with the reason');
    o.unknown=(await call('owner','assign_role',{...base,input:{...give,reviewer_role:'not_a_role'},idempotency_key:key('assign')})).body;
    ok(o.unknown.code==='refused_invalid'&&o.unknown.reason==='role_key_not_registered','unregistered role refused, rule named');
  });

  await test('UF-04',async(o,ok)=>{
    const k=key('member');
    const m=await call('owner','add_member',{...base,input:{principal_id:P.newcomer},idempotency_key:k});o.add=m.body;
    ok(m.body.status==='COMMITTED'&&typeof m.body.receipt?.membership_id==='string','person added with a receipt');
    const again=await call('owner','add_member',{...base,input:{principal_id:P.newcomer},idempotency_key:k});o.replay=again.body.status;
    ok(again.body.status==='REPLAYED','same key replays');
    const members=(await list()).filter(x=>x.kind==='MEMBER').map(x=>x.principal_id);ok(members.includes(P.newcomer),'list shows the new member');
    o.twice=(await call('owner','add_member',{...base,input:{principal_id:P.newcomer},idempotency_key:key('member')})).body;
    ok(o.twice.code==='conflict'&&o.twice.reason==='member_already_current','adding again: conflict, rule named');
    const c0=await census();
    o.staff=(await call('staff','add_member',{...base,input:{principal_id:P.outsider},idempotency_key:key('member')})).body;
    ok(o.staff.code==='not_authorized','member without AddMember refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  ok=true;
}finally{
  const pass=await finish('ui_b02f_postgres');
  process.exit(ok&&pass?0:1);
}
