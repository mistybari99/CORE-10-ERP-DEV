// UI slice B02-B (support access 72 h give / take back, workspace suspension and resume, resource mode): UI-02 reads and the console
// route over the REAL writers. Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only.
//   UB2-01 support: a GrantSupport or RevokeSupport holder reads the support list; any other member is refused 42501; nothing is written.
//   UB2-02 give support: refused in plain words while no support lifecycle mode is configured; once configured (the tenant's own
//          request -> independent review -> apply), it commits with a receipt, the same key replays it, the list shows it ACTIVE;
//          more than 72 hours, a consent record of another tenant and a caller without GrantSupport are refused and write nothing.
//   UB2-03 take support back: RevokeSupport commits (receipt with revoked_at), the list shows REVOKED; the same key replays it.
//   UB2-04 suspension: any current root member reads the suspension history; a non-member is refused; suspend and resume are HELD
//          (SuspendTenant is not grantable; resume is a platform action) and refused before the database; nothing is written.
//   UB2-05 resource mode: a member reads the mode in force and what each work class gets now; a non-member is refused; nothing is written.
// Usage: node ui/tests/ui-b02b-postgres.mjs <unix-socket-dir> <database>
import {uiHarness,one,refusal,uuid} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';
import {createApprovalSettingsService} from '../../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../../src/restricted-runtime-postgres.ts';
import {makeFixtures} from '../../tests/lib-pg-fixtures.mjs';
import {supportHarness} from '../../tests/b02-synthetic-harness.mjs';

const [socketDir,database]=process.argv.slice(2);
const MEMBERS=['owner','req','sign','publisher','adopter','rev1','rev2','support','staff'];
const H=await uiHarness('uib',['owner','req','sign','publisher','adopter','support','staff','outsider'],{socketDir,database});
const {admin,w,S,as,census,delta,test,setup,finish,bearer,verify,key,P}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
let ok=false;
try{
  const {A,B}=await setup({A:MEMBERS,B:['outsider']});
  await H.normalMode();
  // The merged support harness drives the restricted runtime with a synchronous token per member: signed tokens, minted once.
  const TOK={};for(const k of [...MEMBERS,'outsider'])TOK[k]=await bearer(k);
  const opts={bindSubject:true};
  const rt={store:createRestrictedSettingsStore(w,verify,opts),authority:createRestrictedSettingsAuthority(w,verify,opts),life:createRestrictedLifecycle(w,verify,undefined,opts)};
  const {seedEvidence}=makeFixtures(admin,P.maker);
  const SH=supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence,tok:k=>TOK[k],P,A});
  for(const a of ['GrantSupport','RevokeSupport'])await SH.grant('owner',a);
  const old=new Date(Date.now()-3600_000);
  const consent=await seedEvidence(A.T,A.R,old,{key:'uib-consent',body:'{"consent":true}'});
  const foreign=await seedEvidence(B.T,B.R,old,{key:'uib-foreign',body:'{"consent":"other"}'});
  const base={tenant_id:A.T,scope_id:A.R};
  const inHours=h=>new Date(Date.now()+h*3600_000).toISOString();
  const give=(who,input,k=key('give'))=>call(who,'grant_support',{...base,input,idempotency_key:k});
  let granted;
  await test('UB2-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','support',base);o.status=r.status;o.rows=r.body.rows;
    ok(r.status===200&&Array.isArray(r.body.rows)&&r.body.rows.length===0,'holder reads an empty list');
    o.staff=(await call('staff','support',base)).body;ok(o.staff?.code==='not_authorized','member without support authority refused');
    o.outsider=(await call('outsider','support',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(Object.keys(o.changed).every(t=>t==='iam.scope_decision'),'nothing written but decision records');
  });
  await test('UB2-02',async(o,ok)=>{
    const input={support_principal_id:P.support,expires_at:inHours(2),consent_evidence_id:consent.artifact};
    const c0=await census();
    const nc=await give('owner',input);o.notConfigured=nc.body;
    ok(nc.status===422&&nc.body.code==='refused_invalid'&&nc.body.reason==='support_lifecycle_not_configured','refused while no mode is configured, rule named');
    o.notConfiguredChanged=delta(c0,await census());ok(!o.notConfiguredChanged['sas.support_grant'],'no grant written');
    await SH.routePolicy({quorum:2});
    o.mode=(await SH.configure('REVERSIBLE')).state??'applied';
    const k=key('give');
    const g=await give('owner',input,k);o.grant=g.body;granted=g.body.receipt?.support_grant_id;
    ok(g.status===200&&g.body.status==='COMMITTED'&&typeof granted==='string','support given with a receipt');
    const c1=await census();
    const again=await give('owner',input,k);o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.support_grant_id===granted,'same key replays the original');
    o.replayChanged=delta(c1,await census());ok(Object.keys(o.replayChanged).every(t=>t==='iam.scope_decision'),'replay writes only the authority decision record');
    const l=await call('owner','support',base);o.list=l.body.rows;
    ok(l.body.rows?.some(x=>x.kind==='GRANT'&&x.id===granted&&x.state==='ACTIVE'&&x.support_principal_id===P.support),'list shows it ACTIVE');
    const c2=await census();
    o.tooLong=(await give('owner',{...input,expires_at:inHours(73)})).body;ok(o.tooLong.code==='refused_invalid'&&o.tooLong.reason==='support_expiry_outside_policy','more than 72 hours refused, rule named');
    o.foreign=(await give('owner',{...input,consent_evidence_id:foreign.artifact})).body;ok(o.foreign.code==='refused_invalid'&&o.foreign.reason==='evidence_reference_not_in_tenant','another tenant consent refused, rule named');
    o.staff=(await give('staff',input)).body;ok(o.staff.code==='not_authorized','caller without GrantSupport refused');
    o.badInput=(await give('owner',{...input,expires_at:'soon'})).body;ok(o.badInput.code==='invalid_request','malformed time refused by the route');
    const d=delta(c2,await census());o.refusedChanged=d;ok(!d['sas.support_grant']&&!d['sas.support_revocation'],'refusals write no grant');
  });
  await test('UB2-03',async(o,ok)=>{
    const k=key('take');const body={...base,input:{support_grant_id:granted,reason:'synthetic test: support finished'},idempotency_key:k};
    o.staff=(await call('staff','revoke_support',{...body,idempotency_key:key('take')})).body;ok(o.staff.code==='not_authorized','caller without RevokeSupport refused');
    const r=await call('owner','revoke_support',body);o.revoke=r.body;
    ok(r.status===200&&r.body.status==='COMMITTED'&&r.body.receipt?.support_grant_id===granted&&r.body.receipt?.revoked_at,'taken back with a receipt');
    const c1=await census();
    const again=await call('owner','revoke_support',body);o.replay=again.body.status;ok(again.body.status==='REPLAYED','same key replays');
    o.replayChanged=delta(c1,await census());ok(Object.keys(o.replayChanged).every(t=>t==='iam.scope_decision'),'replay writes only the authority decision record');
    const l=await call('owner','support',base);const row=l.body.rows?.find(x=>x.id===granted);o.row=row;
    ok(row?.state==='REVOKED'&&row?.ended_at,'list shows it REVOKED with its end');
  });
  await test('UB2-04',async(o,ok)=>{
    const c0=await census();
    const r=await call('staff','lifecycle',base);o.status=r.status;o.rows=r.body.rows;
    ok(r.status===200&&Array.isArray(r.body.rows),'any member reads the history');
    ok(!JSON.stringify(r.body.rows??[]).includes('idempotency'),'no key material in rows');
    o.outsider=(await call('outsider','lifecycle',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.direct=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.ui_tenant_lifecycle(${S('owner')},${A.T}::uuid,${A.R}::uuid)`));
    ok(o.direct.startsWith('42501:')||o.direct.startsWith('55000:'),'unbound call refused');
    for(const op of ['suspend_tenant','resume_tenant']){const h=await call('owner',op,{...base,input:{reason:'x'},idempotency_key:key(op)});
      o[op]=h.body;ok(h.status===403&&h.body.code==='held'&&typeof h.body.reason==='string',op+' held before the database');}
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UB2-05',async(o,ok)=>{
    const c0=await census();
    const r=await call('staff','resource',base);o.rows=r.body.rows;
    const m=r.body.rows?.[0];
    ok(r.status===200&&m?.resource_mode==='NORMAL'&&m.optional_work==='ADMIT'&&m.mandatory_work==='ADMIT'&&typeof m.stale==='boolean','member reads NORMAL, work admitted');
    ok(!JSON.stringify(r.body.rows??[]).includes('proj-'),'no project reference shown');
    o.outsider=(await call('outsider','resource',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
    // Lead integration Q02b review round 2 (SEC-R2-2): the read's K-5 row is exactly this, so a resource hold never hides the mode (CONTROL)
    o.k5=(await H.admin`SELECT action_key||':'||work_class||':'||array_to_string(handlers,'+')||':'||handler_migration AS r FROM sas.action_work_class
      WHERE 'ui_resource_mode'=ANY(handlers) OR (handler_migration='068' AND action_key<>'RegisterRuleDefinitionEvidence') ORDER BY 1`).map(x=>x.r);
    // Q04: 080 (HW4) carries the TR lane's provisional label '068' on its K-1/K-5 RegisterRuleDefinitionEvidence rows; only that row is excluded by name
    o.k5_tr=(await H.admin`SELECT action_key FROM sas.action_work_class WHERE handler_migration='068' AND action_key<>'ReadResourceMode' ORDER BY 1`).map(x=>x.action_key);
    ok(JSON.stringify(o.k5_tr)===JSON.stringify(['RegisterRuleDefinitionEvidence']),'the only other 068-labelled K-5 row is the HW4 successor key');
    ok(JSON.stringify(o.k5)===JSON.stringify(['ReadResourceMode:CONTROL:ui_resource_mode:068']),'K-5 row ReadResourceMode CONTROL');
  });
}catch(e){H.OUT.setup={status:'FAIL',failed:['setup: '+(e?.code?e.code+':':'')+(e?.message??e)]};}
finally{ok=await finish('ui_b02b_postgres');}
process.exit(ok?0:1);
