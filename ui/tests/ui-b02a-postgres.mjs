// UI slice B02-A (workspace status, own authority, staff and authority): UI-01 reads and the console route over the REAL writers.
// Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only. The route and adapter run in-process
// exactly as the server composes them (createWorkspaceConsoleRoute(createWorkspaceConsole(sql, verify))).
//   UA-01 status: a current root member reads its workspace (name, state, version, scope kind, synthetic marker); a non-member, another
//         tenant's scope and an unbound call are refused 42501; nothing is written.
//   UA-02 my_authority: the caller's OWN facts (ROOT_ALLOW_FACT with the grant's end, NO_CURRENT_GRANT, DENY_FACT); a non-member is refused;
//         an invalid action list is 23514; nothing is written.
//   UA-03 staff: GrantAuthority or RevokeAuthority at the scope reads members, grants and the grantable-action registry; neither is refused;
//         no row carries a provider subject; nothing is written.
//   UA-04 route end-to-end: grant_authority commits (receipt), the same key replays (REPLAYED, nothing new), the grantee's fact becomes
//         ROOT_ALLOW_FACT; revoke_authority commits and the fact ends; an unauthorized caller gets not_authorized and nothing is written;
//         the HELD op grant_authority_below_root is refused before the database.
// Usage: node ui/tests/ui-b02a-postgres.mjs <unix-socket-dir> <database>
import {uiHarness,one,refusal} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uia',['owner','staff','other','outsider'],{socketDir,database});
const {admin,w,S,as,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
let ok=false;
try{
  const {A,B}=await setup({A:['owner','staff','other'],B:['outsider']});
  await H.demoMarker();   // UI-00: commands need the DEMO environment marker (refusal without it: ui/tests/ui-00-postgres.mjs)
  for(const a of ['GrantAuthority','RevokeAuthority'])await A.grant('owner',a);
  await A.grant('other','ReviewAction',{effect:'DENY'});
  await A.grant('staff','RevokeAuthority');
  await test('UA-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','status',{tenant_id:A.T,scope_id:A.R});
    o.status=r.status;o.row=r.body?.rows?.[0];
    if(r.status!==200)o.direct=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.ui_workspace_status(${S('owner')},${A.T}::uuid,${A.R}::uuid)`));
    ok(r.status===200&&r.body.rows.length===1&&r.body.rows[0].tenant_state==='ACTIVE'&&r.body.rows[0].scope_kind==='TENANT'&&typeof r.body.rows[0].synthetic==='boolean','member reads');
    o.outsider=(await call('outsider','status',{tenant_id:A.T,scope_id:A.R})).body;
    ok(o.outsider?.code==='not_authorized','non-member refused');
    o.crossScope=(await call('owner','status',{tenant_id:A.T,scope_id:B.R})).body;
    ok(o.crossScope?.code==='not_authorized','another tenant scope refused');
    o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.ui_workspace_status(${S('owner')},${A.T}::uuid,${A.R}::uuid)`));
    ok(o.unbound.startsWith('42501:')||o.unbound.startsWith('55000:'),'unbound refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UA-02',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['GrantAuthority','ReviewAction','RevokeAuthority']}});
    const f=Object.fromEntries((r.body.rows??[]).map(x=>[x.action_key,x]));o.facts=Object.fromEntries(Object.entries(f).map(([k,v])=>[k,v.fact]));
    ok(f.GrantAuthority?.fact==='ROOT_ALLOW_FACT'&&f.GrantAuthority.allowed===true,'own allow fact');
    ok(f.ReviewAction?.allowed===false,'no grant, not allowed');
    const d=await call('other','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}});
    o.deny=d.body.rows?.[0]?.fact;ok(o.deny==='DENY_FACT','deny fact reported');
    o.outsider=(await call('outsider','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}})).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.invalid=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.ui_my_authority(${S('owner')},${A.T}::uuid,${A.R}::uuid,${['bad key']}::text[])`));
    ok(o.invalid.startsWith('23514:'),'invalid list refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UA-03',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','staff',{tenant_id:A.T,scope_id:A.R});
    const rows=r.body.rows??[];o.kinds=[...new Set(rows.map(x=>x.kind))].sort();
    ok(r.status===200&&rows.filter(x=>x.kind==='MEMBER').length===3&&rows.some(x=>x.kind==='GRANT'&&x.action_key==='GrantAuthority'&&x.state==='CURRENT'),'members and grants');
    ok(rows.some(x=>x.kind==='ACTION'&&x.action_key==='SuspendTenant'&&x.state==='HELD'),'grantable registry with HELD rows');
    ok(!JSON.stringify(rows).includes('synthetic-'),'no provider subject in rows');
    o.revokeOnly=(await call('staff','staff',{tenant_id:A.T,scope_id:A.R})).status;ok(o.revokeOnly===200,'RevokeAuthority holder reads');
    o.neither=(await call('other','staff',{tenant_id:A.T,scope_id:A.R})).body;ok(o.neither?.code==='not_authorized','neither refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UA-04',async(o,ok)=>{
    const staffPrincipal=H.P.staff,from=new Date(Date.now()+1000).toISOString(),to=new Date(Date.now()+7*86_400_000).toISOString();
    const input={subject_id:staffPrincipal,action_key:'ReviewAction',valid_from:from,valid_to:to,effect:'ALLOW',delegable:false};
    const k=key('grant');
    const g=await call('owner','grant_authority',{tenant_id:A.T,scope_id:A.R,input,idempotency_key:k});
    o.grant=g.body;ok(g.status===200&&g.body.status==='COMMITTED'&&g.body.receipt.state==='COMMITTED'&&typeof g.body.receipt.grant_id==='string','grant committed with receipt');
    const c1=await census();
    const again=await call('owner','grant_authority',{tenant_id:A.T,scope_id:A.R,input,idempotency_key:k});
    o.replay=again.body.status;ok(again.body.status==='REPLAYED'&&again.body.receipt.grant_id===g.body.receipt.grant_id,'replay returns the original');
    o.replayChanged=delta(c1,await census());ok(empty(o.replayChanged),'replay writes nothing');
    await new Promise(r=>setTimeout(r,1200));
    const f=await call('staff','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}});
    o.after=f.body.rows?.[0];ok(f.body.rows?.[0]?.fact==='ROOT_ALLOW_FACT'&&f.body.rows[0].valid_to,'grantee now holds it, with its end');
    const c2=await census();
    const denied=await call('other','revoke_authority',{tenant_id:A.T,scope_id:A.R,input:{grant_id:g.body.receipt.grant_id,reason:'synthetic test'},idempotency_key:key('rv')});
    o.denied=denied.body;ok(denied.body.code==='not_authorized','unauthorized revoke refused');
    o.deniedChanged=delta(c2,await census());ok(Object.keys(o.deniedChanged).every(t=>t==='iam.scope_decision'),'refusal writes no grant, receipt or audit');
    const rv=await call('owner','revoke_authority',{tenant_id:A.T,scope_id:A.R,input:{grant_id:g.body.receipt.grant_id,reason:'synthetic test: access ended'},idempotency_key:key('rv')});
    o.revoke=rv.body;ok(rv.status===200&&rv.body.status==='COMMITTED','revoke committed');
    const f2=await call('staff','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}});
    o.afterRevoke=f2.body.rows?.[0]?.fact;ok(f2.body.rows?.[0]?.allowed===false,'fact ended');
    const c3=await census();
    const held=await call('owner','grant_authority_below_root',{tenant_id:A.T,scope_id:A.R,input:{},idempotency_key:key('h')});
    o.held=held.body;ok(held.status===403&&held.body.code==='held'&&held.body.reason==='SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED','held op refused before the database');
    o.heldChanged=delta(c3,await census());ok(empty(o.heldChanged),'held op writes nothing');
  });
}catch(e){H.OUT.setup={status:'FAIL',failed:['setup: '+(e?.code?e.code+':':'')+(e?.message??e)]};}
finally{ok=await finish('ui_b02a_postgres');}
process.exit(ok?0:1);
