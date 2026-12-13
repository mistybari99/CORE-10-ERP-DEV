// UI slice B02-I (B02 catch-up, canonical): "My requests" (UI-14 api.ui_my_requests) and the console route over the merged B02 writers
// api.transition_request (052, C/189 TransitionRequest: WITHDRAW, EXPIRE; RETURN HELD) and api.review_action (052, C/7 ReviewAction: the
// RETURN and ACKNOWLEDGE decisions next to approve / reject). Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer),
// SYNTHETIC data only (currency XTS). Fixture setup as UI-B02-D: the tenant root's approval route for one MONETARY synthetic action
// (lib-ui-money.mjs) and effect-approval requests opened with the merged api.request_effect_approval (041) by the owner (each money screen
// opens its own requests). Every withdrawal, expiry and review goes through the console route.
//   UQ-01 the read: the requester reads their own open requests with exactly what the writer compares (request version), 0 of 2 approvals,
//         the review window and "may withdraw"; a member who asked for nothing sees no request; a non-member is refused; nothing is written.
//   UQ-02 withdraw: without TransitionRequest refused (42501); with it, the requester withdraws with a reason (receipt, WITHDRAWN, version
//         +1), the same key replays, the request leaves the reviewers' queue and is no longer withdrawable; withdrawing it again is refused
//         (rule named); a stale version is refused (rule named); another person cannot withdraw it (42501); no reason is refused before the
//         database; refusals write nothing.
//   UQ-03 expire: before the review window ends nobody sees it as lapsed and "mark as expired" is refused (rule named); afterwards a
//         TransitionRequest holder sees it as lapsed and marks it EXPIRED (receipt); a member without the grant never sees other people's
//         requests.
//   UQ-04 review RETURN and ACKNOWLEDGE: a reviewer's acknowledgement is recorded (receipt) but does not count and does not move the
//         request; another reviewer returns it with a reason: RETURNED, and the requester sees the reason on "My requests"; RETURN without a
//         reason is refused before the database; the TransitionRequest RETURN and the generic AdoptRequest are HELD with their reasons.
// Usage: node ui/tests/ui-b02i-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS} from './lib-ui-money.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('umr',['owner','viewer','outsider','req','sign','publisher','adopter'],{socketDir,database});
const {admin,w,census,delta,test,setup,finish,bearer,verify,key,as,S,OUT}=H;
const empty=d=>Object.keys(d).length===0;
const quiet=d=>empty(Object.fromEntries(Object.entries(d).filter(([t])=>t!=='iam.scope_decision')));
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ACTION='fixture.synthetic.spend';
let ok=false;
try{
  const {A}=await setup({A:['owner','viewer',...ROUTE_MEMBERS],B:['outsider']});
  const noDemo=await call('owner','withdraw_request',{tenant_id:A.T,scope_id:A.R,idempotency_key:key('held'),
    input:{request_id:A.R,expected_version:1,reason:'test'}});
  await H.normalMode();
  await H.demoMarker();
  const F=moneyFixtures(H,A);
  await F.routeMoney([ACTION]);
  await A.grant('owner',ACTION);
  const base={tenant_id:A.T,scope_id:A.R};
  const cmd=(who,op,input,k=key(op))=>call(who,op,{...base,input,idempotency_key:k});
  const mine=async who=>(await call(who,'my_requests',base)).body.rows??[];
  const queue=async who=>(await call(who,'reviews',base)).body.rows??[];
  const open=async(amount,ms=86_400_000)=>(await as('owner',tx=>tx`SELECT * FROM api.request_effect_approval(${S('owner')},${A.T}::uuid,${A.R}::uuid,${ACTION},${amount},'XTS',
    ${'ab'.repeat(32)},${new Date(Date.now()+ms)},NULL)`))[0].request_id;
  const fill=r=>({request_id:r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
    route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id});
  const R1=await open('300'),R2=await open('500'),R4=await open('900');

  await test('UQ-01',async(o,ok)=>{
    o.noDemo=noDemo.body;
    ok(noDemo.status===409&&noDemo.body.reason==='ENVIRONMENT_NOT_DEMO','no marker denies even syntactically valid commands');
    const c0=await census();
    const r=await call('owner','my_requests',base);o.status=r.status;
    const row=(r.body.rows??[]).find(x=>x.id===R1);o.row=row;
    const [x]=await admin`SELECT version FROM pol.action_request WHERE id=${R1}`;
    ok(r.status===200&&row?.kind==='MINE'&&row.action_key===ACTION&&row.amount==='300'&&row.currency==='XTS'&&row.state==='SUBMITTED','the requester sees their own request');
    ok(String(row?.version)===String(x.version)&&row?.approvals===0&&row?.required===2&&!!row?.valid_until&&row?.window_passed===false&&row?.can_withdraw===true,
      'with the version the writer compares, 0 of 2, the window and "may withdraw"');
    const v=await call('viewer','my_requests',base);o.viewer=v.body;ok(v.status===200&&(v.body.rows??[]).length===0,'a member who asked for nothing sees nothing');
    o.outsider=(await call('outsider','my_requests',base)).body;ok(o.outsider?.code==='not_authorized','a non-member is refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'reads write nothing');
  });

  await test('UQ-02',async(o,ok)=>{
    const row=(await mine('owner')).find(x=>x.id===R1);
    const input={request_id:R1,expected_version:Number(row.version),reason:'Synthetic: asked by mistake'};
    let c=await census();
    o.noGrant=(await cmd('owner','withdraw_request',input)).body;ok(o.noGrant.code==='not_authorized','without TransitionRequest: refused');
    ok(quiet(delta(c,await census())),'nothing written');
    await A.grant('owner','TransitionRequest');await A.grant('rev1','TransitionRequest');
    const k=key('withdraw');const r=await cmd('owner','withdraw_request',input,k);o.withdraw=r.body;
    ok(r.status===200&&r.body.status==='COMMITTED'&&r.body.receipt?.state==='WITHDRAWN'&&Number(r.body.receipt?.version)===Number(row.version)+1&&!!r.body.receipt?.transition_id,
      'withdrawn: receipt, WITHDRAWN, version +1');
    const again=await cmd('owner','withdraw_request',input,k);o.replay=again.body.status;ok(again.body.status==='REPLAYED','same key replays');
    const after=(await mine('owner')).find(x=>x.id===R1);o.after=after;ok(after?.state==='WITHDRAWN'&&after.can_withdraw===false,'the read shows WITHDRAWN, no longer withdrawable');
    ok(!(await queue('rev1')).some(x=>x.id===R1),'it left the reviewers\' queue');
    c=await census();
    o.twice=(await cmd('owner','withdraw_request',{...input,expected_version:Number(after.version)})).body;
    ok(o.twice.code==='refused_invalid'&&o.twice.reason==='request_transition_not_allowed','withdrawing it again: refused, rule named');
    const r2=(await mine('owner')).find(x=>x.id===R2);
    o.stale=(await cmd('owner','withdraw_request',{request_id:R2,expected_version:Number(r2.version)+1,reason:'r'})).body;
    ok(o.stale.reason==='stale_expected_version','a stale version: refused, rule named');
    o.other=(await cmd('rev1','withdraw_request',{request_id:R2,expected_version:Number(r2.version),reason:'not mine'})).body;
    ok(o.other.code==='not_authorized','another person cannot withdraw it');
    o.noReason=(await cmd('owner','withdraw_request',{request_id:R2,expected_version:Number(r2.version)})).body;
    ok(o.noReason.code==='invalid_request','no reason: refused before the database');
    o.changed=delta(c,await census());ok(quiet(o.changed),'refusals wrote nothing');
  });

  await test('UQ-03',async(o,ok)=>{
    const R3=await open('200',4000);
    ok(!(await mine('rev1')).some(x=>x.id===R3),'before the window ends: not lapsed');
    const row=(await mine('owner')).find(x=>x.id===R3);
    const c=await census();
    o.early=(await cmd('rev1','expire_request',{request_id:R3,expected_version:Number(row.version),reason:'Synthetic: window over?'})).body;
    ok(o.early.code==='refused_invalid'&&o.early.reason==='request_not_expired','marking it expired early: refused, rule named');
    ok(quiet(delta(c,await census())),'nothing written');
    await sleep(4500);
    ok(!(await queue('rev1')).some(x=>x.id===R3),'no decision offered after the review deadline');
    const lapsed=(await mine('rev1')).find(x=>x.id===R3);o.lapsed=lapsed;
    ok(lapsed?.kind==='LAPSED'&&lapsed.window_passed===true&&lapsed.can_withdraw===false,'afterwards a TransitionRequest holder sees it as lapsed');
    ok(!(await mine('viewer')).some(x=>x.id===R3),'a member without the grant does not see other people\'s requests');
    const r=await cmd('rev1','expire_request',{request_id:R3,expected_version:Number(lapsed.version),reason:'Synthetic: review window over'});o.expire=r.body;
    ok(r.body.status==='COMMITTED'&&r.body.receipt?.state==='EXPIRED','marked EXPIRED with a receipt');
    const own=(await mine('owner')).find(x=>x.id===R3);o.own=own;ok(own?.state==='EXPIRED','the requester sees EXPIRED');
  });

  await test('UQ-04',async(o,ok)=>{
    const q1=(await queue('rev1')).find(x=>x.id===R4);
    await A.grant('owner','ReviewAction');
    const before=await census();
    for(const op of ['review_acknowledge','review_return']){
      const input={...fill(q1),reason:'test'};
      ok((await cmd('owner',op,input)).body.code==='not_authorized','no self review');
      ok((await cmd('viewer',op,input)).body.code==='not_authorized','no current grant');
      ok((await cmd('rev1',op,{...input,stage_assignment_id:A.R})).body.reason==='review_stage_unavailable','unrelated stage');
    }
    ok(quiet(delta(before,await census())),'invalid review attempts change no requests or receipts');
    const ack=await cmd('rev1','review_acknowledge',{...fill(q1),reason:'Synthetic: seen'});o.ack=ack.body;
    ok(ack.body.status==='COMMITTED'&&ack.body.receipt?.decision==='ACKNOWLEDGE'&&ack.body.receipt?.request_status==='SUBMITTED','acknowledged: recorded, request not moved');
    const row=(await mine('owner')).find(x=>x.id===R4);o.row=row;ok(row?.approvals===0&&row.state==='SUBMITTED','an acknowledgement does not count');
    const q2=(await queue('rev2')).find(x=>x.id===R4);
    o.noReason=(await cmd('rev2','review_return',{...fill(q2)})).body;ok(o.noReason.code==='invalid_request','RETURN without a reason: refused before the database');
    const ret=await cmd('rev2','review_return',{...fill(q2),reason:'Synthetic: add the supplier quote'});o.ret=ret.body;
    ok(ret.body.status==='COMMITTED'&&ret.body.receipt?.decision==='RETURN'&&ret.body.receipt?.request_status==='RETURNED','returned: RETURNED');
    const back=(await mine('owner')).find(x=>x.id===R4);o.back=back;
    ok(back?.state==='RETURNED'&&back.decision_reason==='Synthetic: add the supplier quote'&&back.can_withdraw===false,'the requester sees RETURNED and why');
    const c=await census();
    o.heldReturn=await cmd('owner','return_request',{request_id:R2,expected_version:1,reason:'r'});
    ok(o.heldReturn.status===403&&o.heldReturn.body.code==='held'&&o.heldReturn.body.reason==='REVIEWER_RETURNS_REQUEST','TransitionRequest RETURN: HELD, reason named');
    o.heldAdopt=await cmd('owner','adopt_request',{request_id:R2});
    ok(o.heldAdopt.status===403&&o.heldAdopt.body.code==='held'&&o.heldAdopt.body.reason==='ADOPTED_BY_ITS_OWN_STEP','AdoptRequest: HELD, reason named');
    ok(empty(delta(c,await census())),'held steps write nothing');
    o.heldReturn=o.heldReturn.body;o.heldAdopt=o.heldAdopt.body;
  });
  await test('UQ-05',async(o,ok)=>{
    const row=(await mine('owner')).find(r=>r.id===R2),k=key('same');
    const submit=()=>cmd('owner','withdraw_request',{request_id:R2,expected_version:Number(row.version),reason:'race'},k);
    const results=await Promise.all([submit(),submit()]);
    o.statuses=results.map(r=>r.body.status).sort();
    ok(o.statuses.join() === 'COMMITTED,REPLAYED'&&new Set(results.map(r=>r.body.receipt.transition_id)).size===1,'one native receipt under concurrent identical requests');
    const [t]=await admin`SELECT count(*)::int n FROM pol.request_transition WHERE request_id=${R2}`;
    ok(t.n===1,'one transition');
  });
  ok=true;
}catch(e){OUT.setup={status:'FAIL',observed:{error:String(e?.stack??e).slice(0,2000)}};}
finally{
  const pass=await finish('ui_b02i_postgres');
  process.exit(ok&&pass?0:1);
}
