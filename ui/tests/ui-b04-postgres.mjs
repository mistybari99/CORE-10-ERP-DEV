// UI slice B04 (PROVISIONAL: the B04 writers are on b04/workspace, not canonical). UI-07 treasury reads, UI-08 review queue and the console
// route over the REAL B04 S11 writers (077: PublishBudget, ReserveHeadroom, ReleaseCommitment RELEASE, PublishCreditPolicy) and the merged
// B02 writers (041 request_effect_approval, 052 review_action). Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer),
// SYNTHETIC data only (currency XTS). Fixture setup (lib-ui-money.mjs): the approval route for the three money actions through the B02 pipeline,
// one legal entity and two fiscal periods (no workspace writer for them yet). Everything after that goes through the console route.
//   U4-01 reads: an S11 holder reads the treasury (the entity with its base currency, both periods); a member without any S11 action and a
//         non-member are refused; the review queue needs ReviewAction; reads write nothing.
//   U4-02 budget: the owner asks for an approval of exactly this budget (the server computes the amount, currency and digest; the receipt
//         names the request); the owner does not see it in their own review queue and may not review it (reviewer_not_independent); rev1
//         sees it (500 XTS, 0 of 2) and approves; it leaves rev1's queue; rev2 approves -> APPROVED; the treasury lists the approval as
//         approved, unused, the owner's; publishing with it commits version 1 (500, headroom 500); the approval is then used; using it again
//         is refused "not approved" (APPROVAL_INVALID) with nothing written; publishing a different amount with an approval of 500 is refused the same way.
//   U4-03 reserve and release: an approval of a 300 reservation against the budget, two reviews, the reservation commits (RESERVED 300);
//         the budget shows 300 open and 200 headroom; release with a reason commits (remaining 0, headroom 500 again); a second release is
//         refused with the rule named; CONSUME (actual spend) is HELD ACTUAL_SPEND_NOT_ADMITTED before the database.
//   U4-04 credit limit: a party through the console, an approval of its 2000 XTS limit, two reviews, publish -> version 1 ACTIVE, listed.
//   U4-05 held: every other B04 command answers 403 held with its exact key before the database (nothing written); a member without the
//         action is refused 42501 for an approval request (nothing written).
//   U4-07 reject: a reviewer rejects with a reason (one decision, one receipt); the request leaves every queue and is listed as rejected,
//         with nothing to use.
//   U4-06 not on canonical (runs last: it removes the UI-07 functions): without the UI-07 functions (the canonical database today) the treasury read and every S11 step are HELD
//         B04_NOT_ON_CANONICAL, never a generic failure.
// Usage: node ui/tests/ui-b04-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS,DAY} from './lib-ui-money.mjs';
import {createWorkspaceConsoleRoute,CONSOLE_OPS} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('ub4',['owner','viewer','outsider','req','sign','publisher','adopter'],{socketDir,database});
const {admin,w,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const iso=t=>new Date(t).toISOString();
// Every B04 command that is HELD on the console today, by name (the coverage manifest reads this list): U4-05 checks it is exactly the route's.
const B04_HELD=[
  'b04_consume_commitment','b04_post_journal','b04_reverse_journal','b04_register_chart_definition','b04_publish_fx_rate','b04_close_period',
  'b04_reopen_period','b04_recognize_receivable','b04_reverse_tender_allocation','b04_reserve_stock',
  'b04_release_reservation','b04_confirm_receipt',
  'b04_dispatch_stock','b04_move_stock_within_site','b04_approve_fefo_exception','b04_open_recall',
  'b04_pack_stock','b04_place_quality_hold','b04_record_inspection','b04_release_quality','b04_prepare_recall_trace_snapshot',
  'b04_trace_lot_genealogy','b04_validate_material_compatibility','b04_approve_supplier_qualification',
  'b04_certify_grower_delivery','b04_close_purchase_order','b04_publish_rfq',
  'b04_record_supplier_quote','b04_record_trade_document','b04_register_trade_shipment','b04_resolve_advance','b04_return_supplier_goods',
  'b04_record_purchase_request','b04_register_non_invoice_supplier_credit_basis','b04_record_cash_handover',
  'b04_record_verified_capture','b04_resolve_diversion','b04_authorize_refund',
  'b04_import_bank_statement','b04_match_settlement','b04_record_payroll_payment','b04_reverse_payroll_payment',
  'b04_split_tender','b04_match_bank_statement','b04_allocate_cost','b04_allocate_landed_cost','b04_execute_period_allocation_slot',
  'b04_publish_period_allocation_schedule','b04_approve_funding_plan','b04_assign_restricted_fund','b04_close_restricted_fund',
  'b04_register_bank_instrument','b04_validate_restricted_spend','b04_define_consolidation_perimeter','b04_generate_consolidated_close',
  'b04_match_intercompany','b04_recognize_asset_effect','b04_prepare_asset_effect_basis','b04_publish_asset_book_version'];
let ok=false;
try{
  const {A}=await setup({A:['owner','viewer',...ROUTE_MEMBERS],B:['outsider']});
  await H.normalMode();
  await H.demoMarker();
  const F=moneyFixtures(H,A);
  const POL=await F.routeMoney(['PublishBudget','ReserveHeadroom','PublishCreditPolicy']);
  for(const a of ['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy','RegisterParty','ReviewAction'])await A.grant('owner',a);
  const E=await F.entity(),PJ=await F.period(E,'2026-01-01','2026-01-31'),PF=await F.period(E,'2026-02-01','2026-02-28');
  const base={tenant_id:A.T,scope_id:A.R};
  const cmd=(who,op,input,k=key(op))=>call(who,op,{...base,input,idempotency_key:k});
  const read=(who,op)=>call(who,op,base);
  const rows=async(who,op)=>(await read(who,op)).body.rows??[];
  const queue=async who=>rows(who,'reviews');
  const fillReview=r=>({request_id:r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
    route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id});
  // both independent reviewers approve one request exactly as their queue shows it
  const reviewBoth=async id=>{const out=[];for(const rv of ['rev1','rev2']){const r=(await queue(rv)).find(x=>x.id===id);
    out.push(r?(await cmd(rv,'review_approve',{...fillReview(r),reason:'Synthetic: checked and agreed'})).body:null);}return out;};
  const approvalRow=async id=>(await rows('owner','treasury')).find(r=>r.kind==='APPROVAL'&&r.id===id);
  const held=async(who,op,reason,o)=>{const c=await census();const r=await cmd(who,op,{});o[op]=r.body;
    return r.status===403&&r.body.code==='held'&&r.body.reason===reason&&empty(delta(c,await census()));};
  let BUDGET;

  await test('U4-01',async(o,ok)=>{
    o.policies=POL;
    const c0=await census();
    const t=await read('owner','treasury');o.status=t.status;
    const ent=t.body.rows?.find(r=>r.kind==='ENTITY'&&r.id===E),per=t.body.rows?.filter(r=>r.kind==='PERIOD').map(r=>r.id);o.entity=ent;
    ok(t.status===200&&ent?.label==='Synthetic Trading Ltd'&&ent.currency==='XTS','the entity with its base currency');
    ok(per?.includes(PJ)&&per.includes(PF),'both periods');
    o.viewer=(await read('viewer','treasury')).body;ok(o.viewer?.code==='not_authorized','a member without any S11 action is refused');
    o.outsider=(await read('outsider','treasury')).body;ok(o.outsider?.code==='not_authorized','a non-member is refused');
    o.queue_viewer=(await read('viewer','reviews')).body;ok(o.queue_viewer?.code==='not_authorized','the review queue needs ReviewAction');
    o.queue_rev1=(await read('rev1','reviews')).status;ok(o.queue_rev1===200,'a reviewer reads the queue');
    ok(empty(delta(c0,await census())),'reads write nothing');
  });

  await test('U4-02',async(o,ok)=>{
    const ask={entity_id:E,period_id:PJ,purpose_key:'ops.synthetic',approved_amount:'500',valid_until:iso(Date.now()+DAY)};
    const a=await cmd('owner','request_budget_approval',ask);o.ask=a.body;
    const id=a.body.receipt?.approval_request_id;
    ok(a.status===200&&a.body.status==='COMMITTED'&&!!id&&a.body.receipt.amount==='500'&&a.body.receipt.currency==='XTS'&&a.body.receipt.state==='SUBMITTED','approval asked: 500 XTS');
    ok(!(await queue('owner')).some(r=>r.id===id),'not in the requester\'s own queue');
    const q1=(await queue('rev1')).find(r=>r.id===id);o.queue=q1;
    ok(q1?.action_key==='PublishBudget'&&q1.amount==='500'&&q1.currency==='XTS'&&q1.approvals===0&&q1.required===2,'rev1 sees it: 500 XTS, 0 of 2');
    const self=await cmd('owner','review_approve',{...fillReview(q1),reason:'my own'});o.self=self.body;
    ok(self.body.code==='not_authorized','the requester may not review it');
    const r1=await cmd('rev1','review_approve',{...fillReview(q1),reason:'Synthetic: checked'});o.r1=r1.body;
    ok(r1.status===200&&r1.body.receipt?.stage_state==='PENDING','first approval: still pending');
    ok(!(await queue('rev1')).some(r=>r.id===id),'it leaves rev1\'s queue');
    const q2=(await queue('rev2')).find(r=>r.id===id);
    const r2=await cmd('rev2','review_approve',{...fillReview(q2),reason:'Synthetic: agreed'});o.r2=r2.body;
    ok(r2.status===200&&r2.body.receipt?.request_status==='APPROVED','second approval: APPROVED');
    const ap=await approvalRow(id);o.approval=ap;
    ok(ap?.state==='APPROVED'&&ap.used===false&&ap.mine===true&&!!ap.review_id&&ap.action_key==='PublishBudget','listed: approved, unused, mine');
    ok(ap.entity_id===E&&ap.period_id===PJ&&ap.purpose_key==='ops.synthetic'&&ap.party_id===null,'and what it is for');
    const pub={entity_id:E,period_id:PJ,purpose_key:'ops.synthetic',approved_amount:'500',review_id:ap.review_id};
    const p=await cmd('owner','publish_budget',pub);o.publish=p.body;BUDGET=p.body.receipt?.budget_envelope_id;
    ok(p.status===200&&p.body.status==='COMMITTED'&&p.body.receipt?.version==='1'&&p.body.receipt?.state==='ACTIVE','version 1 ACTIVE');
    const b=(await rows('owner','treasury')).find(r=>r.kind==='BUDGET'&&r.id===BUDGET);o.budget=b;
    ok(b?.amount==='500'&&b.headroom==='500'&&b.open_amount==='0'&&b.is_current===true&&b.currency==='XTS','listed: 500, headroom 500');
    ok((await approvalRow(id))?.used===true,'the approval is used');
    const c=await census();const again=await cmd('owner','publish_budget',pub);o.again=again.body;
    ok(again.status===409&&again.body.code==='not_approved'&&again.body.reason==='APPROVAL_INVALID'&&empty(delta(c,await census())),'used again: APPROVAL_INVALID, nothing written');
    // an approval of 500 does not publish 600
    const a2=await cmd('owner','request_budget_approval',{...ask,purpose_key:'ops.other'});const id2=a2.body.receipt?.approval_request_id;
    await reviewBoth(id2);const ap2=await approvalRow(id2);
    const c2=await census();const wrong=await cmd('owner','publish_budget',{...pub,purpose_key:'ops.other',approved_amount:'600',review_id:ap2?.review_id});o.wrong_amount=wrong.body;
    ok(wrong.body.code==='not_approved'&&wrong.body.reason==='APPROVAL_INVALID'&&empty(delta(c2,await census())),'another amount: APPROVAL_INVALID, nothing written');
  });

  await test('U4-03',async(o,ok)=>{
    const until=iso(Date.now()+2*DAY);
    const ask={budget_envelope_id:BUDGET,amount:'300',purpose_ref:BUDGET,commitment_until:until};
    const a=await cmd('owner','request_reserve_approval',{...ask,valid_until:iso(Date.now()+DAY)});o.ask=a.body;
    const id=a.body.receipt?.approval_request_id;ok(a.status===200&&a.body.receipt?.amount==='300','approval asked: 300');
    o.reviews=await reviewBoth(id);ok((await approvalRow(id))?.state==='APPROVED','approved by both');
    const for_=await approvalRow(id);ok(for_.entity_id===E&&for_.budget_envelope_id===BUDGET&&new Date(for_.expires_at).toISOString()===until,'and which budget, until when');
    const r=await cmd('owner','reserve_headroom',ask);o.reserve=r.body;const C=r.body.receipt?.commitment_id;
    ok(r.status===200&&r.body.status==='COMMITTED'&&!!C,'reserved');
    const t=await rows('owner','treasury');
    const b=t.find(x=>x.kind==='BUDGET'&&x.id===BUDGET),cm=t.find(x=>x.kind==='COMMITMENT'&&x.id===C);o.budget=b;o.commitment=cm;
    ok(b?.open_amount==='300'&&b.headroom==='200','budget: 300 open, 200 headroom');
    ok(cm?.state==='RESERVED'&&cm.amount==='300'&&cm.remaining==='300'&&cm.budget_envelope_id===BUDGET,'commitment RESERVED 300');
    const rel=await cmd('owner','release_commitment',{commitment_id:C,reason:'Synthetic: order cancelled'});o.release=rel.body;
    ok(rel.status===200&&rel.body.status==='COMMITTED','released');
    const t2=await rows('owner','treasury');
    ok(t2.find(x=>x.kind==='COMMITMENT'&&x.id===C)?.remaining==='0'&&t2.find(x=>x.kind==='BUDGET'&&x.id===BUDGET)?.headroom==='500','remaining 0, headroom 500 again');
    const c=await census();const again=await cmd('owner','release_commitment',{commitment_id:C,reason:'again'});o.again=again.body;
    ok(again.status>=400&&again.status<500&&typeof again.body.reason==='string','released twice: refused with the rule named');
    ok(empty(delta(c,await census())),'nothing written by the second release');
    ok(await held('owner','b04_consume_commitment','ACTUAL_SPEND_NOT_ADMITTED',o),'CONSUME held before the database');
  });

  await test('U4-04',async(o,ok)=>{
    const party=await cmd('owner','register_party',{party_name:'Synthetic Buyer Ltd',role_key:'customer'});o.party=party.body;const PID=party.body.receipt?.party_id;
    ok(party.status===200&&!!PID,'party registered');
    const ask={party_id:PID,credit_limit:'2000',currency:'XTS',valid_from:iso(Date.now()+10*60_000)};
    const a=await cmd('owner','request_credit_approval',{...ask,valid_until:iso(Date.now()+DAY)});o.ask=a.body;const id=a.body.receipt?.approval_request_id;
    ok(a.status===200&&a.body.receipt?.amount==='2000','approval asked: 2000 XTS');
    await reviewBoth(id);const ap=await approvalRow(id);ok(ap?.state==='APPROVED','approved by both');
    ok(ap?.party_id===PID&&new Date(ap.valid_from).toISOString()===ask.valid_from&&ap.valid_to===null&&ap.entity_id===null,'and for whom, from when');
    const p=await cmd('owner','publish_credit_policy',{...ask,review_id:ap?.review_id});o.publish=p.body;
    ok(p.status===200&&p.body.status==='COMMITTED'&&p.body.receipt?.version==='1'&&p.body.receipt?.state==='ACTIVE','credit limit version 1 ACTIVE');
    const cr=(await rows('owner','treasury')).find(r=>r.kind==='CREDIT'&&r.party_id===PID);o.listed=cr;
    ok(cr?.label==='Synthetic Buyer Ltd'&&cr.amount==='2000'&&cr.currency==='XTS','listed with the party name');
  });

  await test('U4-05',async(o,ok)=>{
    const ops=Object.entries(CONSOLE_OPS).filter(([k,s])=>k.startsWith('b04_')&&s.outcome==='HELD');o.count=ops.length;
    ok(JSON.stringify(ops.map(([k])=>k))===JSON.stringify(B04_HELD),'the named list is exactly the route\'s held B04 commands');
    const bad=[];for(const [op,s] of ops){const x={};if(!await held('owner',op,s.reason,x))bad.push(op);}o.bad=bad;
    ok(ops.length===59&&bad.length===0,'every other B04 command is held with its key, nothing written');
    const c=await census();const v=await cmd('viewer','request_budget_approval',{entity_id:E,period_id:PJ,purpose_key:'ops.x',approved_amount:'1',valid_until:iso(Date.now()+DAY)});
    o.viewer=v.body;ok(v.body.code==='not_authorized'&&empty(delta(c,await census())),'no action: refused, nothing written');
  });

  await test('U4-07',async(o,ok)=>{
    const a=await cmd('owner','request_budget_approval',{entity_id:E,period_id:PF,purpose_key:'ops.rejected',approved_amount:'900',valid_until:iso(Date.now()+DAY)});
    const id=a.body.receipt?.approval_request_id;const q=(await queue('rev1')).find(r=>r.id===id);
    const c=await census();
    const r=await cmd('rev1','review_reject',{...fillReview(q),reason:'Synthetic: the amount is too high'});o.reject=r.body;
    ok(r.status===200&&r.body.receipt?.decision==='REJECT'&&r.body.receipt?.request_status==='REJECTED','rejected with a reason');
    const d=delta(c,await census());o.written=d;ok(d['pol.review_decision']===1&&d['ops.command_receipt']===1,'one decision with its receipt');
    ok(!(await queue('rev2')).some(x=>x.id===id),'a rejected request leaves every queue');
    const ap=await approvalRow(id);o.approval=ap;ok(ap?.state==='REJECTED'&&ap.review_id===null,'listed as rejected, nothing to use');
  });

  await test('U4-06',async(o,ok)=>{
    await admin`DROP FUNCTION api.ui_b04_treasury(text,uuid,uuid)`;await admin`DROP FUNCTION api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)`;
    const t=await read('owner','treasury');o.read=t.body;
    ok(t.status===409&&t.body.code==='held'&&t.body.reason==='B04_NOT_ON_CANONICAL','read: HELD B04_NOT_ON_CANONICAL');
    const a=await cmd('owner','request_budget_approval',{entity_id:E,period_id:PF,purpose_key:'ops.x',approved_amount:'1',valid_until:iso(Date.now()+DAY)});o.ask=a.body;
    ok(a.body.code==='held'&&a.body.reason==='B04_NOT_ON_CANONICAL','approval: HELD B04_NOT_ON_CANONICAL');
  });
  ok=true;
}catch(e){console.error(e);}
const pass=await finish('ui_b04_postgres');
process.exit(ok&&pass?0:1);
