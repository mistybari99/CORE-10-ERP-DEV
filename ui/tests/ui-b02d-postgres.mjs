// UI slice B02-D (B02 catch-up, canonical): the review queue (UI-08 api.ui_review_queue) and the console route over the merged B02 review
// writer api.review_action (052, C/7 ReviewAction). Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC
// data only (currency XTS). Fixture setup: the tenant root's approval route for one MONETARY synthetic action through the B02 pipeline
// (lib-ui-money.mjs) and two effect-approval requests opened with the merged api.request_effect_approval (041) by the owner (no console op
// opens a generic request: each money screen opens its own). Every review goes through the console route.
//   UR-01 reads: a ReviewAction holder reads the queue; a member without ReviewAction and a non-member are refused; reads write nothing.
//   UR-02 approve: the request is in each reviewer's queue with exactly what review_action compares (version, stage, payload hash, route,
//         stage id), its amount and currency, 0 of 2; not in the requester's own queue, and the requester (holding ReviewAction) is refused
//         reviewer_not_independent; rev1 approves (still pending), the same key replays, the request leaves rev1's queue and a second
//         decision by rev1 is refused reviewer_already_decided; a stale request version is refused (retry, stale_expected_version), a
//         changed payload hash request_payload_mismatch and another route version route_version_mismatch, nothing written by any of them;
//         rev2 approves -> APPROVED and the request leaves every queue.
//   UR-03 reject: a reviewer rejects with a reason (confirm on the screen): one decision and its receipt; REJECTED; it leaves every queue;
//         a reject without a reason is refused before the database.
// Usage: node ui/tests/ui-b02d-postgres.mjs <unix-socket-dir> <database>
import {uiHarness,uuid} from './lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS} from './lib-ui-money.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('urq',['owner','viewer','outsider','req','sign','publisher','adopter'],{socketDir,database});
const {admin,w,census,delta,test,setup,finish,bearer,verify,key,as,S}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const ACTION='fixture.synthetic.spend';
let ok=false;
try{
  const {A}=await setup({A:['owner','viewer',...ROUTE_MEMBERS],B:['outsider']});
  await H.normalMode();
  await H.demoMarker();
  const F=moneyFixtures(H,A);
  const POL=await F.routeMoney([ACTION]);
  for(const a of [ACTION,'ReviewAction'])await A.grant('owner',a);
  const base={tenant_id:A.T,scope_id:A.R};
  const cmd=(who,op,input,k=key(op))=>call(who,op,{...base,input,idempotency_key:k});
  const queue=async who=>(await call(who,'reviews',base)).body.rows??[];
  const open=async amount=>(await as('owner',tx=>tx`SELECT * FROM api.request_effect_approval(${S('owner')},${A.T}::uuid,${A.R}::uuid,${ACTION},${amount},'XTS',
    ${'ab'.repeat(32)},${new Date(Date.now()+86_400_000)},NULL)`))[0].request_id;
  const fill=r=>({request_id:r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
    route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id});
  const R1=await open('400'),R2=await open('700');

  await test('UR-01',async(o,ok)=>{
    o.policy=POL;const c=await census();
    const r=await call('rev1','reviews',base);o.status=r.status;ok(r.status===200&&Array.isArray(r.body.rows),'a reviewer reads the queue');
    o.viewer=(await call('viewer','reviews',base)).body;ok(o.viewer?.code==='not_authorized','a member without ReviewAction is refused');
    o.outsider=(await call('outsider','reviews',base)).body;ok(o.outsider?.code==='not_authorized','a non-member is refused');
    ok(empty(delta(c,await census())),'reads write nothing');
  });

  await test('UR-02',async(o,ok)=>{
    const q=(await queue('rev1')).find(r=>r.id===R1);o.row=q;
    const [x]=await admin`SELECT r.version,r.payload_hash::text h,s.stage_key,s.id sid,coalesce(s.genesis_route_id,s.policy_version_id) rv FROM pol.action_request r
      JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${R1}`;
    ok(q?.kind==='REQUEST'&&q.action_key===ACTION&&q.amount==='400'&&q.currency==='XTS'&&q.state==='SUBMITTED'&&q.approvals===0&&q.required===2&&!!q.valid_until,'listed: 400 XTS, 0 of 2');
    ok(String(q?.request_version)===String(x.version)&&q.request_payload_hash===x.h&&q.stage_key===x.stage_key&&q.stage_assignment_id===x.sid&&q.route_version_id===x.rv,
      'with exactly what the writer compares');
    ok((await queue('rev2')).some(r=>r.id===R1),'in rev2\'s queue too');
    ok(!(await queue('owner')).some(r=>r.id===R1),'not in the requester\'s own queue');
    const self=await cmd('owner','review_approve',{...fill(q),reason:'my own'});o.self=self.body;
    ok(self.body.code==='not_authorized','the requester may not review it');
    const k=key('r1');const a=await cmd('rev1','review_approve',{...fill(q),reason:'Synthetic: checked'},k);o.approve=a.body;
    ok(a.status===200&&a.body.status==='COMMITTED'&&a.body.receipt?.decision==='APPROVE'&&a.body.receipt?.stage_state==='PENDING'&&a.body.receipt?.request_status==='SUBMITTED','first approval: pending');
    const c1=await census();const again=await cmd('rev1','review_approve',{...fill(q),reason:'Synthetic: checked'},k);o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.review_id===a.body.receipt?.review_id,'same key replays');
    ok(Object.keys(delta(c1,await census())).every(t=>t==='iam.scope_decision'),'replay writes nothing but the decision record');
    ok(!(await queue('rev1')).some(r=>r.id===R1),'it leaves rev1\'s queue');
    const nothing=async(label,who,input,want)=>{const c=await census();const r=await cmd(who,'review_approve',input);o[label]=r.body;
      ok(r.body.reason===want&&empty(Object.fromEntries(Object.entries(delta(c,await census())).filter(([t])=>t!=='iam.scope_decision'))),`${label}: ${want}, nothing written`);};
    await nothing('twice','rev1',{...fill(q),reason:'again'},'reviewer_already_decided');
    await nothing('stale','rev2',{...fill(q),expected_request_version:Number(q.request_version)+1,reason:'r'},'stale_expected_version');
    await nothing('payload','rev2',{...fill(q),request_payload_hash:'0'.repeat(64),reason:'r'},'request_payload_mismatch');
    await nothing('route','rev2',{...fill(q),route_version_id:uuid(),reason:'r'},'route_version_mismatch');
    const b=await cmd('rev2','review_approve',{...fill(q),reason:'Synthetic: agreed'});o.second=b.body;
    ok(b.status===200&&b.body.receipt?.request_status==='APPROVED'&&b.body.receipt?.stage_state==='APPROVED','second approval: APPROVED');
    ok(!(await queue('rev2')).some(r=>r.id===R1),'an approved request leaves every queue');
  });

  await test('UR-03',async(o,ok)=>{
    const q=(await queue('rev1')).find(r=>r.id===R2);
    const none=await cmd('rev1','review_reject',{...fill(q)});o.no_reason=none.body;ok(none.status===400&&none.body.code==='invalid_request','no reason: refused before the database');
    const c=await census();const r=await cmd('rev1','review_reject',{...fill(q),reason:'Synthetic: the amount is too high'});o.reject=r.body;
    ok(r.status===200&&r.body.receipt?.decision==='REJECT'&&r.body.receipt?.request_status==='REJECTED','rejected with a reason');
    const d=delta(c,await census());o.written=d;ok(d['pol.review_decision']===1&&d['ops.command_receipt']===1,'one decision with its receipt');
    ok(!(await queue('rev2')).some(x=>x.id===R2),'a rejected request leaves every queue');
  });
  ok=true;
}catch(e){console.error(e);}
const pass=await finish('ui_b02d_postgres');
process.exit(ok&&pass?0:1);
