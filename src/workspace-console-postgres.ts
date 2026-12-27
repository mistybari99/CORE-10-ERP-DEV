// PostgreSQL adapter for the workspace console route (UI thread delivery d71277a, integrated by the Lead in Q02b; reviewed twice).
// Every call runs in its OWN transaction as the restricted application role and binds the caller's provider token to that transaction where
// a subject trust key is pinned (bindSubjectIfRequired, api.bind_subject, migration 040: the database itself verifies the subject; with no key
// pinned the call goes on unbound, as the rest of the composed runtime since UI-F1), then calls exactly one reviewed api.* function with the
// verified subject. The adapter maps typed console fields to the writer's request; it adds only values the writer accepts as its sole
// supported option (e.g. the tenant-root scope of the workspace, SCOPE_ALL). It decides nothing: authority, holds, validity, replay and
// effects are the writer's. Reads come from the UI read functions (migrations 067-078), which re-prove authority the same way.
import {createHash} from 'node:crypto';
import type postgres from 'postgres';
import {bindSubjectIfRequired} from './subject-assertion.ts';
import type {WorkspaceConsoleDeps} from './workspace-console-route.ts';

type Verify=(authorization:string)=>Promise<string|null>;
type Q=postgres.TransactionSql;
type In=Readonly<Record<string,unknown>>;
interface Ctx{readonly q:Q;readonly s:string;readonly t:string;readonly sc:string;readonly i:In;readonly k:string}
const unavailable=():never=>{throw new Error('unavailable');};
const one=<T>(rows:readonly T[]):T=>rows[0]??unavailable();
const json=(q:Q,v:unknown)=>q.json(v as never);
const strings=(v:unknown):string[]=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[];

// B04 is PROVISIONAL: its writers and the UI-07 helpers exist only where the B04 chain (067-078, not on canonical) is applied. A database
// without them answers HELD B04_NOT_ON_CANONICAL (42883 undefined function), never a generic failure.
const b04=<T>(f:(c:Ctx)=>Promise<T>)=>async(c:Ctx):Promise<T>=>{
  try{return await f(c);}catch(e){
    if((e as {code?:unknown})?.code==='42883')throw Object.assign(new Error('HELD: B04_NOT_ON_CANONICAL: the B04 writers are not merged into this database'),{code:'55000'});
    throw e;}
};
// The writer's own effect basis for exactly this request (UI-07): amount, currency, digest and the request as the writer reads it.
interface Basis{amount:string;currency:string;effect_digest:string;request:Record<string,unknown>}
const basis=async(q:Q,s:string,t:string,sc:string,action:string,req:Record<string,unknown>):Promise<Basis>=>
  one(await q<Basis[]>`SELECT * FROM api.ui_b04_effect_basis(${s},${t}::uuid,${sc}::uuid,${action},${json(q,req)}::jsonb)`);
// Asking for an approval of money (134, K-156): the server works out amount, currency and digest from this very request and keeps it, so the
// reviewer reads what is asked (review_subject) and the person who asked can finish it later. The same key gives the same request again.
const askApproval=(action:string,pick:(i:In)=>Record<string,unknown>)=>b04(async({q,s,t,sc,i,k}:Ctx)=>{
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.request_effect_review(${s},${t}::uuid,${sc}::uuid,${action},${json(q,pick(i))}::jsonb,
    ${i.valid_until as string}::timestamptz,${k})`);
  return {approval_request_id:r.request_id,action_key:action,amount:r.amount,currency:r.currency,state:'SUBMITTED',required_reviewers:r.required_reviewers,replayed:r.replayed};});
const writer=(fn:string,action:string,pick:(i:In)=>Record<string,unknown>,extra:(i:In)=>Record<string,unknown>=()=>({}))=>b04(async({q,s,t,sc,i,k}:Ctx)=>{
  const b=await basis(q,s,t,sc,action,pick(i));
  return one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[s,t,{...b.request,...extra(i)} as never,k]));});
// The S1 writers (067) take (subject, tenant, request jsonb, key). Their absence (canonical today) reads as undefined function -> HELD.
const S1_SIG:Record<string,string>={define_fiscal_period:'api.define_fiscal_period(text,uuid,jsonb,text)',publish_chart_of_accounts:'api.publish_chart_of_accounts(text,uuid,jsonb,text)',
  set_account_role:'api.set_account_role(text,uuid,jsonb,text)',set_business_option:'api.set_business_option(text,uuid,jsonb,text)',publish_recipe_bom:'api.publish_recipe_bom(text,uuid,jsonb,text)',set_business_item_profile:'api.set_business_item_profile(text,uuid,jsonb,text)',authorize_purchase:'api.authorize_purchase(text,uuid,jsonb,text)',
  record_receipt_evidence:'api.record_receipt_evidence(text,uuid,jsonb,text)',reverse_stock_movement:'api.reverse_stock_movement(text,uuid,jsonb,text)',
  set_account_name:'api.set_account_name(text,uuid,jsonb,text)',
  correct_lot_expiry:'api.correct_lot_expiry(text,uuid,jsonb,text)',
  dispatch_stock:'api.dispatch_stock(text,uuid,jsonb,text)',confirm_receipt:'api.confirm_receipt(text,uuid,jsonb,text)',settle_transfer:'api.settle_transfer(text,uuid,jsonb,text)',
  release_work_order:'api.release_work_order(text,uuid,jsonb,text)',consume_inputs:'api.consume_inputs(text,uuid,jsonb,text)',return_inputs:'api.return_inputs(text,uuid,jsonb,text)',
  record_yield:'api.record_yield(text,uuid,jsonb,text)',reverse_yield:'api.reverse_yield(text,uuid,jsonb,text)',transform_lot:'api.transform_lot(text,uuid,jsonb,text)',pay_supplier_in_cash:'api.pay_supplier_in_cash(text,uuid,jsonb,text)',reverse_supplier_payment:'api.reverse_supplier_payment(text,uuid,jsonb,text)',cancel_work_order:'api.cancel_work_order(text,uuid,jsonb,text)',
  issue_stock:'api.issue_stock(text,uuid,jsonb,text)',record_disposition:'api.record_disposition(text,uuid,jsonb,text)',record_count:'api.record_count(text,uuid,jsonb,text)',
  set_sales_settings:'api.set_sales_settings(text,uuid,jsonb,text)',prepare_price_list:'api.prepare_price_list(text,uuid,jsonb,text)',approve_price:'api.approve_price(text,uuid,jsonb,text)',
  commit_order:'api.commit_order(text,uuid,jsonb,text)',record_cash_tender:'api.record_cash_tender(text,uuid,jsonb,text)',
  cancel_order:'api.cancel_order(text,uuid,jsonb,text)',accept_return:'api.accept_return(text,uuid,jsonb,text)',record_verified_refund:'api.record_verified_refund(text,uuid,jsonb,text)',
  manage_cash_shift:'api.manage_cash_shift(text,uuid,jsonb,text)',record_cash_handover:'api.record_cash_handover(text,uuid,jsonb,text)',
  match_supplier_invoice:'api.match_supplier_invoice(text,uuid,jsonb,text)',resolve_invoice_match:'api.resolve_invoice_match(text,uuid,jsonb,text)',
  register_bank_account:'api.register_bank_account(text,uuid,jsonb,text)',record_manual_bank_tender:'api.record_manual_bank_tender(text,uuid,jsonb,text)',
  allocate_open_item:'api.allocate_open_item(text,uuid,jsonb,text)',reverse_tender_allocation:'api.reverse_tender_allocation(text,uuid,jsonb,text)',record_operating_expense:'api.record_operating_expense(text,uuid,jsonb,text)',
  reclassify_operating_expense:'api.reclassify_operating_expense(text,uuid,jsonb,text)',
  reverse_operating_expense:'api.reverse_operating_expense(text,uuid,jsonb,text)',record_direct_purchase:'api.record_direct_purchase(text,uuid,jsonb,text)',
  withdraw_purchase_slip:'api.withdraw_purchase_slip(text,uuid,jsonb,text)',return_supplier_goods:'api.return_supplier_goods(text,uuid,jsonb,text)',
  recognize_supplier_credit_note:'api.recognize_supplier_credit_note(text,uuid,jsonb,text)',reverse_supplier_credit_note:'api.reverse_supplier_credit_note(text,uuid,jsonb,text)'};
const said=(...names:string[])=>(i:In):Record<string,unknown>=>Object.fromEntries(names.filter(n=>i[n]!==undefined).map(n=>[n,i[n]]));
const present=async(q:Q,fn:string)=>{const [r]=await q<{f:boolean}[]>`SELECT to_regprocedure(${S1_SIG[fn]}) IS NOT NULL AS f`;
  if(!r?.f)throw Object.assign(new Error('undefined function'),{code:'42883'});};
const native=(fn:string,pick:(i:In)=>Record<string,unknown>)=>b04(async({q,s,t,i,k}:Ctx)=>{await present(q,fn);
  return one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[s,t,pick(i) as never,k]));});
const askRequest=(action:string,fn:string,pick:(i:In)=>Record<string,unknown>)=>b04(async({q,s,t,sc,i,k}:Ctx)=>{await present(q,fn);
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.request_action(${s},${t}::uuid,${sc}::uuid,${action},${json(q,pick(i))}::jsonb,${i.reason as string},
    ${[] as string[]}::uuid[],NULL::bigint,${i.valid_until as string}::timestamptz,${k})`);
  return {request_id:r.request_id,action_key:action,state:r.state,required_reviewers:r.required_reviewers,audit_seq:r.audit_seq,replayed:r.replayed};});
// E4: the same request goes to the approval and to the writer, so both are built in one place. A receipt names one delivery note.
const orderOf=(i:In)=>({entity_id:i.entity_id,supplier_id:i.supplier_id,currency:i.currency,approved_limit:i.approved_limit,lines:i.lines});
const boughtOf=(i:In)=>({supplier_id:i.supplier_id,evidence_id:i.slip_id,bought_at:i.bought_at,lines:i.lines});
const roleOf=(i:In)=>({entity_id:i.entity_id,business_id:i.business_id??null,role_key:i.role_key,account_id:i.account_id,expected_revision:i.expected_revision,effective_from:i.effective_from});
// a field nobody filled in is left out, so that the approved request and the change are one and the same
const optionOf=(i:In)=>Object.fromEntries(['entity_id','business_id','option_key','mode','value','reason','expected_revision','effective_from'].filter(f=>i[f]!=null).map(f=>[f,i[f]]));
const recipeOf=(i:In)=>({business_id:i.business_id,output_item_id:i.output_item_id,revision:i.revision,input_lines:i.input_lines,planned_yield:i.planned_yield,effective_from:i.effective_from});
const GOODS=['business_id','item_id','expected_revision','effective_from','roles','can_buy','can_sell','can_stock','can_manufacture','can_rent','can_maintain','accounting_class','tracking_mode','expiry_required',
  'stock_cost_per_site','stock_uom_id','purchase_uom_id','sales_uom_id'];
const goodsOf=(i:In)=>({...Object.fromEntries(GOODS.map(f=>[f,i[f]])),valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false});
const backOf=(i:In)=>({movement_id:i.movement_id,reason:i.reason,evidence_id:i.evidence_id,...(i.counted_at===undefined?{}:{counted_at:i.counted_at})});
const receiptOf=(i:In)=>({po_id:i.po_id,receipt_lines:i.receipt_lines,actual_at:i.actual_at,evidence_ids:[i.note_id]});
// R3: a payment is money that left the bank (OUTFLOW); the bank's document (147) states the same facts, written once here.
const bankOf=(i:In)=>({entity_id:i.entity_id,account_alias:i.account_alias,currency:i.currency,masked_reference:i.masked_reference,ledger_account_id:i.ledger_account_id});
const adviceFacts=(i:In)=>({bank_account_id:String(i.bank_account_id).toLowerCase(),external_ref:i.external_ref,amount:i.amount,currency:i.currency,actual_at:i.actual_at});
const paymentOf=(i:In)=>({...adviceFacts(i),party_id:i.party_id,direction:'OUTFLOW',evidence_id:i.evidence_id,allocations:i.allocations,...(i.site_id===undefined?{}:{site_id:i.site_id})});
// what a payment paid of a supplier's bill: the kind is always this one, a customer's order line is HELD in the command
const offBillOf=(i:In)=>({allocation_id:i.allocation_id,reversal_amount:i.reversal_amount,currency:i.currency,reason:i.reason,evidence_id:i.evidence_id,allocation_kind:'FIN_OPEN_ITEM'});
const useOf=(i:In)=>({open_item_id:i.open_item_id,...(i.supplier_credit_id===undefined?{tender_id:i.tender_id}:{supplier_credit_id:i.supplier_credit_id}),amount:i.amount,currency:i.currency});
// the bank's document of money that came back (211): the same facts, a kind of its own
const returnOf=(i:In)=>{const body=JSON.stringify({schema:'k185.bank-return-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',...adviceFacts(i)});
  return {body,hash:createHash('sha256').update(body).digest('hex')};};
// C-298: the supplier's credit note says who gave it, its number, the amount and the date; the command repeats them and names the goods and the bill
const creditPaperOf=(i:In)=>{const body=JSON.stringify({schema:'c298.supplier-credit-note.synthetic.r1',label:'SYNTHETIC credit note of a supplier (NOT OPERATIONAL)',supplier_credit_number:i.supplier_credit_number,
  supplier_id:String(i.supplier_id).toLowerCase(),amount:i.amount,currency:i.currency,actual_at:i.actual_at});return {body,hash:createHash('sha256').update(body).digest('hex')};};
const creditOf=(i:In)=>({...said('supplier_return_id','original_supplier_document_id','supplier_credit_number','amount','currency','credit_lines','actual_at','evidence_id','other_credit_notes')(i),basis_kind:'INVOICE'});
const adviceOf=(i:In)=>{const body=JSON.stringify({schema:'c261.bank-payment-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',...adviceFacts(i)});
  return {body,hash:createHash('sha256').update(body).digest('hex')};};
// The delivery note (136) is a document of four fields. Its bytes follow from the order and the supplier's note number, so opening and
// registering it state the same digest and no screen handles a file.
const noteOf=(i:In)=>{const body=JSON.stringify({schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',
  note_no:i.note_no,po_id:String(i.po_id).toLowerCase()});return {body,hash:createHash('sha256').update(body).digest('hex')};};
// The voucher of a running cost (167) says the expense word for word, so voucher, approval and command are built from the same fields. Only what was sent is
// passed on: a field that does not belong to the source of the money is refused by its name.
const EXPENSE=['site_id','expense_account_id','amount','currency','actual_at','paid_from','description','party_id','custodian_id','bank_account_id','external_ref','bank_evidence_id','due_date'];
const spentOf=(i:In)=>Object.fromEntries(EXPENSE.filter(f=>i[f]!==undefined).map(f=>[f,i[f]]));
const expenseOf=(i:In)=>({...spentOf(i),evidence_id:i.voucher_id});
const takeBackOf=(i:In)=>({expense_voucher_id:i.expense_id,reason:i.reason,...said('custodian_id','bank_evidence_id')(i)});
const movedOf=(i:In)=>({expense_voucher_id:i.expense_id,expense_account_id:i.expense_account_id,reason:i.reason});
const voucherOf=(i:In)=>{const body=JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'SYNTHETIC expense voucher (NOT OPERATIONAL)',request:spentOf(i)});
  return {body,hash:createHash('sha256').update(body).digest('hex')};};
// C-328 (K-212): the voucher of a supplier paid out of a drawer, made the same way.
const cashPaidOf=said('site_id','custodian_id','party_id','amount','currency','actual_at','allocations');
const supplierVoucherOf=(i:In)=>{const body=JSON.stringify({schema:'k212.supplier-cash-voucher.synthetic.r1',label:'SYNTHETIC voucher of a supplier paid in cash (NOT OPERATIONAL)',request:cashPaidOf(i)});
  return {body,hash:createHash('sha256').update(body).digest('hex')};};
const cashPaymentOf=(i:In)=>({...cashPaidOf(i),evidence_id:i.voucher_id});
// C-329 (K-213): a whole payment taken back. What does not belong to the case is passed on and refused by its name.
const creditBackOf=said('supplier_credit_note_id','reason');
const paymentBackOf=said('tender_id','case','reason','bank_evidence_id','custodian_id','evidence_id');
// C-205 (K-220): what of a delivery goes back to the supplier. The approval and the command say it in the same words.
const sentBackOf=(i:In)=>({receipt_id:i.receipt_id,return_lines:((i.lines??[]) as Record<string,unknown>[]).map(({receipt_line_id,...l})=>({original_line_id:receipt_line_id,...l,disposition:'RETURN_TO_SUPPLIER'})),
  reason:i.reason,evidence_id:i.sheet_id});
// The purchase slip (141), a document of the same pair: the seller, the seller's number and what was paid in all.
const slipOf=(i:In)=>{const body=JSON.stringify({schema:'k138.direct-purchase-note.synthetic.r1',label:'SYNTHETIC purchase slip (NOT OPERATIONAL)',
  note_no:i.slip_no,supplier_id:String(i.supplier_id).toLowerCase(),total:i.total});return {body,hash:createHash('sha256').update(body).digest('hex')};};
// E5, E6: the stock sheet (158) is made the same way, from its kind and the number on the paper.
const sheetOf=(i:In)=>{const body=JSON.stringify({schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',
  sheet_no:i.sheet_no,sheet_kind:i.sheet_kind});return {body,hash:createHash('sha256').update(body).digest('hex')};};
// S13: the count sheet (152) says the step itself, so its bytes follow from the step and the command finds the same facts in it.
const drawerOf=said('site_id','custodian_id','action','actual_at','counted_amount','currency','cash_shift_id');
const handoverOf=said('from_custodian_id','to_custodian_id','amount','currency','actual_at');
const drawerDifferenceOf=(i:In)=>({site_id:i.site_id,custodian_id:i.custodian_id,action:'POST_DIFFERENCE',actual_at:i.actual_at,currency:i.currency,evidence_id:i.sheet_id,cash_shift_id:i.cash_shift_id});
const cashSheet=(command:string,facts:(i:In)=>Record<string,unknown>)=>(i:In)=>{const body=JSON.stringify({schema:'c201.cash-count-sheet.synthetic.r1',
  label:'SYNTHETIC cash count sheet (NOT OPERATIONAL)',command,request:facts(i)});return {body,hash:createHash('sha256').update(body).digest('hex')};};
const cashSheetOf=cashSheet('ManageCashShift',drawerOf),handoverSheetOf=cashSheet('RecordCashHandover',handoverOf);
// A cash count sheet, of a drawer's step or of a handover: opened with the digest of its facts, then registered with the same facts.
const openCashSheet=(sheet:ReturnType<typeof cashSheet>)=>b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'CASH_COUNT',intent_key:k,target_key:'cash_count',version_key:'c201-r1',target_digest:sheet(i).hash,expires_at:i.expires_at})}::jsonb,${k})`));
const registerCashSheet=(sheet:ReturnType<typeof cashSheet>)=>b04(async({q,s,t,sc,i,k})=>{const {body,hash}=sheet(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'CASH_COUNT_SHEET',subject_kind:'CASH_COUNT_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Cash count sheet',content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);});
// B31: the slip of a return (187) says the whole return, in the words of the request that follows it, and the number on the customer's paper.
const slipFacts=said('order_id','reason','return_lines');
const returnSlipOf=(i:In)=>{const body=JSON.stringify({schema:'c268.sale-return-slip.synthetic.r1',label:'SYNTHETIC return slip (NOT OPERATIONAL)',
  command:i.return_lines===undefined?'CancelOrder':'AcceptReturn',paper_no:i.paper_no,request:slipFacts(i)});return {body,hash:createHash('sha256').update(body).digest('hex')};};
const lotDateOf=(i:In)=>({lot_id:i.lot_id,current_expiry_date:i.current_expiry_date,expiry_date:i.expiry_date,reason:i.reason,evidence_ids:[i.sheet_id]});
const wasteOf=(i:In)=>({item_id:i.item_id,...said('lot_id')(i),uom_id:i.uom_id,location_id:i.location_id,qty:i.qty,disposition_kind:i.disposition_kind,reason:i.reason,evidence_ids:[i.sheet_id]});
// W-03: a line is known by its place in the list, so the approval and the command that follows it say the same.
const numbered=(lines:unknown,after=0)=>((lines??[]) as Record<string,unknown>[]).map((l,n)=>({line_key:String(after+n+1),...l}));
// PB2: what came out of an order, in the words of the command, for the approval and the command alike; the spoiled lines are numbered after the good ones.
const yieldOf=(i:In)=>({work_order_id:i.work_order_id,output_lines:numbered(i.output_lines),waste_lines:numbered(i.waste_lines,((i.output_lines??[]) as unknown[]).length),
  cost_evidence_ids:[i.sheet_id],final:true,actual_at:i.actual_at});
// C-038: the lines of the three lists are numbered one after the other, so no number stands twice in one entry.
const changeOf=(i:In)=>{const n=(x:unknown)=>((x??[]) as unknown[]).length,put=n(i.input_lines),came=n(i.output_lines);return {method_version_id:i.method_version_id,input_lines:numbered(i.input_lines),
  output_lines:numbered(i.output_lines,put),loss_lines:numbered(i.loss_lines,put+came),cost_evidence_ids:[i.sheet_id],actual_at:i.actual_at};};
const unmadeOf=(i:In)=>({yield_id:i.yield_id,reason:i.reason,evidence_id:i.sheet_id});
const cancelOf=(i:In)=>({work_order_id:i.work_order_id,reason:i.reason});
const restOf=(i:In)=>({transfer_id:i.transfer_id,settlement_kind:i.settlement_kind,lines:numbered(i.lines),reason:i.reason,actual_at:i.actual_at,evidence_ids:[i.sheet_id]});
const differenceOf=(i:In)=>({count_id:i.count_id,discrepancy_ids:i.discrepancy_ids,reason:i.reason});
// The document's id follows from the tenant and the idempotency key, so the same command sent again names the same document.
const documentId=(t:string,k:string)=>createHash('sha256').update(t+' '+k).digest('hex').slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})/,'$1-$2-$3-$4-');
// ReviewAction (052): the row's request exactly as read; no evidence ids; the writer compares version, stage, payload hash and route again.
const review=(decision:'APPROVE'|'REJECT'|'RETURN'|'ACKNOWLEDGE')=>async({q,s,t,i,k}:Ctx)=>{
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.review_action(${s},${t}::uuid,${i.request_id as string}::uuid,${decision},${i.reason as string},
    ${[] as string[]}::uuid[],${i.expected_request_version as number}::bigint,${i.review_stage_key as string},${i.request_payload_hash as string},
    ${i.route_version_id as string}::uuid,${i.stage_assignment_id as string}::uuid,${k})`);
  return {review_id:r.review_id,decision,request_status:r.request_status,stage_state:r.stage_state,replayed:r.replayed};};

const transition=(to:'WITHDRAW'|'EXPIRE')=>async({q,s,t,i,k}:Ctx)=>{
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.transition_request(${s},${t}::uuid,${i.request_id as string}::uuid,${to},${i.reason as string},
    ${i.expected_version as number}::bigint,${k})`);
  return {request_id:r.subject_ref,transition:to,state:r.state,version:r.version,transition_id:r.transition_id,audit_seq:r.audit_seq,replayed:r.replayed};};

const READS:Record<string,(c:Ctx)=>Promise<unknown>>={
  status:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_workspace_status(${s},${t}::uuid,${sc}::uuid)`}),
  my_authority:async({q,s,t,sc,i})=>({rows:await q`SELECT * FROM api.ui_my_authority(${s},${t}::uuid,${sc}::uuid,${i.actions as string[]}::text[])`}),
  staff:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_staff_authority(${s},${t}::uuid,${sc}::uuid)`}),
  grant_places:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_grant_places(${s},${t}::uuid,${sc}::uuid)`}),
  // 047 reader (GrantSupport or RevokeSupport at the tenant root); UI-02 readers (current root membership).
  support:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.support_grants(${s},${t}::uuid,${sc}::uuid)`}),
  lifecycle:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_tenant_lifecycle(${s},${t}::uuid,${sc}::uuid)`}),
  resource:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_resource_mode(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-03 readers: ResolveEffectiveConfiguration at the scope; ComposeProfile, PreviewActivation or ActivateProfile at the scope.
  // UI-002: project only 055's public CURRENT fields. No nested parameters or arbitrary JSON.
  resolve_effective_configuration:async({q,s,t,sc,i})=>{
    const context={scope_ref:sc,selectors:i.selectors};
    const {result}=one(await q<{result:Record<string,unknown>}[]>`SELECT api.resolve_effective_configuration(
      ${s},${t}::uuid,${i.setting_key as string},${json(q,context)}::jsonb,${i.as_of as string}::timestamptz,'CURRENT',NULL::uuid) AS result`);
    const {state,setting_key,definition_version,policy_epoch,reason_keys}=result;
    if(setting_key!==i.setting_key||typeof state!=='string'||!['ACTIVE','INHERITED','NO_CURRENT_EFFECT','BLOCKED','UNKNOWN','HELD','UNSUPPORTED'].includes(state)||
      typeof definition_version!=='string'||!Number.isSafeInteger(policy_epoch)||!Array.isArray(reason_keys)||
      !reason_keys.every(x=>['HELD','TRACKING_MANDATORY_SOURCE_ABSENT','NO_SOURCE_ROW_AT_AS_OF','SETTING_FAMILY_NOT_BUILT_IN_G'].includes(x)))return unavailable();
    const row:Record<string,unknown>={state,setting_key,definition_version,policy_epoch,reason_keys};
    if(state==='ACTIVE'||state==='INHERITED'){
      for(const key of ['effective_value_ref','origin_scope_ref','valid_until'])if(typeof result[key]==='string')row[key]=result[key];
    }
    return {rows:[row]};
  },
  configuration:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_attribute_schemas(${s},${t}::uuid,${sc}::uuid)`}),
  profile:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_profile_catalog(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-04 readers: RegisterParty; RegisterItem, PublishConversion or RegisterBarcode (one read serves the item, unit and barcode screens).
  parties:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_parties(${s},${t}::uuid,${sc}::uuid)`}),
  items:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_item_master(${s},${t}::uuid,${sc}::uuid)`}),
  units:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_item_master(${s},${t}::uuid,${sc}::uuid)`}),
  barcodes:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_item_master(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-05 readers: CaptureOccurrence; ResolveDuplicate or CaptureOccurrence; current root membership.
  forms:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_paper_forms(${s},${t}::uuid,${sc}::uuid)`}),
  duplicates:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_duplicate_cases(${s},${t}::uuid,${sc}::uuid)`}),
  // 222 reader: the way of every chart of accounts, and the accounts of one paper.
  charts:async({q,s,t,sc,i})=>({rows:await q`SELECT * FROM api.chart_definitions(${s},${t}::uuid,${sc}::uuid,${(i.artifact_id as string|undefined)??null}::uuid)`}),
  // 132 reader: the steps of the method definition path at the workspace root.
  method_definitions:async({q,s,t,sc,i})=>({rows:await q`SELECT * FROM api.ui_method_definitions(${s},${t}::uuid,${sc}::uuid,${(i.action_key as string|undefined)??null}::text)`}),
  openings:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_openings(${s},${t}::uuid,${sc}::uuid)`}),
  opening_plan:async({q,s,t,sc,i})=>one(await q<{plan:Record<string,unknown>}[]>`SELECT api.ui_opening_plan(${s},${t}::uuid,${sc}::uuid,${(i.batch_id as string|undefined)??null}::uuid) AS plan`).plan,
  // UI-08 reader: ReviewAction at the scope (the review queue). UI-07 reader (B04, PROVISIONAL): any S11 action at the scope.
  reviews:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_review_queue(${s},${t}::uuid,${sc}::uuid)`}),
  review_subject:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_review_subject(${s},${t}::uuid,${sc}::uuid,${(i.request_id as string|undefined)??null}::uuid) AS r`).r,
  // UI-10 reader (B02-F): RegisterRoleKey or AssignRoleKey at the scope.
  roles:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_reviewer_roles(${s},${t}::uuid,${sc}::uuid)`}),
  devices:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_devices(${s},${t}::uuid,${sc}::uuid)`}),
  work_context:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_work_context(${s},${t}::uuid,${sc}::uuid)`}),
  my_requests:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_my_requests(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-09 reader (B02-E): any hierarchy or site writer's action at the scope.
  hierarchy:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_business_hierarchy(${s},${t}::uuid,${sc}::uuid)`}),
  business_home:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_business_home(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid) AS r`).r,
  opening_sheet:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_opening_sheet(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid) AS r`).r,
  treasury:b04(async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_b04_treasury(${s},${t}::uuid,${sc}::uuid)`})),
  manual_purchase_options:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_purchase_requests(${s},${t}::uuid,${sc}::uuid,NULL::uuid,${(i.site_id as string|undefined)??null}::uuid,${(i.page as number|undefined)??0}::integer,NULL::uuid,NULL::uuid,${(i.business_id as string|undefined)??null}::uuid) AS report`).report,
  purchase_requests:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_purchase_requests(${s},${t}::uuid,${sc}::uuid,${(i.site_id as string|undefined)??null}::uuid,NULL::uuid,${(i.page as number|undefined)??0}::integer,${(i.purchase_request_id as string|undefined)??null}::uuid,${(i.after_request_id as string|undefined)??null}::uuid,${(i.business_id as string|undefined)??null}::uuid) AS report`).report,
  // R1 (#181): stock on hand and stock value per site and item, from the rows the 116 stock engine wrote.
  stock_on_hand:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_stock_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'stock_on_hand',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  stock_valuation:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_stock_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'stock_valuation',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  receipts:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_stock_documents(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'receipts',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  stock_movements:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_stock_documents(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'stock_movements',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  lots:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_lots(${s},${t}::uuid,${sc}::uuid,${(i.after_lot_id as string|undefined)??null}::uuid) AS r`).r as Record<string,unknown>,
  stock_places:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_stock_places(${s},${t}::uuid,${sc}::uuid,${(i.location_id as string|undefined)??null}::uuid,
    ${(i.after_account_id as string|undefined)??null}::uuid) AS r`).r,
  stock_counts:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_stock_counts(${s},${t}::uuid,${sc}::uuid,${(i.count_id as string|undefined)??null}::uuid,
    ${(i.after_count_id as string|undefined)??null}::uuid) AS r`).r,
  transformations:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_transformations(${s},${t}::uuid,${sc}::uuid,${(i.site_id as string|undefined)??null}::uuid,
    ${(i.after_transformation_id as string|undefined)??null}::uuid) AS r`).r,
  work_orders:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_work_orders(${s},${t}::uuid,${sc}::uuid,${(i.site_id as string|undefined)??null}::uuid,
    ${(i.after_work_order_id as string|undefined)??null}::uuid,${(i.show as string|undefined)??null}::text) AS r`).r,
  stock_transfers:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_stock_transfers(${s},${t}::uuid,${sc}::uuid,${(i.after_transfer_id as string|undefined)??null}::uuid,
    ${(i.show as string|undefined)??null}::text) AS r`).r,
  account_names:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_account_names(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid) AS r`).r,
  account_roles:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_account_roles(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid) AS r`).r,
  item_settings:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_item_settings(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.item_id as string|undefined)??null}::uuid) AS r`).r,
  recipes:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_recipes(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.item_id as string|undefined)??null}::uuid) AS r`).r,
  business_options:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_business_options(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid) AS r`).r,
  purchase_orders:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_purchase_orders(${s},${t}::uuid,${sc}::uuid,${(i.po_id as string|undefined)??null}::uuid,
    ${(i.after_po_id as string|undefined)??null}::uuid) AS r`).r,
  direct_purchases:async({q,s,t,sc})=>one(await q<{r:unknown}[]>`SELECT api.ui_direct_purchases(${s},${t}::uuid,${sc}::uuid) AS r`).r,
  operating_expenses:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_operating_expenses(${s},${t}::uuid,${sc}::uuid,${(i.after_expense_id as string|undefined)??null}::uuid) AS r`).r,
  // R4 (179, 182): what the counter and the price screens need, and the four sales reports
  sales_setup:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_sales_setup(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.price_rule_id as string|undefined)??null}::uuid,${(i.find as string|undefined)??null}::text) AS r`).r,
  sales_counter:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_sales_counter(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,${(i.find as string|undefined)??null}::text) AS r`).r,
  cash_drawers:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_cash_drawers(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid) AS r`).r,
  shop_day:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_shop_day(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,${(i.day as string|undefined)??null}::date) AS r`).r,
  sale:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_sale(${s},${t}::uuid,${sc}::uuid,${(i.order_id as string|undefined)??null}::uuid) AS r`).r,
  sales:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_sales_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'sales',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  customer_dues:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_sales_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'customer_dues',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  customer_payments:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_sales_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'customer_payments',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  daily_sales:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_sales_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'daily_sales',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  below_cost:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_below_cost(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  supplier_invoices:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_supplier_invoices(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid,
    ${(i.po_id as string|undefined)??null}::uuid,${(i.after_match_id as string|undefined)??null}::uuid) AS r`).r,
  bank_accounts:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_bank_accounts(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid) AS r`).r,
  supplier_payment_desk:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_supplier_payment_desk(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid,
    ${(i.supplier_id as string|undefined)??null}::uuid) AS r`).r,
  paid_bills:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_paid_bills(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid,
    ${(i.supplier_id as string|undefined)??null}::uuid) AS r`).r,
  supplier_returns:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_supplier_returns(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,
    ${(i.site_id as string|undefined)??null}::uuid,${(i.receipt_id as string|undefined)??null}::uuid,${(i.after_receipt_id as string|undefined)??null}::uuid) AS r`).r,
  supplier_credits_back:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_supplier_credits_back(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid,
    ${(i.supplier_id as string|undefined)??null}::uuid,${(i.supplier_credit_note_id as string|undefined)??null}::uuid) AS r`).r,
  supplier_credits:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_supplier_credits(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid,${(i.supplier_id as string|undefined)??null}::uuid,
    ${(i.supplier_return_id as string|undefined)??null}::uuid,${(i.original_supplier_document_id as string|undefined)??null}::uuid,${i.credit_lines===undefined?null:json(q,i.credit_lines)}::jsonb) AS r`).r,
  payments_back:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_payments_back(${s},${t}::uuid,${sc}::uuid,${(i.entity_id as string|undefined)??null}::uuid,
    ${(i.supplier_id as string|undefined)??null}::uuid,${(i.tender_id as string|undefined)??null}::uuid) AS r`).r,
  supplier_bills:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_supplier_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'supplier_bills',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  supplier_payables:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_supplier_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'supplier_payables',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  supplier_cash:async({q,s,t,sc,i})=>one(await q<{r:unknown}[]>`SELECT api.ui_supplier_cash(${s},${t}::uuid,${sc}::uuid,${(i.site_id as string|undefined)??null}::uuid,
    ${(i.supplier_id as string|undefined)??null}::uuid) AS r`).r as Record<string,unknown>,
  supplier_payments:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_supplier_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'supplier_payments',
    ${(i.as_of as string|undefined)??null}::timestamptz,${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  journals:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_ledger_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'journals',
    ${(i.from_at as string|undefined)??null}::timestamptz,${(i.as_of as string|undefined)??null}::timestamptz,
    ${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  trial_balance:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_ledger_report(${s},${t}::uuid,${sc}::uuid,${(i.business_id as string|undefined)??null}::uuid,${(i.site_id as string|undefined)??null}::uuid,'trial_balance',
    ${(i.from_at as string|undefined)??null}::timestamptz,${(i.as_of as string|undefined)??null}::timestamptz,
    ${(i.page as number|undefined)??0}::integer,${(i.snapshot as string|undefined)??null}::text) AS report`).report,
  // C-301 / C-299 (#270, #280): the caller's evidence intents and the registered evidence of the two admitted 105 pairs; metadata only.
  // C-21 StageOpeningR1 (#282): the opening sources of this scope and the batches staged from them. for_stage is set only by the route's own
  // check before the writer: the read then refuses unless the exact source belongs to the workspace scope.
  opening_staging:async({q,s,t,sc,i})=>one(await q<{report:unknown}[]>`SELECT api.ui_opening_staging(${s},${t}::uuid,${sc}::uuid,${(i.artifact_id as string|undefined)?.toLowerCase()??null}::uuid,${i.for_stage===true}::boolean) AS report`).report,
  // #350 (#352): the legal entities where the caller may open an intent or register evidence, and the open opening intents of a chosen one.
  evidence_places:async({q,s,t,sc})=>one(await q<{report:unknown}[]>`SELECT api.ui_evidence_places(${s},${t}::uuid,${sc}::uuid) AS report`).report,
  evidence_intents:async({q,s,t,sc})=>one(await q<{report:unknown}[]>`SELECT api.ui_evidence_intents(${s},${t}::uuid,${sc}::uuid) AS report`).report,
  rule_evidence:async({q,s,t,sc})=>one(await q<{report:unknown}[]>`SELECT api.ui_registered_evidence(${s},${t}::uuid,${sc}::uuid,'RULE_DEFINITION') AS report`).report,
  opening_evidence:async({q,s,t,sc})=>one(await q<{report:unknown}[]>`SELECT api.ui_registered_evidence(${s},${t}::uuid,${sc}::uuid,'OPENING_IMPORT') AS report`).report,
  b04_books:b04(async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_b04_books(${s},${t}::uuid,${sc}::uuid)`})),
};
// The B03 writers take one jsonb request (060-063); the request is built here from the typed console fields exactly as the writer reads it.
const b03=(fn:string)=>async(q:Q,s:string,t:string,req:Record<string,unknown>,k:string)=>
  one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[s,t,req as never,k]));
// C-299 (#280): only the two pairs admitted by 105. A retry must keep its original quarantine object id.
// a chart of accounts (084, 222): its family and the schema of its paper
const CHART={family:'account_definition_ref',schema:'b04.chart_of_accounts.r1'};
const registerEvidence=(opening:boolean)=>async({q,s,t,sc,i,k}:Ctx)=>{
  const request={scope_id:sc.toLowerCase(),kind:opening?'OPENING_SOURCE_DOCUMENT':'RULE_DEFINITION_DOCUMENT',
    subject_kind:opening?'OPENING_IMPORT_INTENT':'RULE_DEFINITION_INTENT',subject_id:(i.intent_id as string|undefined)?.toLowerCase(),
    quarantined_object_ref:t.toLowerCase()+'/'+(i.quarantine_id as string|undefined)?.toLowerCase(),
    expected_content_hash:i.expected_content_hash,captured_at:i.captured_at,source_description:i.source_description,
    content_base64:i.content_base64};
  const row=one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,${json(q,request)}::jsonb,${k})`);
  return {...row,state:'QUARANTINED'};
};
const COMMANDS:Record<string,(c:Ctx)=>Promise<Record<string,unknown>>>={
  // C-21 StageOpeningR1 (106): header row 1 and one-to-one mappings only; the writer takes the scope from the source and proves authority there.
  stage_opening_r1:async({q,s,t,i,k})=>{
    const row_mapping={template_version_id:(i.template_version_id as string|undefined)?.toLowerCase(),header_row:1,
      source_timezone:i.source_timezone,blank_policy:i.blank_policy,mappings:i.mappings};
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.stage_opening(${s},${t}::uuid,${json(q,{artifact_id:(i.artifact_id as string|undefined)?.toLowerCase(),
      as_of:i.as_of,source_hash:i.source_hash,row_mapping})}::jsonb,${k})`);
  },
  register_rule_definition_evidence:registerEvidence(false),
  register_opening_source_evidence:registerEvidence(true),
  // C-301 OpenEvidenceIntent (058): the workspace scope is the intent scope.
  open_evidence_intent:async({q,s,t,sc,i,k})=>{
    const request={scope_id:sc.toLowerCase(),intent_kind:i.intent_kind,intent_key:i.intent_key,target_key:i.target_key,
      version_key:i.version_key,target_digest:i.target_digest,expires_at:i.expires_at};
    const row=one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,${json(q,request)}::jsonb,${k})`);
    return {intent_id:row.intent_id,command_receipt_id:row.command_receipt_id,audit_seq:row.audit_seq,replayed:row.replayed,state:'RECORDED'};
  },
  // B02-F: AddMember (048) adds a membership at the workspace's root (the writer finds the root itself); RegisterRoleKey and AssignRoleKey (051)
  // at the workspace's root scope. ASSIGN carries no reason and REVOKE no end time, exactly as the writer requires.
  add_member:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.add_member(${s},${t}::uuid,${i.principal_id as string}::uuid,
    ${(i.valid_to as string|undefined)??null}::timestamptz,${k})`),
  register_role_key:async({q,s,t,k,i})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_role_key(${s},${t}::uuid,${i.reviewer_role as string},${i.role_kind as string},${k})`),
  assign_role:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.assign_role_key(${s},${t}::uuid,${sc}::uuid,${i.reviewer_role as string},
    ${i.principal_id as string}::uuid,'ASSIGN',${i.expected_version as number}::integer,${(i.valid_to as string|undefined)??null}::timestamptz,NULL::text,${k})`),
  revoke_role:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.assign_role_key(${s},${t}::uuid,${sc}::uuid,${i.reviewer_role as string},
    ${i.principal_id as string}::uuid,'REVOKE',${i.expected_version as number}::integer,NULL::timestamptz,${i.reason as string},${k})`),
  enroll_device:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.enroll_device(${s},${t}::uuid,${sc}::uuid,${i.principal_id as string}::uuid,
    ${i.device_key as string},${i.public_key_fingerprint as string},${i.valid_from as string}::timestamptz,${i.valid_to as string}::timestamptz,${k})`),
  revoke_device:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.revoke_device(${s},${t}::uuid,${sc}::uuid,${i.device_id as string}::uuid,
    ${i.reason as string},${i.effective_at as string}::timestamptz,${k})`),
  switch_context:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.switch_context(${s},${t}::uuid,${json(q,{tenant_id:t,
    ...Object.fromEntries((['entity_id','business_id','site_id','location_id'] as const).filter(f=>i[f]!==undefined).map(f=>[f,i[f]]))})}::jsonb,${k})`),
  check_scope:async({q,s,t,i})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.resolve_scope(${s},${t}::uuid,${json(q,{action_key:i.action_key,scope_id:i.place_id})}::jsonb)`),
  delegate_authority:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.grant_authority(${s},${t}::uuid,${json(q,{
    subject_id:i.subject_id,action_key:i.action_key,scope_id:i.place_id,valid_from:i.valid_from,valid_to:i.valid_to,effect:'ALLOW',delegable:i.delegable,
    parent_grant_id:i.parent_grant_id,record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'})}::jsonb,${k})`),
  // B02-E (050/051): every writer proves its own action at the workspace's root scope and re-checks every value. The command receipt id and
  // audit sequence are the writer's own; nothing is computed here.
  provision_legal_entity:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.provision_legal_entity(${s},${t}::uuid,${sc}::uuid,
    ${i.legal_name as string},${i.base_currency as string},${i.jurisdiction_key as string},NULL::text,${k},${i.effective_from as string}::timestamptz,
    ${(i.evidence_id as string|undefined)??null}::uuid)`),
  provision_business:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.provision_business(${s},${t}::uuid,${sc}::uuid,
    ${i.entity_id as string}::uuid,${i.business_name as string},${i.profile_version_id as string}::uuid,${i.locale as string},${i.base_currency as string},
    ${i.timezone as string},${k},${i.effective_from as string}::timestamptz)`),
  transition_business_lifecycle:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.transition_business_lifecycle(${s},${t}::uuid,${sc}::uuid,
    ${i.business_id as string}::uuid,${i.transition as string},${i.effective_at as string}::timestamptz,${i.reason as string},${i.review_evidence_id as string}::uuid,
    ${i.reconciliation_ids as string[]}::uuid[],${i.expected_version as number}::bigint,${k})`),
  create_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_create_site(${s},${t}::uuid,${sc}::uuid,
    ${i.business_id as string}::uuid,${i.site_name as string},${i.site_kind as string},${i.effective_from as string}::timestamptz,${i.site_code as string},${k})`),
  configure_location:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.configure_location(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${(i.parent_location_id as string|undefined)??null}::uuid,${i.location_code as string},${i.location_kind as string},
    ${(i.custodian_id as string|undefined)??null}::uuid,${i.effective_from as string}::timestamptz,${k})`),
  pause_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_pause_site(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${i.reason as string},${i.effective_from as string}::timestamptz,${i.disposition_plan_id as string}::uuid,${k})`),
  resume_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_resume_site(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${i.effective_at as string}::timestamptz,${i.reconciliation_ids as string[]}::uuid[],${i.review_evidence_id as string}::uuid,
    ${i.expected_version as number}::integer,${k})`),
  close_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_close_site(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${i.effective_at as string}::timestamptz,${i.reason as string},${i.review_evidence_id as string}::uuid,
    ${i.reconciliation_ids as string[]}::uuid[],${i.expected_version as number}::integer,${k})`),
  // GrantAuthority (048/051): the workspace scope is the grant scope; SCOPE_ALL and the registered field default are the only supported narrowing.
  record_purchase_request_synthetic:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.record_purchase_request_synthetic(${s},${t}::uuid,${json(q,{
      needed_at:i.needed_at,reason:i.reason,
      entity_id:(i.entity_id as string|undefined)?.toLowerCase(),site_id:(i.site_id as string|undefined)?.toLowerCase(),
      lines:(i.lines as {item_id:string;uom_id:string}[]|undefined)?.map(line=>({
        ...line,item_id:line.item_id.toLowerCase(),uom_id:line.uom_id.toLowerCase()
      }))
    })}::jsonb,${k})`),
  grant_authority:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.grant_authority(${s},${t}::uuid,${json(q,{
    subject_id:i.subject_id,action_key:i.action_key,scope_id:sc,valid_from:i.valid_from,valid_to:i.valid_to,effect:i.effect,delegable:i.delegable,
    record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'})}::jsonb,${k})`),
  // GrantAuthority below the tenant root (051, C-001): the same writer with the chosen place as the grant scope; the writer checks that the
  // place is current in this tenant with its whole chain, and R-08 inheritance OFF keeps the grant to exactly that place.
  grant_authority_below_root:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.grant_authority(${s},${t}::uuid,${json(q,{
    subject_id:i.subject_id,action_key:i.action_key,scope_id:i.place_id,valid_from:i.valid_from,valid_to:i.valid_to,effect:i.effect,delegable:i.delegable,
    record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'})}::jsonb,${k})`),
  // GrantSupport (038/042): support for the workspace's own root scope, at most 72 hours (the writer's policy), with the tenant's consent record.
  grant_support:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.grant_support(${s},${t}::uuid,${sc}::uuid,
    ${i.support_principal_id as string}::uuid,${sc}::uuid,${i.expires_at as string}::timestamptz,${i.consent_evidence_id as string}::uuid,${k})`),
  revoke_support:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.revoke_support(${s},${t}::uuid,${sc}::uuid,
    ${i.support_grant_id as string}::uuid,${i.reason as string},${k})`),
  // DefineAttribute (055): units and rule handler are held by the writer and never sent (the console shows them held).
  define_attribute:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.define_attribute(${s},${t}::uuid,${sc}::uuid,
    ${i.entity_kind as string},${i.attribute_key as string},${i.value_type as string},${i.sensitivity as string},${(i.allowed_values as string[]|undefined)??null}::text[],
    NULL::text,${(i.precision as number|undefined)??null}::integer,NULL::text,${i.effective_from as string}::timestamptz,${(i.expected_version as number|undefined)??null}::bigint,${k})`),
  // ComposeProfile (043): the plan for the workspace's root scope; the result and the writer's reasons as plain strings.
  compose_profile:async({q,s,t,sc,i,k})=>{const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.compose_profile(${s},${t}::uuid,${sc}::uuid,
    ${i.business_id as string}::uuid,${i.profile_version_id as string}::uuid,${i.pack_version_ids as string[]}::uuid[],${i.method_version_ids as string[]}::uuid[],${k})`);
    return {activation_plan_id:r.activation_plan_id,result:r.result,reasons:strings(r.reasons),replayed:r.replayed};},
  // PreviewActivation (043/053): the stored preview, summarised to what a person decides on (no hash body beyond the preview hash).
  preview_activation:async({q,s,t,sc,i})=>{const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.preview_activation(${s},${t}::uuid,${sc}::uuid,${i.activation_plan_id as string}::uuid)`);
    const el=Array.isArray(r.eligibility)?r.eligibility as {action_key?:unknown;eligible?:unknown}[]:[];
    const re=(r.reactivation??{}) as {mode?:unknown;active_plan_id?:unknown},cap=((r.diff??{}) as {capabilities?:{added?:unknown;removed?:unknown}}).capabilities??{};
    return {activation_plan_id:r.activation_plan_id,preview_hash:r.preview_hash,eligible_actions:strings(el.filter(x=>x.eligible===true).map(x=>x.action_key)),
      not_eligible_actions:strings(el.filter(x=>x.eligible!==true).map(x=>x.action_key)),open_obligations:Array.isArray(r.open_obligations)?r.open_obligations.length:0,
      reactivation_mode:typeof re.mode==='string'?re.mode:null,active_plan_id:typeof re.active_plan_id==='string'?re.active_plan_id:null,
      capabilities_added:strings(cap.added),capabilities_removed:strings(cap.removed)};},
  // RegisterParty (060): an ORGANIZATION party (every other kind HELD) with one role at the workspace root, starting now.
  register_party:async({q,s,t,sc,i,k})=>b03('register_party')(q,s,t,{party_name:i.party_name,party_kind:'ORGANIZATION',
    roles:[{scope_id:sc,role_key:i.role_key,...(i.valid_to===undefined?{}:{valid_to:i.valid_to})}]},k),
  // RegisterItem (062): the base item; no variant or alias (both HELD). The result's tracking state is the writer's (UNKNOWN).
  register_item:async({q,s,t,i,k})=>b03('register_item')(q,s,t,{item_name:i.item_name,item_kind:i.item_kind,base_uom_id:i.base_uom_id},k),
  publish_conversion:async({q,s,t,i,k})=>b03('publish_conversion')(q,s,t,{from_uom_id:i.from_uom_id,to_uom_id:i.to_uom_id,numerator:i.numerator,
    denominator:i.denominator,rounding:i.rounding,effective_from:i.effective_from,...(i.item_id===undefined?{}:{item_id:i.item_id})},k),
  publish_unit:async({q,s,t,i,k})=>b03('publish_unit')(q,s,t,{unit_code:i.unit_code,dimension:i.dimension,precision:i.precision},k),
  // RegisterBarcode (062): the plain branch at the workspace root (selected scheme, pack and variant branches HELD).
  register_barcode:async({q,s,t,sc,i,k})=>b03('register_barcode')(q,s,t,{item_id:i.item_id,code:i.code,scheme:i.scheme,scope_id:sc},k),
  // CaptureOccurrence (063): the facts of one filled paper form; no evidence ids (HELD). form_hash comes from the UI-05 read and the writer
  // checks it against the form again.
  capture_occurrence:async({q,s,t,i,k})=>b03('capture_occurrence')(q,s,t,{form_version_id:i.form_version_id,origin_id:i.origin_id,occurred_at:i.occurred_at,
    actual_facts:{form_schema_version_id:i.form_version_id,values:i.values,form_hash:i.form_hash},evidence_ids:[]},k),
  resolve_duplicate:async({q,s,t,i,k})=>b03('resolve_duplicate')(q,s,t,{dedup_case_id:i.dedup_case_id,decision:i.decision,reason:i.reason,evidence_ids:[]},k),
  // ApproveOpening (126): two independent reviewers decide on the server's own amount and digest; then a holder posts the batch, whole.
  request_opening_approval:askApproval('ApproveOpening',i=>({batch_id:i.batch_id})),
  approve_opening:b04(async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.approve_opening(${s},${t}::uuid,
    ${json(q,{batch_id:i.batch_id,review_receipt_id:i.review_receipt_id})}::jsonb,${k})`)),
  // 053 and 049 through 132: the proof of the current release, its platform review and registration, then the definition's request and
  // registration. Every value is one the method_definitions read showed; each writer proves its own authority and checks them again.
  record_release_evidence:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.record_evidence(${s},${t}::uuid,${sc}::uuid,${'aud.release_identity'},
    ${i.release_id as string}::uuid,${i.environment as string},${i.artifact_hash as string},${i.test_key as string},${i.result as string},${i.artifact_id as string}::uuid,${k})`),
  review_capability_registration:async({q,s,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.review_capability_registration(${s},${i.registration_digest as string},
    ${i.decision as string},${i.reason as string},${i.valid_until as string}::timestamptz,${k})`),
  register_capability:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_capability(${s},${i.action_key as string},${i.handler_key as string},
    ${i.schema_version as string},${[] as string[]}::uuid[],${i.proof_id as string}::uuid,${t}::uuid,${i.review_id as string}::uuid,${k})`),
  request_method_definition:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.request_method_definition(${s},${t}::uuid,${sc}::uuid,${i.action_key as string},
    ${i.version_key as string},${i.schema_version as string},${i.artifact_id as string}::uuid,${i.artifact_hash as string},${i.intent_id as string}::uuid,${i.valid_until as string}::timestamptz,${k}::text)`),
  // the typed forms of 065 and 084: the family and its schema are said here, once
  request_chart_definition:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.request_method_definition(${s},${t}::uuid,${sc}::uuid,${CHART.family}::text,${i.chart_key as string}::text,
    ${i.version_key as string}::text,${CHART.schema}::text,${i.artifact_id as string}::uuid,${i.artifact_hash as string}::text,${i.intent_id as string}::uuid,${i.valid_until as string}::timestamptz,${k}::text)`),
  register_chart_definition:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_method_definition(${s},${t}::uuid,${sc}::uuid,${CHART.family}::text,${i.approval_id as string}::uuid,
    ${i.effective_from as string}::timestamptz,NULL::timestamptz,${k}::text)`),
  register_method_definition:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_method_definition(${s},${t}::uuid,${sc}::uuid,${i.approval_id as string}::uuid,
    ${i.effective_from as string}::timestamptz,${(i.effective_to as string|undefined)??null}::timestamptz,${k}::text)`),
  revoke_authority:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.revoke_authority(${s},${t}::uuid,${i.grant_id as string}::uuid,${i.reason as string},${k})`),
  review_approve:review('APPROVE'),
  review_reject:review('REJECT'),
  review_return:review('RETURN'),
  review_acknowledge:review('ACKNOWLEDGE'),
  // TransitionRequest (052): WITHDRAW by the requester, EXPIRE once the review window has passed. The request's version is the one the
  // UI-14 read showed (compare-and-set: 40001 stale_expected_version).
  withdraw_request:transition('WITHDRAW'),
  expire_request:transition('EXPIRE'),
  // B04 S11 (077, PROVISIONAL). Budget: the entity's base currency is the writer's only accepted currency, so the basis fills it.
  request_budget_approval:askApproval('PublishBudget',i=>({entity_id:i.entity_id,period_id:i.period_id,purpose_key:i.purpose_key,approved_amount:i.approved_amount})),
  publish_budget:writer('publish_budget','PublishBudget',i=>({entity_id:i.entity_id,period_id:i.period_id,purpose_key:i.purpose_key,approved_amount:i.approved_amount}),
    i=>({review_id:i.review_id})),
  // Reservation: the entity and currency are the budget's (the writer's only accepted values); the writer finds the approval by its digest.
  request_reserve_approval:askApproval('ReserveHeadroom',i=>({budget_envelope_id:i.budget_envelope_id,amount:i.amount,purpose_ref:i.purpose_ref,expires_at:i.commitment_until})),
  reserve_headroom:writer('reserve_headroom','ReserveHeadroom',i=>({budget_envelope_id:i.budget_envelope_id,amount:i.amount,purpose_ref:i.purpose_ref,expires_at:i.commitment_until})),
  // Release (RELEASE branch only; CONSUME HELD): the commitment and the person's reason.
  release_commitment:b04(async({q,s,t,i,k})=>one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.release_commitment($1,$2::uuid,$3::jsonb,$4)`,
    [s,t,{commitment_id:i.commitment_id,reason:i.reason} as never,k]))),
  // Credit policy: for the workspace's own scope (the console works at the tenant root).
  request_credit_approval:askApproval('PublishCreditPolicy',i=>({party_id:i.party_id,credit_limit:i.credit_limit,currency:i.currency,valid_from:i.valid_from,
    ...(i.valid_to===undefined?{}:{valid_to:i.valid_to})})),
  publish_credit_policy:writer('publish_credit_policy','PublishCreditPolicy',i=>({party_id:i.party_id,credit_limit:i.credit_limit,currency:i.currency,
    valid_from:i.valid_from,...(i.valid_to===undefined?{}:{valid_to:i.valid_to})}),i=>({review_id:i.review_id})),
  // UI-B04-S1 (067, PROVISIONAL). A 052 request for exactly the payload the writer will adopt (the writer compares the digest of its own
  // request without review_id). The request writer is merged on canonical, so the S1 writer's presence is checked first: without it the
  // step is HELD B04_NOT_ON_CANONICAL like every other B04 step.
  b04_request_period_approval:askRequest('DefineFiscalPeriod','define_fiscal_period',i=>({entity_id:i.entity_id,starts_on:i.starts_on,ends_on:i.ends_on})),
  // E1 (#169, #345): the 084 public journal writers take the typed request as it is. Both ops are HELD on the route, so nothing reaches these
  // adapters today and neither is named in OP_FUNCTIONS (UI-B06: no HELD op names a function).
  b04_post_journal:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.post_journal(${s},${t}::uuid,${json(q,i)}::jsonb,${k})`),
  b04_reverse_journal:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.reverse_journal(${s},${t}::uuid,${json(q,i)}::jsonb,${k})`),
  b04_define_fiscal_period:native('define_fiscal_period',i=>({entity_id:i.entity_id,starts_on:i.starts_on,ends_on:i.ends_on,review_id:i.review_id})),
  b04_request_chart_approval:askRequest('PublishChartOfAccounts','publish_chart_of_accounts',i=>({entity_id:i.entity_id,revision:i.revision,
    account_definition_ref:i.account_definition_ref,effective_from:i.effective_from})),
  b04_publish_chart_of_accounts:native('publish_chart_of_accounts',i=>({entity_id:i.entity_id,revision:i.revision,account_definition_ref:i.account_definition_ref,
    effective_from:i.effective_from,review_id:i.review_id})),
  // E4 (123, 124, 135 to 137): account roles, the purchase order, the goods receipt and the reversal of a stock movement.
  set_account_role:native('set_account_role',i=>({...roleOf(i),...(i.review_id==null?{}:{review_id:i.review_id})})),
  request_account_role_change:askRequest('SetAccountRole','set_account_role',roleOf),
  set_business_option:native('set_business_option',i=>({...optionOf(i),...(i.review_id==null?{}:{review_id:i.review_id})})),
  request_business_option:askRequest('SetBusinessOption','set_business_option',optionOf),
  request_recipe:askRequest('PublishRecipeBOM','publish_recipe_bom',recipeOf),
  set_item_settings:native('set_business_item_profile',goodsOf),
  set_item_aside:native('set_business_item_profile',i=>({business_id:i.business_id,item_id:i.item_id,expected_revision:i.expected_revision,effective_from:i.effective_from,state:'SUSPENDED'})),
  publish_recipe:native('publish_recipe_bom',i=>({...recipeOf(i),review_id:i.review_id})),
  request_purchase_approval:askApproval('AuthorizePurchase',orderOf),
  b04_authorize_purchase:native('authorize_purchase',orderOf),
  open_delivery_note:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'GOODS_RECEIPT',intent_key:k,target_key:'goods_receipt',version_key:'c25-r1',target_digest:noteOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_delivery_note:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=noteOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'GOODS_RECEIPT_NOTE',subject_kind:'GOODS_RECEIPT_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Delivery note '+i.note_no,content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_receipt_approval:askApproval('RecordReceiptEvidence',receiptOf),
  b04_record_receipt_evidence:native('record_receipt_evidence',receiptOf),
  // K-138 (141): goods bought without an order
  open_purchase_slip:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'GOODS_RECEIPT',intent_key:k,target_key:'goods_receipt',version_key:'k138-r1',target_digest:slipOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_purchase_slip:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=slipOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'GOODS_RECEIPT_NOTE',subject_kind:'GOODS_RECEIPT_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Purchase slip '+i.slip_no,content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  withdraw_purchase_slip:native('withdraw_purchase_slip',i=>({evidence_id:i.slip_id,reason:i.reason})),
  request_direct_purchase_approval:askApproval('RecordDirectPurchase',boughtOf),
  b04_record_direct_purchase:native('record_direct_purchase',boughtOf),
  request_stock_reversal:askRequest('ReverseStockMovement','reverse_stock_movement',backOf),
  b04_reverse_stock_movement:native('reverse_stock_movement',i=>({...backOf(i),review_id:i.review_id})),
  // E5, E6 (158 to 160): the stock sheet, goods used at a site, waste, a count and its differences.
  open_stock_sheet:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'STOCK_SHEET',intent_key:k,target_key:'stock_sheet',version_key:'e5-r1',target_digest:sheetOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_stock_sheet:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=sheetOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'STOCK_SHEET',subject_kind:'STOCK_SHEET_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Stock sheet '+i.sheet_no,content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_lot_expiry:askRequest('CorrectLotExpiry','correct_lot_expiry',lotDateOf),
  correct_lot_expiry:native('correct_lot_expiry',i=>({...lotDateOf(i),review_id:i.review_id})),
  b04_issue_stock:native('issue_stock',i=>({location_id:i.location_id,purpose_ref:i.purpose_ref,lines:i.lines,actual_at:i.actual_at,evidence_id:i.sheet_id})),
  request_waste_approval:askApproval('RecordDisposition',i=>({...wasteOf(i),approved_limit:i.approved_limit})),
  b04_record_disposition:native('record_disposition',wasteOf),
  release_work_order:native('release_work_order',i=>({bom_version_id:i.bom_version_id,site_id:i.site_id,output_item_id:i.output_item_id,planned_qty:i.planned_qty,planned_start:i.planned_start})),
  consume_inputs:native('consume_inputs',i=>({work_order_id:i.work_order_id,input_lines:numbered(i.lines),evidence_ids:[i.sheet_id],actual_at:i.actual_at})),
  return_inputs:native('return_inputs',i=>({work_order_id:i.work_order_id,issue_ref:i.issue_ref,lines:numbered(i.lines),actual_at:i.actual_at,evidence_id:i.sheet_id})),
  record_yield:native('record_yield',yieldOf),
  request_yield_approval:askApproval('RecordYield',yieldOf),
  request_work_order_cancellation:askRequest('CancelWorkOrder','cancel_work_order',cancelOf),
  cancel_work_order:native('cancel_work_order',i=>({...cancelOf(i),review_id:i.review_id})),
  request_yield_reversal_approval:askApproval('ReverseYield',unmadeOf),
  reverse_yield:native('reverse_yield',unmadeOf),
  request_transform_approval:askApproval('TransformLot',changeOf),
  transform_lot:native('transform_lot',changeOf),
  // W-03: the shipment's own id follows from the workspace and the request key, so the same request sent again is the same shipment.
  b04_dispatch_stock:b04(async({q,s,t,i,k})=>{await present(q,'dispatch_stock');
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.dispatch_stock(${s},${t}::uuid,${json(q,{transfer_id:documentId(t.toLowerCase(),k),from_location_id:i.from_location_id,to_location_id:i.to_location_id,
      lines:numbered(i.lines),dispatched_at:i.dispatched_at,evidence_ids:[i.sheet_id]})}::jsonb,${k})`);}),
  set_account_name:native('set_account_name',i=>({account_id:i.account_id,names:i.names,expected_revision:i.expected_revision})),
  b04_confirm_receipt:native('confirm_receipt',i=>({transfer_id:i.transfer_id,received_lines:numbered(i.lines),received_at:i.received_at,evidence_ids:[i.sheet_id]})),
  request_transfer_settlement_approval:askApproval('SettleTransfer',restOf),
  b04_settle_transfer:native('settle_transfer',restOf),
  // L2 (159-163): a business's sales options, its price list, a counter sale and the cash it brings. A field that is not sent is not in the request.
  set_sales_settings:native('set_sales_settings',said('business_id','expected_revision','walk_in_customer_id','price_needs_second_person','max_discount_percent','customer_credit_allowed',
    'walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sale_below_cost_stops','return_paper_required','customer_advance_allowed','return_days_limit','sell_from')),
  open_cash_sheet:openCashSheet(cashSheetOf),register_cash_sheet:registerCashSheet(cashSheetOf),
  b04_manage_cash_shift:native('manage_cash_shift',i=>({...drawerOf(i),evidence_id:i.sheet_id})),
  request_cash_difference_approval:askApproval('ManageCashShift',drawerDifferenceOf),b04_post_cash_difference:native('manage_cash_shift',drawerDifferenceOf),
  open_handover_sheet:openCashSheet(handoverSheetOf),register_handover_sheet:registerCashSheet(handoverSheetOf),
  b04_record_cash_handover:native('record_cash_handover',i=>({...handoverOf(i),evidence_ids:[i.sheet_id]})),
  prepare_price_list:native('prepare_price_list',said('scope_id','expected_revision','lines','note','replaces_waiting')),
  approve_price:native('approve_price',said('scope_id','price_rule_id','effective_from','proof_id')),
  commit_order:native('commit_order',said('customer_id','price_version_id','cash_shift_id','currency','channel','delivery_method','order_lines')),
  b04_record_cash_tender:native('record_cash_tender',said('cash_shift_id','order_id','party_id','amount','currency','actual_at','evidence_id','advance_amount')),
  use_customer_advance:native('allocate_open_item',useOf),
  request_advance_refund_approval:askApproval('RecordVerifiedRefund',said('refund_id','original_tender_id','amount','currency','verified_evidence_id')),
  open_return_slip:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'SALE_RETURN',intent_key:k,target_key:'sale_return',version_key:'c268-r1',target_digest:returnSlipOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_return_slip:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=returnSlipOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'SALE_RETURN_SLIP',subject_kind:'SALE_RETURN_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Return slip',content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_sale_return_approval:askApproval('CancelOrder',said('order_id','reason','evidence_id')),
  cancel_order:native('cancel_order',said('order_id','reason','evidence_id','review_id')),
  request_part_return_approval:askApproval('AcceptReturn',said('order_id','reason','return_lines','evidence_ids')),
  accept_return:native('accept_return',said('order_id','reason','return_lines','evidence_ids','review_id')),
  b04_record_verified_refund:native('record_verified_refund',said('refund_id','original_tender_id','cash_shift_id','amount','currency','actual_at','verified_evidence_id')),
  b04_record_count:native('record_count',i=>({location_id:i.location_id,snapshot_at:i.snapshot_at,observations:i.observations,evidence_ids:[i.sheet_id]})),
  request_count_approval:askApproval('ApproveCountAdjustment',i=>({...differenceOf(i),approved_limit:i.approved_limit})),
  b04_approve_count_adjustment:writer('approve_count_adjustment','ApproveCountAdjustment',differenceOf),
  // R3 (145 to 149): the supplier's bill, the bank account, the bank's document, the payment and the use of an advance.
  b04_match_supplier_invoice:native('match_supplier_invoice',i=>({po_id:i.po_id,supplier_id:i.supplier_id,invoice_number:i.invoice_number,invoice_date:i.invoice_date,currency:i.currency,
    receipt_ids:i.receipt_ids,invoice_lines:i.invoice_lines})),
  request_supplier_return_approval:askApproval('ReturnSupplierGoods',sentBackOf),b04_return_supplier_goods:native('return_supplier_goods',sentBackOf),
  open_supplier_credit_paper:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'SUPPLIER_CREDIT',intent_key:k,target_key:'supplier_credit',version_key:'c298-r1',target_digest:creditPaperOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_supplier_credit_paper:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=creditPaperOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'SUPPLIER_CREDIT_NOTE',subject_kind:'SUPPLIER_CREDIT_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Credit note of a supplier',content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_supplier_credit_approval:askApproval('RecognizeSupplierCreditNote',creditOf),recognize_supplier_credit_note:native('recognize_supplier_credit_note',creditOf),
  request_supplier_credit_back_approval:askApproval('ReverseSupplierCreditNote',creditBackOf),reverse_supplier_credit_note:native('reverse_supplier_credit_note',creditBackOf),
  b04_resolve_invoice_match:native('resolve_invoice_match',i=>({match_id:i.match_id,decision:i.decision,reason:i.reason,...(i.other_bill_ids===undefined?{}:{other_bill_ids:i.other_bill_ids})})),
  request_bank_account:askRequest('RegisterBankAccount','register_bank_account',bankOf),
  register_bank_account:native('register_bank_account',i=>({...bankOf(i),...(i.review_id==null?{}:{review_id:i.review_id})})),
  open_bank_advice:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'BANK_PAYMENT',intent_key:k,target_key:'bank_payment',version_key:'c261-r1',target_digest:adviceOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_bank_advice:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=adviceOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'BANK_PAYMENT_ADVICE',subject_kind:'BANK_PAYMENT_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Bank payment '+i.external_ref,content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_supplier_payment_approval:askApproval('RecordManualBankTender',paymentOf),
  b04_record_manual_bank_tender:native('record_manual_bank_tender',paymentOf),
  request_advance_use_approval:askApproval('AllocateOpenItem',useOf),
  b04_allocate_open_item:native('allocate_open_item',useOf),
  request_payment_off_bill_approval:askApproval('ReverseTenderAllocation',offBillOf),
  b04_reverse_tender_allocation:native('reverse_tender_allocation',offBillOf),
  // C-328 (K-212): a supplier's bills paid out of a drawer
  open_supplier_voucher:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'SUPPLIER_CASH',intent_key:k,target_key:'supplier_cash_payment',version_key:'k212-r1',target_digest:supplierVoucherOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_supplier_voucher:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=supplierVoucherOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'SUPPLIER_CASH_VOUCHER',subject_kind:'SUPPLIER_CASH_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Supplier paid in cash',content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_supplier_cash_approval:askApproval('PaySupplierInCash',cashPaymentOf),
  pay_supplier_in_cash:native('pay_supplier_in_cash',cashPaymentOf),
  request_payment_back_approval:askApproval('ReverseSupplierPayment',paymentBackOf),reverse_supplier_payment:native('reverse_supplier_payment',paymentBackOf),
  // C-318 (167): a shop's running cost
  open_expense_voucher:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'EXPENSE',intent_key:k,target_key:'operating_expense',version_key:'c318-r1',target_digest:voucherOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_expense_voucher:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=voucherOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Expense voucher '+i.description,content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_operating_expense_approval:askApproval('RecordOperatingExpense',expenseOf),
  b04_record_operating_expense:native('record_operating_expense',expenseOf),
  request_expense_reversal_approval:askApproval('ReverseOperatingExpense',takeBackOf),
  b04_reverse_operating_expense:native('reverse_operating_expense',takeBackOf),
  open_bank_return_advice:b04(async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.open_evidence_intent(${s},${t}::uuid,
    ${json(q,{scope_id:sc.toLowerCase(),intent_kind:'BANK_RETURN',intent_key:k,target_key:'bank_return',version_key:'k185-r1',target_digest:returnOf(i).hash,expires_at:i.expires_at})}::jsonb,${k})`)),
  register_bank_return_advice:b04(async({q,s,t,sc,i,k})=>{const {body,hash}=returnOf(i),tenant=t.toLowerCase();
    return one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_evidence_artifact(${s},${t}::uuid,
      ${json(q,{scope_id:sc.toLowerCase(),kind:'BANK_RETURN_ADVICE',subject_kind:'BANK_RETURN_INTENT',subject_id:i.intent_id,quarantined_object_ref:tenant+'/'+documentId(tenant,k),
        expected_content_hash:hash,captured_at:i.captured_at,source_description:'Bank money back '+i.external_ref,content_base64:Buffer.from(body).toString('base64')})}::jsonb,${k})`);}),
  request_expense_move_approval:askApproval('ReclassifyOperatingExpense',movedOf),
  b04_reclassify_operating_expense:native('reclassify_operating_expense',movedOf),
};

// M1b Owner preview rule (2026-12-14 00:30 Asia/Dhaka): for every op this adapter serves, the api.* functions it calls (a B04 approval request
// also names the writer that would use the approval: asking for an approval nothing can use is not offered). released() lists an op only when
// every one of them exists in THIS database and the application role may execute it, and a command or the gated read only when this database
// passes the DEMO gate (072). It decides nothing else: each writer still re-proves authority, holds and the gate. tests/workspace-console-bind
// UI-B06 checks that these names are exactly the calls in this file.
// The earlier and current report contracts have the same SQL names. Match
// the executable overload, not a different function in the same namespace.
const PURCHASE_SIGNATURE='api.ui_purchase_requests(text,uuid,uuid,uuid,uuid,integer,uuid,uuid,uuid)';
const LEDGER_SIGNATURE='api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text)';
export const OP_FUNCTIONS:Readonly<Record<string,readonly string[]>>=Object.freeze({
  status:['api.ui_workspace_status'],my_authority:['api.ui_my_authority'],staff:['api.ui_staff_authority'],grant_places:['api.ui_grant_places'],support:['api.support_grants'],
  lifecycle:['api.ui_tenant_lifecycle'],resource:['api.ui_resource_mode'],resolve_effective_configuration:['api.resolve_effective_configuration'],
  configuration:['api.ui_attribute_schemas'],profile:['api.ui_profile_catalog'],parties:['api.ui_parties'],items:['api.ui_item_master'],units:['api.ui_item_master'],
  barcodes:['api.ui_item_master'],forms:['api.ui_paper_forms'],duplicates:['api.ui_duplicate_cases'],openings:['api.ui_openings'],opening_plan:['api.ui_opening_plan'],business_home:['api.ui_business_home'],opening_sheet:['api.ui_opening_sheet'],
  request_opening_approval:['api.request_effect_review','api.approve_opening'],approve_opening:['api.approve_opening'],reviews:['api.ui_review_queue'],review_subject:['api.ui_review_subject'],
  roles:['api.ui_reviewer_roles'],devices:['api.ui_devices'],work_context:['api.ui_work_context'],my_requests:['api.ui_my_requests'],
  journals:['api.ui_ledger_report'],trial_balance:['api.ui_ledger_report'],
  stock_on_hand:['api.ui_stock_report'],stock_valuation:['api.ui_stock_report'],
  supplier_bills:['api.ui_supplier_report'],supplier_payables:['api.ui_supplier_report'],supplier_payments:['api.ui_supplier_report'],
  manual_purchase_options:['api.ui_purchase_requests'],purchase_requests:['api.ui_purchase_requests'],
  record_purchase_request_synthetic:['api.record_purchase_request_synthetic'],
  opening_staging:['api.ui_opening_staging'],stage_opening_r1:['api.stage_opening'],
  evidence_places:['api.ui_evidence_places'],
  evidence_intents:['api.ui_evidence_intents'],open_evidence_intent:['api.open_evidence_intent'],
  rule_evidence:['api.ui_registered_evidence'],opening_evidence:['api.ui_registered_evidence'],
  register_rule_definition_evidence:['api.register_evidence_artifact'],register_opening_source_evidence:['api.register_evidence_artifact'],
  hierarchy:['api.ui_business_hierarchy'],treasury:['api.ui_b04_treasury'],b04_books:['api.ui_b04_books'],add_member:['api.add_member'],
  register_role_key:['api.register_role_key'],assign_role:['api.assign_role_key'],revoke_role:['api.assign_role_key'],enroll_device:['api.enroll_device'],
  revoke_device:['api.revoke_device'],switch_context:['api.switch_context'],check_scope:['api.resolve_scope'],delegate_authority:['api.grant_authority'],
  provision_legal_entity:['api.provision_legal_entity'],provision_business:['api.provision_business'],transition_business_lifecycle:['api.transition_business_lifecycle'],
  create_site:['api.command_create_site'],configure_location:['api.configure_location'],pause_site:['api.command_pause_site'],resume_site:['api.command_resume_site'],
  close_site:['api.command_close_site'],grant_authority:['api.grant_authority'],grant_authority_below_root:['api.grant_authority'],grant_support:['api.grant_support'],revoke_support:['api.revoke_support'],
  define_attribute:['api.define_attribute'],compose_profile:['api.compose_profile'],preview_activation:['api.preview_activation'],register_party:['api.register_party'],
  register_item:['api.register_item'],publish_conversion:['api.publish_conversion'],publish_unit:['api.publish_unit'],register_barcode:['api.register_barcode'],
  charts:['api.chart_definitions'],request_chart_definition:['api.request_method_definition'],register_chart_definition:['api.register_method_definition'],
  method_definitions:['api.ui_method_definitions'],record_release_evidence:['api.record_evidence'],review_capability_registration:['api.review_capability_registration'],
  register_capability:['api.register_capability'],request_method_definition:['api.request_method_definition'],register_method_definition:['api.register_method_definition'],
  capture_occurrence:['api.capture_occurrence'],resolve_duplicate:['api.resolve_duplicate'],revoke_authority:['api.revoke_authority'],
  review_approve:['api.review_action'],review_reject:['api.review_action'],review_return:['api.review_action'],review_acknowledge:['api.review_action'],
  withdraw_request:['api.transition_request'],expire_request:['api.transition_request'],
  request_budget_approval:['api.request_effect_review','api.publish_budget'],publish_budget:['api.ui_b04_effect_basis','api.publish_budget'],
  request_reserve_approval:['api.request_effect_review','api.reserve_headroom'],
  reserve_headroom:['api.ui_b04_effect_basis','api.reserve_headroom'],release_commitment:['api.release_commitment'],
  request_credit_approval:['api.request_effect_review','api.publish_credit_policy'],
  publish_credit_policy:['api.ui_b04_effect_basis','api.publish_credit_policy'],b04_request_period_approval:['api.request_action','api.define_fiscal_period'],
  b04_define_fiscal_period:['api.define_fiscal_period'],b04_request_chart_approval:['api.request_action','api.publish_chart_of_accounts'],
  b04_publish_chart_of_accounts:['api.publish_chart_of_accounts'],
  account_names:['api.ui_account_names'],set_account_name:['api.set_account_name'],
  account_roles:['api.ui_account_roles'],set_account_role:['api.set_account_role'],request_account_role_change:['api.request_action','api.set_account_role'],
  item_settings:['api.ui_item_settings'],set_item_settings:['api.set_business_item_profile'],set_item_aside:['api.set_business_item_profile'],
  recipes:['api.ui_recipes'],request_recipe:['api.request_action','api.publish_recipe_bom'],publish_recipe:['api.publish_recipe_bom'],business_options:['api.ui_business_options'],set_business_option:['api.set_business_option'],request_business_option:['api.request_action','api.set_business_option'],purchase_orders:['api.ui_purchase_orders'],
  receipts:['api.ui_stock_documents'],stock_movements:['api.ui_stock_documents'],
  request_purchase_approval:['api.request_effect_review','api.authorize_purchase'],b04_authorize_purchase:['api.authorize_purchase'],
  direct_purchases:['api.ui_direct_purchases'],open_purchase_slip:['api.open_evidence_intent'],register_purchase_slip:['api.register_evidence_artifact'],
  withdraw_purchase_slip:['api.withdraw_purchase_slip'],
  request_direct_purchase_approval:['api.request_effect_review','api.record_direct_purchase'],b04_record_direct_purchase:['api.record_direct_purchase'],
  open_delivery_note:['api.open_evidence_intent'],register_delivery_note:['api.register_evidence_artifact'],
  request_receipt_approval:['api.request_effect_review','api.record_receipt_evidence'],b04_record_receipt_evidence:['api.record_receipt_evidence'],
  request_stock_reversal:['api.request_action','api.reverse_stock_movement'],b04_reverse_stock_movement:['api.reverse_stock_movement'],
  lots:['api.ui_lots'],request_lot_expiry:['api.request_action','api.correct_lot_expiry'],correct_lot_expiry:['api.correct_lot_expiry'],
  stock_places:['api.ui_stock_places'],stock_counts:['api.ui_stock_counts'],open_stock_sheet:['api.open_evidence_intent'],register_stock_sheet:['api.register_evidence_artifact'],
  transformations:['api.ui_transformations'],request_transform_approval:['api.request_effect_review','api.transform_lot'],transform_lot:['api.transform_lot'],
  work_orders:['api.ui_work_orders'],release_work_order:['api.release_work_order'],consume_inputs:['api.consume_inputs'],return_inputs:['api.return_inputs'],record_yield:['api.record_yield'],
  request_yield_approval:['api.request_effect_review','api.record_yield'],request_work_order_cancellation:['api.request_action','api.cancel_work_order'],cancel_work_order:['api.cancel_work_order'],
  request_yield_reversal_approval:['api.request_effect_review','api.reverse_yield'],reverse_yield:['api.reverse_yield'],
  stock_transfers:['api.ui_stock_transfers'],b04_dispatch_stock:['api.dispatch_stock'],b04_confirm_receipt:['api.confirm_receipt'],request_transfer_settlement_approval:['api.request_effect_review','api.settle_transfer'],
  b04_settle_transfer:['api.settle_transfer'],b04_issue_stock:['api.issue_stock'],request_waste_approval:['api.request_effect_review','api.record_disposition'],b04_record_disposition:['api.record_disposition'],
  b04_record_count:['api.record_count'],request_count_approval:['api.request_effect_review','api.approve_count_adjustment'],
  b04_approve_count_adjustment:['api.ui_b04_effect_basis','api.approve_count_adjustment'],
  cash_drawers:['api.ui_cash_drawers'],shop_day:['api.ui_shop_day'],open_cash_sheet:['api.open_evidence_intent'],register_cash_sheet:['api.register_evidence_artifact'],b04_manage_cash_shift:['api.manage_cash_shift'],request_cash_difference_approval:['api.request_effect_review','api.manage_cash_shift'],b04_post_cash_difference:['api.manage_cash_shift'],
  open_handover_sheet:['api.open_evidence_intent'],register_handover_sheet:['api.register_evidence_artifact'],b04_record_cash_handover:['api.record_cash_handover'],
  sales_setup:['api.ui_sales_setup'],sales_counter:['api.ui_sales_counter'],sale:['api.ui_sale'],sales:['api.ui_sales_report'],customer_dues:['api.ui_sales_report'],
  customer_payments:['api.ui_sales_report'],daily_sales:['api.ui_sales_report'],below_cost:['api.ui_below_cost'],set_sales_settings:['api.set_sales_settings'],prepare_price_list:['api.prepare_price_list'],
  approve_price:['api.approve_price'],commit_order:['api.commit_order'],use_customer_advance:['api.allocate_open_item'],request_advance_refund_approval:['api.request_effect_review','api.record_verified_refund'],open_return_slip:['api.open_evidence_intent'],register_return_slip:['api.register_evidence_artifact'],request_sale_return_approval:['api.request_effect_review','api.cancel_order'],cancel_order:['api.cancel_order'],request_part_return_approval:['api.request_effect_review','api.accept_return'],accept_return:['api.accept_return'],b04_record_verified_refund:['api.record_verified_refund'],b04_record_cash_tender:['api.record_cash_tender'],
  supplier_invoices:['api.ui_supplier_invoices'],b04_match_supplier_invoice:['api.match_supplier_invoice'],b04_resolve_invoice_match:['api.resolve_invoice_match'],
  bank_accounts:['api.ui_bank_accounts'],request_bank_account:['api.request_action','api.register_bank_account'],register_bank_account:['api.register_bank_account'],
  supplier_cash:['api.ui_supplier_cash'],open_supplier_voucher:['api.open_evidence_intent'],register_supplier_voucher:['api.register_evidence_artifact'],
  request_supplier_cash_approval:['api.request_effect_review','api.pay_supplier_in_cash'],pay_supplier_in_cash:['api.pay_supplier_in_cash'],
  operating_expenses:['api.ui_operating_expenses'],open_expense_voucher:['api.open_evidence_intent'],register_expense_voucher:['api.register_evidence_artifact'],
  request_operating_expense_approval:['api.request_effect_review','api.record_operating_expense'],b04_record_operating_expense:['api.record_operating_expense'],
  request_expense_reversal_approval:['api.request_effect_review','api.reverse_operating_expense'],b04_reverse_operating_expense:['api.reverse_operating_expense'],
  open_bank_return_advice:['api.open_evidence_intent'],register_bank_return_advice:['api.register_evidence_artifact'],
  request_expense_move_approval:['api.request_effect_review','api.reclassify_operating_expense'],b04_reclassify_operating_expense:['api.reclassify_operating_expense'],
  supplier_payment_desk:['api.ui_supplier_payment_desk'],open_bank_advice:['api.open_evidence_intent'],register_bank_advice:['api.register_evidence_artifact'],
  request_supplier_payment_approval:['api.request_effect_review','api.record_manual_bank_tender'],b04_record_manual_bank_tender:['api.record_manual_bank_tender'],
  request_advance_use_approval:['api.request_effect_review','api.allocate_open_item'],b04_allocate_open_item:['api.allocate_open_item'],
  supplier_returns:['api.ui_supplier_returns'],request_supplier_return_approval:['api.request_effect_review','api.return_supplier_goods'],b04_return_supplier_goods:['api.return_supplier_goods'],
  supplier_credits:['api.ui_supplier_credits'],open_supplier_credit_paper:['api.open_evidence_intent'],register_supplier_credit_paper:['api.register_evidence_artifact'],
  request_supplier_credit_approval:['api.request_effect_review','api.recognize_supplier_credit_note'],recognize_supplier_credit_note:['api.recognize_supplier_credit_note'],
  supplier_credits_back:['api.ui_supplier_credits_back'],request_supplier_credit_back_approval:['api.request_effect_review','api.reverse_supplier_credit_note'],reverse_supplier_credit_note:['api.reverse_supplier_credit_note'],
  payments_back:['api.ui_payments_back'],request_payment_back_approval:['api.request_effect_review','api.reverse_supplier_payment'],reverse_supplier_payment:['api.reverse_supplier_payment'],
  paid_bills:['api.ui_paid_bills'],request_payment_off_bill_approval:['api.request_effect_review','api.reverse_tender_allocation'],b04_reverse_tender_allocation:['api.reverse_tender_allocation'],
});
const GATED_READS=new Set(['resolve_effective_configuration']);

export interface ConsoleOptions{readonly visibility?:'RELEASED_ONLY'|'BUILT'}
export function createWorkspaceConsole(sql:postgres.Sql,verify:Verify,options:ConsoleOptions={}):WorkspaceConsoleDeps{
  // A command first passes the DEMO gate (UI-06, MC04 DEMO-ENV-r1): without this database's live synthetic marker it is refused HELD
  // ENVIRONMENT_NOT_DEMO in the same transaction, before the writer runs, so nothing is written. UI-002 also requires this marker even though it is read-only.
  const run=async<T>(authorization:string,tenantId:string,scopeId:string,input:In,key:string,demoGate:boolean,work:(c:Ctx)=>Promise<T>):Promise<T>=>{
    const s=typeof authorization==='string'&&authorization.length?await verify(authorization):null;
    if(!s)throw new TypeError('restricted_unauthenticated');
    // Lead integration Q02b review round 1 (SEC-1), corrected in round 2 (SEC-R2-1): bind as the rest of the composed runtime does since UI-F1.
    // With no subject key pinned the call goes on UNBOUND and each api function's own guard decides: the UI readers that require a bound
    // subject (048 api._require_bound_subject) answer HELD, so the screen shows held, not "sign-in ended"; the support read and the writers that
    // rely on 040 api._require_verified_subject alone run unbound (a no-op until a key is pinned; authority is still re-proved by each function).
    // tests/workspace-console-bind.test.mjs UI-B01 and UI-B05 pin both.
    return sql.begin(async q=>{await bindSubjectIfRequired(q,authorization,s);if(demoGate)await q`SELECT api.ui_require_demo_environment()`;
      return work({q,s,t:tenantId,sc:scopeId,i:input,k:key});}) as Promise<T>;
  };
  // The release probe: one transaction as the restricted application role, for a verified subject only. A HELD answer from the DEMO gate means
  // "not DEMO" (no command shown); any other fault of the gate fails the probe (nothing is shown, the route answers unavailable).
  let facts:{at:number;rows:readonly {f:string;bound:boolean}[]}|null=null;
  // M1b P1 rework (Owner, 2026-12-14 02:00 Asia/Dhaka): "Show a read if it actually answers for the signed-in user on this deployment." With a
  // place (the catalog), every released read that is not DEMO-gated is run once for this caller there, inside a savepoint that is always
  // rolled back (ROLLED_BACK below); a read the database refuses with 42501 (not authorized) or 55000 (HELD) is not listed; any other error
  // fails the probe and the route answers unavailable. Without a place (every other call) only deployment is checked:
  // a listed read then answers for itself.
  const ROLLED_BACK=Symbol('rolled back');
  // The database refused this caller: its authority refusal (42501) or a HELD answer (55000), the only two refusals the UI readers document.
  // Anything else (invalid probe input, a data error, an aborted transaction, a lock timeout, a socket fault) is a fault: the probe fails and
  // the catalog answers unavailable, so a broken probe never quietly hides a working screen (review of the rework F3).
  const refusal=(e:unknown)=>{const c=(e as {code?:unknown})?.code;return c==='42501'||c==='55000';};
  // my_authority needs 1..64 action keys (067 ui_read_invalid otherwise): one fixed key the overview asks about (review of the rework F1).
  const PROBE_INPUT:Readonly<Record<string,Record<string,unknown>>>={my_authority:{actions:['GrantAuthority']},
    // Separate probe cache keys: the two 105 pairs need different grants.
    rule_evidence:{pair:'RULE_DEFINITION'},opening_evidence:{pair:'OPENING_IMPORT'}};
  const released=async(authorization:string,place?:{readonly tenantId:string;readonly scopeId:string}):Promise<ReadonlySet<string>>=>{
    const s=typeof authorization==='string'&&authorization.length?await verify(authorization):null;
    if(!s)throw new TypeError('restricted_unauthenticated');
    return sql.begin(async q=>{
      // Bound as every call is (a refusal other than not_configured is unauthenticated). Where this database cannot bind the subject (no subject
      // key pinned), a function that itself requires a bound subject (048 api._require_bound_subject, read from the deployed body) would only
      // answer HELD, so its op is not shown.
      const bound=await bindSubjectIfRequired(q,authorization,s);
      // The deployed api functions change only with a release: read once per 30 s per server instance (review round 1 F7). The whole
      // definition is searched (plpgsql and SQL-standard bodies alike, any spacing); a call through another helper is not seen (disclosed).
      if(!facts||Date.now()-facts.at>30_000)facts={at:Date.now(),rows:await q<{f:string;bound:boolean}[]>`SELECT p.proname AS f,
          bool_or(CASE WHEN p.prokind='f' THEN pg_catalog.pg_get_functiondef(p.oid) ~ '_require_bound_subject[[:space:]]*[(]' ELSE false END) AS bound
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='api' AND pg_catalog.has_function_privilege(p.oid,'EXECUTE')
        AND (p.proname<>'ui_purchase_requests' OR p.oid=pg_catalog.to_regprocedure(${PURCHASE_SIGNATURE}))
        AND (p.proname<>'ui_ledger_report' OR p.oid=pg_catalog.to_regprocedure(${LEDGER_SIGNATURE})) GROUP BY p.proname`};
      const rows=facts.rows;
      const have=new Set(rows.filter(r=>bound||!r.bound).map(r=>'api.'+r.f));
      let demo=false;
      if(have.has('api.ui_require_demo_environment')){
        try{await q.savepoint(async sp=>{await sp`SELECT api.ui_require_demo_environment()`;});demo=true;}
        catch(e){if((e as {code?:unknown})?.code!=='55000')throw e;}
      }
      const out=new Set(Object.entries(OP_FUNCTIONS).filter(([op,fs])=>fs.every(f=>have.has(f))&&(demo||!(COMMANDS[op]||GATED_READS.has(op)))).map(([op])=>op));
      // One run per distinct read function and input: items, units and barcodes all read ui_item_master (review of the rework F4).
      const answered=new Map<string,boolean>();
      if(place)for(const op of [...out]){
        const f=READS[op];
        if(!f||GATED_READS.has(op))continue;
        const key=OP_FUNCTIONS[op].join(',')+'|'+JSON.stringify(PROBE_INPUT[op]??{});
        if(!answered.has(key)){
          try{await q.savepoint(async sp=>{await f({q:sp,s,t:place.tenantId,sc:place.scopeId,i:PROBE_INPUT[op]??{},k:''});throw ROLLED_BACK;});}
          catch(e){if(e!==ROLLED_BACK&&!refusal(e))throw e;answered.set(key,e===ROLLED_BACK);}
        }
        if(!answered.get(key))out.delete(op);
      }
      return out;
    }) as Promise<ReadonlySet<string>>;
  };
  // BUILT (Owner 2026-12-16): the ops whose every api.* function is deployed and executable by this role, for a verified subject. One catalog
  // query, read once per 30 s per server instance; no binding, no DEMO gate and no read is run for the caller, so the listing cannot be held up
  // or hidden by a read. Each call is still refused by the database exactly as before. Other functions are matched by name: if only one overload of a
  // name were executable the op would be listed and its call would still fail closed (42501 -> 403, 42883 -> 503), as with released().
  let deployed:{at:number;fns:ReadonlySet<string>}|null=null;
  // Same 30 s lifetime for direct deployment probes in a long-lived server.
  // Only static op names and deployment facts. Caller verification runs on every hit.
  const partial=new Map<string,{at:number;present:boolean}>();
  const built=async(authorization:string,only?:string):Promise<ReadonlySet<string>>=>{
    const s=typeof authorization==='string'&&authorization.length?await verify(authorization):null;
    if(!s)throw new TypeError('restricted_unauthenticated');
    if(only!==undefined&&!Object.hasOwn(OP_FUNCTIONS,only))return new Set<string>();
    if(!deployed||Date.now()-deployed.at>30_000){
      // Worker instances construct a new adapter per request. A single metadata SELECT
      // has its own implicit transaction. Keep the explicit boundary for transaction-only
      // clients. Never populate the full catalog cache with a partial lookup.
      if(only!==undefined){
        const hit=partial.get(only);
        if(hit&&Date.now()-hit.at<=30_000)return new Set(hit.present?[only]:[]);
      }
      const required=only===undefined?Object.values(OP_FUNCTIONS).flat():OP_FUNCTIONS[only];
      if(!required?.length)return new Set<string>();
      const names=[...new Set(required.map(f=>f.slice('api.'.length)))];
      const catalog=async(q:postgres.Sql|Q)=>q<{f:string}[]>`SELECT DISTINCT p.proname AS f
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='api' AND p.proname=ANY(${names}::name[])
        AND pg_catalog.has_function_privilege(p.oid,'EXECUTE')
        AND (p.proname<>'ui_purchase_requests' OR p.oid=pg_catalog.to_regprocedure(${PURCHASE_SIGNATURE}))
        AND (p.proname<>'ui_ledger_report' OR p.oid=pg_catalog.to_regprocedure(${LEDGER_SIGNATURE}))`;
      const client:postgres.Sql|Pick<postgres.Sql,'begin'>=sql;
      const rows=typeof client==='function'?await catalog(client):await client.begin(catalog);
      const fns=new Set(rows.map(r=>'api.'+r.f));
      if(only!==undefined){
        const present=required.every(f=>fns.has(f));
        partial.set(only,{at:Date.now(),present});
        return new Set(present?[only]:[]);
      }
      partial.clear();
      deployed={at:Date.now(),fns};
    }
    const fns=deployed.fns;
    if(only!==undefined){
      const required=OP_FUNCTIONS[only];
      return new Set(required.length&&required.every(f=>fns.has(f))?[only]:[]);
    }
    return new Set(Object.entries(OP_FUNCTIONS).filter(([,fs])=>fs.length>0&&fs.every(f=>fns.has(f))).map(([op])=>op));
  };
  return {
    ...(options.visibility==='RELEASED_ONLY'?{visibility:'RELEASED_ONLY' as const,released}:{}),
    ...(options.visibility==='BUILT'?{visibility:'BUILT' as const,built,builtFor:built}:{}),
    read:(op,authorization,tenantId,scopeId,input)=>{const f=READS[op];return f?run(authorization,tenantId,scopeId,input,'',GATED_READS.has(op),f):Promise.reject(new Error('unavailable'));},
    command:(op,authorization,tenantId,scopeId,input,key)=>{const f=COMMANDS[op];return f?run(authorization,tenantId,scopeId,input,key,true,f):Promise.reject(new Error('unavailable'));},
  };
}
