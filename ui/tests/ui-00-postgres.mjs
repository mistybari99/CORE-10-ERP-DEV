// UI-00 (MC04 2026-12-11 §7/§8): the DEMO environment marker and the console's fail-closed DEMO gate (UI-01 status fields, UI-06 gate).
// Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only; route and adapter in-process as the server composes them.
//   U0-01 no marker: status says UNVERIFIED with every DEMO-ENV-r1 field false; a command the caller is allowed to make is refused HELD
//         ENVIRONMENT_NOT_DEMO and nothing is written; reads still answer; a HELD op keeps its own reason.
//   U0-02 marker: status says DEMO (synthetic_scope true; production, outbound and operational activation false); the same command commits.
//   U0-03 the marker is no permission: a member without the grant is not_authorized, an outsider too; nothing is written.
//   U0-04 the client cannot claim the environment: an extra body field is invalid_request before the database; the gate function is
//         executable by the application writer role only (no PUBLIC, no reader role).
// Usage: node ui/tests/ui-00-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('ui0',['owner','staff','outsider'],{socketDir,database});
const {admin,w,census,delta,test,setup,finish,bearer,verify,demoMarker,P}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const iso=ms=>new Date(ms).toISOString();
let ok=false;
try{
  const {A,B}=await setup({A:['owner','staff'],B:['outsider']});
  await A.grant('owner','GrantAuthority');
  const grant=(who,k)=>call(who,'grant_authority',{tenant_id:A.T,scope_id:A.R,idempotency_key:k,input:{subject_id:P.staff,action_key:'ReviewAction',
    valid_from:iso(Date.now()+1000),valid_to:iso(Date.now()+86_400_000),effect:'ALLOW',delegable:false}});
  const env=r=>{const x=r.body?.rows?.[0]??{};return {environment_kind:x.environment_kind,synthetic_scope:x.synthetic_scope,production_allowed:x.production_allowed,
    outbound_allowed:x.outbound_allowed,operational_activation:x.operational_activation};};
  const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
  await test('U0-01',async(o,ok)=>{
    o.marker_before=pre;ok(pre===null,'fresh database: no live synthetic marker');
    const st=await call('owner','status',{tenant_id:A.T,scope_id:A.R});o.status=env(st);
    ok(st.status===200&&JSON.stringify(o.status)===JSON.stringify({environment_kind:'UNVERIFIED',synthetic_scope:false,production_allowed:false,outbound_allowed:false,operational_activation:false}),'UNVERIFIED');
    const c0=await census();const r=await grant('owner','u0-no-marker');o.command={status:r.status,body:r.body};
    ok(r.status===409&&r.body?.code==='held'&&r.body?.reason==='ENVIRONMENT_NOT_DEMO','command refused HELD ENVIRONMENT_NOT_DEMO');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
    const rd=await call('owner','staff',{tenant_id:A.T,scope_id:A.R});o.read=rd.status;ok(rd.status===200,'reads still answer');
    const h=await call('owner','grant_authority_below_root',{tenant_id:A.T,scope_id:A.R,idempotency_key:'u0-held',input:{}});o.held=h.body;
    ok(h.body?.reason==='SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED','a HELD op keeps its own reason');
  });
  await demoMarker();
  await test('U0-02',async(o,ok)=>{
    const st=await call('owner','status',{tenant_id:A.T,scope_id:A.R});o.status=env(st);
    ok(JSON.stringify(o.status)===JSON.stringify({environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}),'DEMO with every ruled field');
    const c0=await census();const r=await grant('owner','u0-marker');o.command={status:r.status,state:r.body?.status};
    ok(r.status===200&&r.body?.status==='COMMITTED','the same command commits');
    o.changed=delta(c0,await census());ok(o.changed['iam.authority_grant']===1,'one grant written');
  });
  await test('U0-03',async(o,ok)=>{
    const c0=await census();
    o.staff=(await grant('staff','u0-staff')).body?.code;o.outsider=(await call('outsider','grant_authority',{tenant_id:A.T,scope_id:A.R,idempotency_key:'u0-out',
      input:{subject_id:P.staff,action_key:'ReviewAction',valid_from:iso(Date.now()+1000),valid_to:iso(Date.now()+86_400_000),effect:'ALLOW',delegable:false}})).body?.code;
    ok(o.staff==='not_authorized'&&o.outsider==='not_authorized','the marker is no permission');
    const d=delta(c0,await census());o.changed=d;ok(Object.keys(d).every(k=>k==='iam.scope_decision'),'nothing but authority decisions written');
  });
  await test('U0-04',async(o,ok)=>{
    const r=await route({method:'POST',path:'/api/v1/workspace/grant_authority',authorization:await bearer('owner'),
      body:{tenant_id:A.T,scope_id:A.R,idempotency_key:'u0-spoof',environment_kind:'DEMO',input:{}}});
    o.spoof=r.body?.code;ok(r.status===400&&o.spoof==='invalid_request','a client environment claim is refused before the database');
    const [acl]=await admin`SELECT p.proacl::text acl, r.rolname owner FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid='api.ui_require_demo_environment()'::regprocedure`;
    o.acl=acl;ok(acl.owner==='c10_definer'&&/c10_app_writer=X/.test(acl.acl)&&!/(^|[{,])=X/.test(acl.acl)&&!/c10_app_reader/.test(acl.acl),'definer-owned, app writer only');
  });
}
finally{ok=await finish('ui_00_postgres');}
process.exit(ok?0:1);
