// UI-00 (MC04 2026-12-11 §7/§8): the DEMO environment marker and the console's fail-closed DEMO gate (UI-01 status fields, UI-06 gate).
// Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only; route and adapter in-process as the server composes them.
//   U0-01 no marker: status says UNVERIFIED with every DEMO-ENV-r1 field false; a command the caller is allowed to make is refused HELD
//         ENVIRONMENT_NOT_DEMO and nothing is written; reads still answer; a HELD op keeps its own reason.
//   U0-02 marker: status says DEMO (synthetic_scope true; production, outbound and operational activation false); the same command commits.
//   U0-03 the marker is no permission: a member without the grant is not_authorized, an outsider too; nothing is written.
//   U0-04 the client cannot claim the environment: an extra body field is invalid_request before the database; the gate function is
//         executable by the application writer role only (no PUBLIC, no reader role).
//   U0-05 M1b Owner preview rule: the composed runtime's RELEASED_ONLY console lists only what this database has deployed. Without the DEMO
//         marker no command and no gated read is listed or callable (refused NOT_RELEASED before the writer), the B04 screens and every HELD
//         step are absent (since Q08 their UI-07/13 reads are deployed as 101/102, but this owner holds no B04 read, so the Treasury read is
//         refused not_authorized with no rows), the released reads answer; with the marker the commands are listed.
//         M1b P1 rework: every listed read answers for the signed-in owner; the overview and approval settings are always listed.
// Usage: node ui/tests/ui-00-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute,CONSOLE_OPS} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole,OP_FUNCTIONS} from '../../src/workspace-console-postgres.ts';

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
    const h=await call('owner','suspend_tenant',{tenant_id:A.T,scope_id:A.R,idempotency_key:'u0-held',input:{}});o.held=h.body;
    ok(h.body?.reason==='TENANT_SUSPEND_ACTION_HELD','a HELD op keeps its own reason');
  });
  const shown=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'}));
  const showCall=async(who,op,body)=>shown({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
  const B04=['b04_treasury','b04_ledger','b04_close','b04_open_items','b04_stock','b04_transfer','b04_quality','b04_purchase','b04_tenders','b04_bank','b04_costing','b04_group'];
  const released=async()=>{const r=await showCall('owner','catalog',{tenant_id:A.T,scope_id:A.R});return {status:r.status,body:r.body};};
  await test('U0-05',async(o,ok)=>{
    const c=await released();o.status=c.status;o.visibility=c.body?.visibility;
    ok(c.status===200&&c.body.visibility==='RELEASED_ONLY','released catalog');
    const ops=Object.entries(c.body.ops??{});o.ops=ops.length;o.commands=ops.filter(([,x])=>x.kind==='command').map(([k])=>k);
    ok(ops.length>0&&o.commands.length===0,'no marker: no command is listed');
    ok(!c.body.ops.resolve_effective_configuration&&(c.body.screens?.configuration?.lookup??false)===false,'no marker: the gated configuration lookup is not listed');
    ok(ops.every(([,x])=>x.outcome==='SUPPORTED'),'no HELD step is listed');
    o.b04=B04.filter(id=>c.body.screens?.[id]);ok(o.b04.length===0,'the 12 PROVISIONAL B04 screens are absent');
    ok(!c.body.ops.treasury&&!c.body.ops.b04_books,'B04 reads are not listed (deployed since Q08; they do not answer for this owner)');
    // M1b P1 rework: a screen is listed when its read answers for this owner here. Before U0-02/06 the owner holds no RegisterParty, RegisterItem
    // or ReviewAction grant, so the database refuses those reads (42501) and their screens are not listed; staff answers, so it is.
    o.screens=Object.keys(c.body.screens??{}).sort();ok(['overview','approval','staff'].every(id=>o.screens.includes(id)),'the overview, approval settings and the answering staff screen are listed');
    ok(!o.screens.includes('parties')&&!c.body.ops.parties,'a read the owner cannot use yet (parties: no RegisterParty) is not listed');
    ok(Object.values(c.body.screens).every(x=>x.ops.length===0&&x.authority.length===0),'no button and no fact for a step that is not shown');
    const c0=await census();
    const g=await showCall('owner','grant_authority',{tenant_id:A.T,scope_id:A.R,idempotency_key:'u0-shown',input:{subject_id:P.staff,action_key:'ReviewAction',
      valid_from:iso(Date.now()+1000),valid_to:iso(Date.now()+86_400_000),effect:'ALLOW',delegable:false}});
    o.command=g.body;ok(g.status===403&&g.body?.reason==='NOT_RELEASED','a command that is not listed is refused before the writer');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written (no authority decision either)');
    const t=await showCall('owner','treasury',{tenant_id:A.T,scope_id:A.R});o.treasury=t.body;ok(t.status===403&&t.body?.code==='not_authorized'&&!('rows' in t.body),'B04 read refused, with no rows');   // Q08: the read is deployed (101); this owner holds no Treasury read
    const rd=await showCall('owner','staff',{tenant_id:A.T,scope_id:A.R});o.read=rd.status;ok(rd.status===200,'a released read answers');
    // M1b P1 rework (Owner, 2026-12-14 02:00): a read is listed only when it actually answers for this person here: every listed read answers
    // 200 for the owner; a deployed read the owner cannot use (support: no GrantSupport/RevokeSupport) is not listed.
    o.notAnswering=[];for(const [op,x] of ops)if(x.kind==='read'&&(op==='review_subject'||op==='my_authority'||!Object.values(CONSOLE_OPS[op].fields).some(f=>typeof f==='string'&&!f.endsWith('?')))){const r=await showCall('owner',op,{tenant_id:A.T,scope_id:A.R,
      ...(op==='my_authority'?{input:{actions:['GrantAuthority']}}:{}),...(op==='review_subject'?{input:{request_id:crypto.randomUUID()}}:{})});
      if(op==='review_subject'){o.reviewSubject={status:r.status,body:r.body};continue;}if(r.status!==200)o.notAnswering.push(op+':'+r.status);}
    ok(o.notAnswering.length===0,'every listed read answers for the owner');
    // 138 (K-156): review_subject reads one request by its id, and nobody has asked anything here yet. An id that is no request is refused with no document.
    ok(o.reviewSubject?.status===403&&o.reviewSubject.body?.code==='not_authorized'&&!('rows' in o.reviewSubject.body)&&!('document' in o.reviewSubject.body),'review_subject is listed and refuses an id that is no request');
    ok(!!c.body.ops.my_authority,'my_authority answers for the owner, so it is listed (review of the rework F1)');
    const sg=await call('owner','support',{tenant_id:A.T,scope_id:A.R});o.support=sg.status;
    ok(sg.status===200?!!c.body.ops.support:!c.body.ops.support,'support is listed exactly when it answers for the owner');
    ok(!!c.body.screens?.overview&&!!c.body.screens?.approval,'the overview and approval settings are always listed');
    const un=await shown({method:'POST',path:'/api/v1/workspace/catalog',authorization:'Bearer not-a-token',body:{tenant_id:A.T,scope_id:A.R}});
    o.unauthenticated=un.status;ok(un.status===401,'the release probe needs a verified subject');
  });
  await demoMarker();
  await test('U0-02',async(o,ok)=>{
    const st=await call('owner','status',{tenant_id:A.T,scope_id:A.R});o.status=env(st);
    ok(JSON.stringify(o.status)===JSON.stringify({environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}),'DEMO with every ruled field');
    const c0=await census();const r=await grant('owner','u0-marker');o.command={status:r.status,state:r.body?.status};
    ok(r.status===200&&r.body?.status==='COMMITTED','the same command commits');
    o.changed=delta(c0,await census());ok(o.changed['iam.authority_grant']===1,'one grant written');
  });
  await test('U0-06',async(o,ok)=>{
    const c=await released();const cmds=Object.entries(c.body.ops??{}).filter(([,x])=>x.kind==='command').map(([k])=>k);o.commands=cmds.length;
    ok(c.status===200&&cmds.includes('grant_authority')&&cmds.includes('register_party')&&!!c.body.ops.resolve_effective_configuration,'marker: released commands are listed');
    // Q06 (Lead, CORE10_LEAD_INTEGRATION_PLAN_2026-12-12): the B04 writers follow the M1b Owner preview rule like every other op: a B04
    // command is listed exactly when every api function it calls (OP_FUNCTIONS) is deployed here and the application role may execute it.
    // FIN S1 (084) deploys api.define_fiscal_period, api.publish_chart_of_accounts and api.request_action, so from Q06 on the four S1 period
    // and chart commands are listed; the budget, reserve, release and credit writers are listed once their functions are deployed (Q07,
    // Q08: the checks below). HELD B04 steps stay absent (next check) and so do the B04 screens: since Q08 their UI-07/13 reads are
    // deployed (101/102), but a screen with a list is shown only when its read answers, and this owner holds no B04 read (both reads
    // refuse it not_authorized).
    // E4 and E8 (123, 135, 137): the stock reversal, the purchase order and the goods receipt are deployed writers too, but each names the reads
    // its form needs (requiresReads). This owner holds none of those reads, so they are deployed and not listed.
    // 162 and 165 (C-318, K-139) add a shop's running cost; its page reads operating_expenses.
    // The same holds for goods used, waste and a count with its difference (159, 160).
    // The same holds for goods bought without an order (141).
    // The same holds for the bill, its answer, the bank payment and the use of an advance (145, 146, 148, 149).
    const money=['request_budget_approval','publish_budget','request_reserve_approval','reserve_headroom','release_commitment','request_credit_approval','publish_credit_policy'];
    const b04w=Object.keys(CONSOLE_OPS).filter(k=>CONSOLE_OPS[k].kind==='command'&&(k.startsWith('b04_')||money.includes(k)));
    ok(money.every(k=>b04w.includes(k)),'every B04 money writer is a console command');
    const fns=[...new Set(b04w.flatMap(k=>OP_FUNCTIONS[k]??[]))];
    const [{u:appRole}]=await w`SELECT current_user AS u`;
    const dep=new Set((await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname||'.'||p.proname = ANY(${fns}) AND pg_catalog.has_function_privilege(${appRole},p.oid,'EXECUTE')`).map(r=>r.f));
    o.b04_deployed=b04w.filter(k=>CONSOLE_OPS[k].outcome==='SUPPORTED'&&(OP_FUNCTIONS[k]??[]).length>0&&OP_FUNCTIONS[k].every(f=>dep.has(f))).sort();
    o.b04_listed=cmds.filter(k=>b04w.includes(k)).sort();
    o.b04_expected=o.b04_deployed.filter(k=>(CONSOLE_OPS[k].requiresReads??[]).every(r=>!!c.body.ops[r]));
    ok(JSON.stringify(o.b04_listed)===JSON.stringify(o.b04_expected),'a B04 writer is listed exactly when every function it calls is deployed here and every read it needs is listed');
    o.b04_waiting=o.b04_deployed.filter(k=>!o.b04_expected.includes(k));
    ok(JSON.stringify(o.b04_waiting)===JSON.stringify(['b04_allocate_open_item','b04_approve_count_adjustment','b04_authorize_purchase','b04_confirm_receipt','b04_dispatch_stock','b04_issue_stock','b04_manage_cash_shift','b04_match_supplier_invoice','b04_post_cash_difference','b04_reclassify_operating_expense','b04_record_cash_handover','b04_record_cash_tender','b04_record_count','b04_record_direct_purchase','b04_record_disposition','b04_record_manual_bank_tender','b04_record_operating_expense','b04_record_receipt_evidence','b04_record_verified_refund','b04_resolve_invoice_match','b04_return_supplier_goods','b04_reverse_operating_expense','b04_reverse_stock_movement','b04_reverse_tender_allocation','b04_settle_transfer']),'exactly the stock, transfer, purchase, bill, payment and drawer commands are deployed and wait for a read this owner does not hold');
    // Q07: FIN S11 (095, replaced in 098 and 100) deploys api.release_commitment, the only function ReleaseCommitment calls, so it was listed
    // from Q07 on. Q08: 101 deploys api.ui_b04_effect_basis, the read every other money writer also calls, so every B04 money writer is listed.
    ok(JSON.stringify(o.b04_expected)===JSON.stringify(['b04_define_fiscal_period','b04_publish_chart_of_accounts','b04_request_chart_approval','b04_request_period_approval','publish_budget','publish_credit_policy','release_commitment','request_budget_approval','request_credit_approval','request_reserve_approval','reserve_headroom']),'exactly the four FIN S1 period and chart commands and the seven B04 money writers are listed writers');
    ok(money.every(k=>cmds.includes(k)),'every B04 money writer is listed');
    ok(Object.values(c.body.ops).every(x=>x.outcome==='SUPPORTED'),'still no HELD step');
    o.staff=c.body.screens?.staff;ok(o.staff?.ops.includes('grant_authority')&&o.staff.authority.includes('GrantAuthority'),'the staff screen shows the released step and its fact');
    o.b04=B04.filter(id=>c.body.screens?.[id]);ok(o.b04.length===0,'B04 screens still absent');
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
