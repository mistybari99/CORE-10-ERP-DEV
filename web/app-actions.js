// Synthetic preview actions. The catalog, selected workspace, available rows and writer are server controlled.
// Bind record context independently of editable fields. No UUID entry and no default selection.
const site = (state, version) => ['hierarchy', r => r.kind === 'SITE' && (state ? r.state === state : r.state !== 'CLOSED'),
  r => ({ site_id:r.id, ...(version ? { expected_version:Number(r.version) } : {}) })];
const review = ['reviews', r => r.kind === 'REQUEST', r => ({
  request_id:r.id, expected_request_version:Number(r.request_version), review_stage_key:r.stage_key,
  request_payload_hash:r.request_payload_hash, route_version_id:r.route_version_id, stage_assignment_id:r.stage_assignment_id
})];
const request = r => ({ request_id:r.id, expected_version:Number(r.version) });
const role = r => ({ principal_id:r.principal_id, reviewer_role:r.reviewer_role, expected_version:Number(r.version) });
const place = r => r.kind === 'PLACE';
const approved = (action, fill, books = false) => [books ? 'b04_books' : 'treasury',
  r => r.kind === 'APPROVAL' && r.action_key === action && r.state === 'APPROVED' && r.used === false &&
    !!r.review_id && (!books || r.mine === true), fill];
// What was approved is not asked again when the server says it (H-21.38 (1)): all of it or none, so that nothing is half filled in.
const said = (r,...names) => names.every(n => r[n]) ? Object.fromEntries(names.map(n => [n,r[n]])) : {};
const bindings = {
  request_budget_approval:null, request_reserve_approval:null, request_credit_approval:null, b04_request_period_approval:null,
  publish_budget:approved('PublishBudget',r => ({ ...said(r,'entity_id','period_id','purpose_key'), review_id:r.review_id, approved_amount:r.amount })),
  reserve_headroom:approved('ReserveHeadroom',r => ({ ...(r.expires_at ? said({...r,commitment_until:r.expires_at},'budget_envelope_id','commitment_until') : said(r,'budget_envelope_id')), amount:r.amount })),
  // Without an end date the policy has none: that too was approved, so it is not asked either.
  publish_credit_policy:approved('PublishCreditPolicy',r => ({ ...said(r,'party_id'), ...(r.valid_from ? {valid_from:r.valid_from, valid_to:r.valid_to ?? undefined} : {}),
    review_id:r.review_id, credit_limit:r.amount, currency:r.currency })),
  release_commitment:['treasury',r => r.kind === 'COMMITMENT' && r.state === 'RESERVED' && /^\d+(\.\d+)?$/.test(r.remaining) && /[1-9]/.test(r.remaining),
    r => ({ commitment_id:r.id })],
  b04_request_chart_approval:['b04_books',r => r.kind === 'ENTITY' && r.state === 'ACTIVE',
    r => ({ entity_id:r.id, revision:Number(r.revision) })],
  b04_define_fiscal_period:approved('DefineFiscalPeriod',r => ({
    entity_id:r.entity_id, starts_on:r.starts_on, ends_on:r.ends_on, review_id:r.review_id
  }),true),
  b04_publish_chart_of_accounts:approved('PublishChartOfAccounts',r => ({
    entity_id:r.entity_id, revision:Number(r.revision), account_definition_ref:r.definition_id,
    effective_from:r.effective_from, review_id:r.review_id
  }),true),
  // The pages below (deskOps) read their own lists, so nothing is bound to a row here.
  commit_order:null, use_customer_advance:null, cancel_order:null, accept_return:null, b04_record_verified_refund:null, b04_record_cash_tender:null, b04_manage_cash_shift:null, prepare_price_list:null, approve_price:null, set_sales_settings:null,
  set_account_role:null, b04_authorize_purchase:null, b04_record_receipt_evidence:null, b04_reverse_stock_movement:null, approve_opening:null,
  register_party:null, register_item:null, publish_unit:null, publish_conversion:null, register_barcode:null,
  capture_occurrence:['forms', r => r.kind === 'FORM' && r.can_capture === true && r.in_force === true && Array.isArray(r.fields),
    r => ({ form_version_id:r.id, form_hash:r.form_hash })],
  resolve_duplicate:['duplicates', r => r.state === 'OPEN' && r.can_resolve === true,
    r => ({ dedup_case_id:r.id, decision:'SAME_OCCURRENCE' })],
  grant_authority:null, grant_authority_below_root:null, define_attribute:null, compose_profile:null,
  provision_business:null, provision_legal_entity:null, register_role_key:null,
  revoke_authority:['staff', r => r.kind === 'GRANT' && ['CURRENT','FUTURE'].includes(r.state), r => ({ grant_id:r.id })],
  revoke_support:['support', r => r.kind === 'GRANT' && r.state === 'ACTIVE', r => ({ support_grant_id:r.id })],
  preview_activation:['profile', r => r.kind === 'PLAN' && ['COMPATIBLE','PREVIEWED'].includes(r.state), r => ({ activation_plan_id:r.id })],
  review_approve:review, review_reject:review, review_return:review, review_acknowledge:review,
  withdraw_request:['my_requests', r => r.kind === 'MINE' && r.can_withdraw === true, request],
  expire_request:['my_requests', r => r.window_passed === true && (r.kind === 'LAPSED' || r.can_withdraw === true), request],
  create_site:['hierarchy', r => r.kind === 'BUSINESS' && r.state === 'ACTIVE', r => ({ business_id:r.id })],
  transition_business_lifecycle:['hierarchy', r => r.kind === 'BUSINESS' && ['ACTIVE','PAUSED'].includes(r.state),
    r => ({ business_id:r.id, expected_version:Number(r.version) })],
  configure_location:site('ACTIVE'), pause_site:site('ACTIVE'), resume_site:site('PAUSED', true), close_site:site(null, true),
  assign_role:['roles', r => r.kind === 'ROLE' || (r.kind === 'ASSIGNMENT' && r.holds_role === false),
    r => r.kind === 'ROLE' ? { reviewer_role:r.reviewer_role, expected_version:0 } : role(r)],
  revoke_role:['roles', r => r.kind === 'ASSIGNMENT' && r.holds_role === true, role],
  enroll_device:['devices', r => r.kind === 'SELF', r => ({ principal_id:r.principal_id })],
  revoke_device:['devices', r => r.kind === 'DEVICE' && r.state === 'ACTIVE', r => ({ device_id:r.id })],
  switch_context:['work_context', place, r => Object.fromEntries(['entity_id','business_id','site_id','location_id'].filter(k => r[k]).map(k => [k,r[k]]))],
  check_scope:['work_context', place, r => ({ place_id:r.scope_id })],
  delegate_authority:['work_context', r => r.kind === 'MYGRANT', r => ({ parent_grant_id:r.id, action_key:r.action_key, place_id:r.scope_id })],
};
const choices = {
  effect:['ALLOW','DENY'], transition:['PAUSE','RESUME','ARCHIVE'], locale:['BN','ENG_BNG','EN'],
  entity_kind:['mdm.party','mdm.item_variant'], value_type:['TEXT','DECIMAL','INTEGER','BOOLEAN','DATE','ENUM'], role_kind:['REVIEWER']
};
// Center H-21.38 (1): a technical key is offered by its name. Each line is [the key the server keeps, the word on the screen].
// The last choice of such a list stays 'another value', so nothing the server accepts is lost.
const named={
  site_kind:['SHOP','SHOWROOM','FACTORY','WAREHOUSE','BRANCH'].map(k=>[k,'ap.pick.'+k.toLowerCase()]),
  location_kind:['STORE','SHELF','ROOM','COUNTER','FREEZER','SAFE'].map(k=>[k,'ap.key.'+k]),
  base_currency:[['BDT','ap.key.BDT']], currency:[['BDT','ap.key.BDT']],
  jurisdiction_key:[['BD','ap.key.BD']], timezone:[['Asia/Dhaka','ap.key.Dhaka']],
  sensitivity:['internal','personal','public'].map(k=>[k,'ap.key.'+k]),
  reviewer_role:['stock_checker','cash_checker'].map(k=>[k,'ap.role.'+k]),
  purpose_key:['purchases','running_costs','salaries','repairs'].map(k=>[k,'ap.key.'+k]),
};
// The word for a key the server keeps, where it has one.
export const keyWord=(name,key)=>named[name]?.find(([k])=>k===key)?.[1];
const namedFor=(name,op)=>Object.hasOwn(named,name) && !(name==='reviewer_role' && op!=='register_role_key') ? named[name] : null;
// The short code printed on papers. The app writes the first free one; whoever wants another may change it.
const codeFields={site_code:['site_kind','SITE'],location_code:['location_kind','LOCATION']};
export function freeCode(kind,rows) {
  const used=new Set((rows ?? []).flatMap(row=>[row?.code,row?.label]).filter(x=>typeof x==='string').map(x=>x.toUpperCase()));
  const base=/^[A-Za-z0-9_.:/-]{1,40}$/.test(kind ?? '') ? kind.toUpperCase() : 'PLACE';
  for (let n=1;;n+=1) if (!used.has(base+'-'+n)) return base+'-'+n;
}
// A name typed with spaces becomes the key the server keeps.
export const keyText=text=>text.trim().replace(/\s+/g,'_');
function sourceFor(name, op) {
  const work = ['delegate_authority','check_scope'].includes(op);
  switch (name) {
    case 'base_uom_id': return ['items','UNIT'];
    case 'from_uom_id': case 'to_uom_id': return ['units','UNIT'];
    case 'item_id': return [op === 'register_barcode' ? 'barcodes' : 'units','ITEM'];
    case 'subject_id': return [work ? 'work_context' : 'staff','MEMBER','principal_id'];
    case 'principal_id': return ['roles','MEMBER','principal_id'];
    case 'action_key': return [work ? 'work_context' : 'staff','ACTION','action_key'];
    case 'place_id': return ['grant_places','PLACE','scope_id'];
    case 'business_id': return ['profile','BUSINESS'];
    case 'profile_version_id': return [op === 'compose_profile' ? 'profile' : 'hierarchy','PROFILE'];
    case 'pack_version_ids': return ['profile','PACK'];
    case 'method_version_ids': return ['profile','METHOD'];
    case 'entity_id': return [op === 'b04_request_period_approval' ? 'b04_books'
      : ['request_budget_approval','publish_budget'].includes(op) ? 'treasury' : 'hierarchy','ENTITY'];
    case 'period_id': return ['treasury','PERIOD'];
    case 'budget_envelope_id': case 'purpose_ref': return ['treasury','BUDGET'];
    case 'party_id': return ['parties',null];
    case 'account_definition_ref': return ['b04_books','CHART'];
    case 'parent_location_id': return ['hierarchy','LOCATION'];
    case 'evidence_id': case 'review_evidence_id': case 'disposition_plan_id': case 'reconciliation_ids': return ['hierarchy','EVIDENCE'];
    default: return null;
  }
}
// What has to be there before a form can be filled in, and the work that makes it. Without it the page says so and shows no form (H-21.38 (1)).
const ASK='ap.none.approval';
const nothing={
  publish_budget:[ASK,'request_budget_approval'], publish_credit_policy:[ASK,'request_credit_approval'], reserve_headroom:[ASK,'request_reserve_approval'],
  b04_define_fiscal_period:[ASK,'b04_request_period_approval'], b04_publish_chart_of_accounts:[ASK,'b04_request_chart_approval'],
  request_reserve_approval:['ap.none.budget','request_budget_approval'], b04_request_chart_approval:['ap.none.chart'],
  assign_role:['ap.none.role','register_role_key'], preview_activation:['ap.none.profile','compose_profile'],
  switch_context:['ap.none.place'], check_scope:['ap.none.place'], delegate_authority:['ap.none.grant'],
};
export function synthetic(row, ws) {
  return row?.tenant_id === ws.tenant_id && row.scope_id === ws.scope_id && row.synthetic === true &&
    row.environment_kind === 'DEMO' && row.synthetic_scope === true && row.production_allowed === false &&
    row.outbound_allowed === false && row.operational_activation === false;
}
export function actionPlan(op, spec, catalog, marker, ws) {
  const entry = catalog?.ops?.[op];
  if (!Object.hasOwn(bindings, op) || !spec || entry?.kind !== 'command' || entry.outcome !== 'SUPPORTED' ||
      entry.action !== spec.action || !synthetic(marker, ws)) return null;
  const context = bindings[op];
  const fields = spec.fields.filter(([, ,group]) => group !== 0);
  const reads = new Set(context ? [context[0]] : []);
  for (const [name,type] of fields) {
    if (!['select','multi','uuid'].includes(type)) continue;
    const source = sourceFor(name,op);
    if (source) reads.add(source[0]);
  }
  return { context, fields, reads:[...reads] };
}
// What of a list may be chosen at all, whatever else stands in the form.
const pickable=(kind,row) => !(kind==='PERIOD' && row.state!=='OPEN') && !(kind==='CHART' && row.state!=='CURRENT') &&
  !(kind==='BUDGET' && (row.is_current!==true || row.state!=='ACTIVE'));
export function eligibleRows(plan, data, route) {
  if (!plan.context) return [];
  const [read, accept] = plan.context;
  return (data[read] ?? []).filter(row => {
    if (!accept(row)) return false;
    if ((route.op==='preview_activation' || read==='b04_books' || read==='treasury' || read==='reviews' || read==='roles' || read==='devices' || read==='work_context' || read==='my_requests' || read==='forms' || read==='duplicates') && route.record && row.id!==route.record) return false;
    if (read === 'hierarchy' && row.kind === 'SITE')
      return (!route.business || row.parent_id === route.business) && (!route.site || row.id === route.site);
    if (read === 'hierarchy' && row.kind === 'BUSINESS') return !route.business || row.id === route.business;
    if (read === 'profile' && route.business) return row.business_id === route.business;
    return true;
  });
}
const receiptId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A Home suggestion is not permission. Only the single next right can be
// confirmed. The server also checks the caller and the target when writing.
const methodRights=['RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition'];
export const isMethodRight=key=>methodRights.includes(key);
export function valuationTarget(ws,business,home) {
  const steps=Array.isArray(home?.steps) && home.steps.filter(x=>x?.key==='price_rule');
  const step=steps?.[0], give=step?.give, rights=give?.rights;
  if (ws?.scope_kind!=='TENANT' || ![ws.tenant_id,ws.scope_id,business,give?.to_id].every(id=>typeof id==='string' && receiptId.test(id)) ||
      home.business_id!==business || steps.length!==1 || step.state!=='YOURS' || step.task!=='GIVE_RIGHT' ||
      step.op!=='grant_authority' || step.then!=='record_release_evidence' || give.to!=='CLERK' ||
      !Array.isArray(rights) || !rights.length || rights.length>3 ||
      !rights.every(x=>x?.place_kind==='TENANT' && x.place_id===ws.scope_id && methodRights.includes(x.action_key))) return null;
  const missing=rights.map(x=>x.action_key);
  if (new Set(missing).size!==missing.length) return null;
  return {tenant:ws.tenant_id,scope:ws.scope_id,business,person:give.to_id,missing};
}

// Compare exact instants, including PostgreSQL microseconds. Keep the approved text unchanged.
export function publicationInstant(value) {
  const stamp=typeof value==='string' && /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.(\d{1,6}))?)?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(value);
  const ms=stamp && Date.parse(value);
  if (!Number.isFinite(ms) || new Date(stamp[1]).toISOString().slice(0,10)!==stamp[1]) return null;
  return BigInt(ms)*1000n+BigInt((stamp[3]??'').padEnd(6,'0').slice(3));
}

function sameInstant(actual,expected) {
  const instant=publicationInstant(expected);
  return instant!==null && publicationInstant(actual)===instant;
}

// ui_staff_authority can truncate each kind at 500. A principal alone
// cannot bind a grant to the current membership. Reject ambiguous reads.
export function valuationFacts(target,staff,authority,at) {
  const now=Date.parse(at);
  const current=x=>!x.ended_at && Date.parse(x.valid_from)<=now && (x.valid_to===null || Date.parse(x.valid_to)>now);
  const fact=authority?.[0];
  if (!Number.isFinite(now) || !Array.isArray(authority) || authority.length!==1 ||
      fact?.action_key!=='GrantAuthority' || fact.fact!=='ROOT_ALLOW_FACT' || fact.allowed!==true ||
      !(fact.valid_to===null || Date.parse(fact.valid_to)>now) ||
      !Array.isArray(staff) || staff.some(x=>!x || !['MEMBER','GRANT','ACTION'].includes(x.kind)) ||
      ['MEMBER','GRANT'].some(kind=>staff.filter(x=>x.kind===kind).length>=500)) return null;
  const members=staff.filter(x=>x.kind==='MEMBER' && x.principal_id===target.person && x.state==='ACTIVE');
  const member=members[0];
  if (members.length!==1 || member.part!=='CLERK' || member.scope_id!==target.scope ||
      !receiptId.test(member.id) || member.membership_id!==member.id || !current(member)) return null;
  const held=new Map(), terms=new Map();
  for (const key of ['OpenEvidenceIntent',...methodRights]) {
    const actions=staff.filter(x=>x.kind==='ACTION' && x.action_key===key);
    if (actions.length!==1 || actions[0].state!=='SUPPORTED') return null;
    for (const row of staff) {
      if (row.kind!=='GRANT' || row.action_key!==key ||
          (row.principal_id!==target.person && row.membership_id!==member.id) ||
          ['REVOKED','EXPIRED'].includes(row.state)) continue;
      if (row.state!=='CURRENT' || row.principal_id!==target.person || row.membership_id!==member.id ||
          row.scope_id!==target.scope || row.effect!=='ALLOW' || !current(row) || row.parent_grant_id!==null ||
          !receiptId.test(row.id) || held.has(key) || terms.has(row.id)) return null;
      held.set(key,row.id);
      terms.set(row.id,{valid_from:row.valid_from,valid_to:row.valid_to,delegable:row.delegable});
    }
  }
  if (!held.has('OpenEvidenceIntent')) return null;
  return {member:member.id,held,terms,missing:methodRights.filter(key=>!held.has(key))};
}

export async function checkedValuation(target,member,body,{reload,active,send,attempts}) {
  const {subject_id,action_key,effect,delegable,valid_to}=body.input;
  if (!active() || body.tenant_id!==target.tenant || body.scope_id!==target.scope || subject_id!==target.person ||
      action_key!==target.missing[0] || effect!=='ALLOW' || delegable!==false || 'valid_from' in body.input) return null;
  const before=await reload();
  const matches=snapshot=>snapshot?.facts?.member===member && snapshot.home?.business_id===target.business &&
    snapshot.ws?.tenant_id===target.tenant && snapshot.ws.scope_id===target.scope && snapshot.ws.scope_kind==='TENANT';
  if (!matches(before) || JSON.stringify(valuationTarget(before.ws,target.business,before.home))!==JSON.stringify(target) ||
      JSON.stringify(before.facts.missing)!==JSON.stringify(target.missing) || !active() ||
      !(Date.parse(valid_to)>Date.parse(before.home.as_of))) return null;
  // Only a verified send acquires an idempotency key and a start time. Keep
  // both for an uncertain delivery, retire them on an explicit interval
  // rejection, and never use the normal automatic clock retry here.
  let submittedStart;
  const reply=await sendAttempt({},(_,request)=>{
    if (!active()) return null;
    // An explicitly reconfirmed uncertain request retains its original start.
    submittedStart=request.input.valid_from;
    return send(request);
  },'grant_authority',before.ws,body.input,attempts,()=>new Date(before.home.as_of).toISOString(),true);
  if (!active()) return null;
  const after=await reload();
  const receipt=reply?.body?.receipt;
  if (!active() || !matches(after) || actionResult('grant_authority',reply)!=='ws.value.COMMITTED' ||
      receipt.state!=='COMMITTED' || !receiptId.test(receipt.command_id) || !receiptId.test(receipt.grant_id) ||
      after.facts.held.get(action_key)!==receipt.grant_id ||
      [...before.facts.held].some(([key,id])=>after.facts.held.get(key)!==id)) return null;
  const grant=after.facts.terms.get(receipt.grant_id);
  if (!grant || grant.delegable!==delegable || !sameInstant(grant.valid_from,submittedStart) ||
      !sameInstant(grant.valid_to,valid_to)) return null;
  const next=after.home.steps?.filter(x=>x.key==='price_rule');
  if (next?.length!==1) return null;
  if (after.facts.missing.length) {
    const fresh=valuationTarget(after.ws,target.business,after.home);
    if (!fresh || fresh.person!==target.person || JSON.stringify(fresh.missing)!==JSON.stringify(after.facts.missing)) return null;
  } else {
    const step=next[0];
    if (step.give || step.state!=='WAITING' || step.task!=='PROOF' || step.op!=='record_release_evidence' ||
        !Array.isArray(step.waits_on) || !step.waits_on.includes('CLERK')) return null;
  }
  return {...reply,verifiedUntil:grant.valid_to};
}

export function actionResult(op, reply) {
  if (reply?.status !== 200 || !['COMMITTED','REPLAYED'].includes(reply.body?.status) ||
      !reply.body.receipt || typeof reply.body.receipt !== 'object') return null;
  if (reply.body.receipt.state === 'HELD') return 'ap.waiting';
  const receipt=reply.body.receipt;
  if (op==='record_purchase_request_synthetic' &&
      (receipt.state!=='REQUESTED' || ![receipt.purchase_request_id,receipt.command_receipt_id]
        .every(id=>typeof id==='string' && receiptId.test(id)))) return null;
  if (op==='register_item' || op==='register_barcode') {
    const id=op==='register_item' ? receipt.item_id : receipt.barcode_id;
    if (typeof id!=='string' || !receiptId.test(id) ||
        typeof receipt.command_receipt_id!=='string' || !receiptId.test(receipt.command_receipt_id) ||
        (op==='register_barcode' && receipt.state!=='ACTIVE')) return null;
  }
  if (op === 'capture_occurrence' && reply.body.receipt.state === 'CONFLICT') return 'ap.conflict';
  if (['publish_budget','grant_authority','grant_authority_below_root','define_attribute','compose_profile','preview_activation'].includes(op)) return 'ws.value.COMMITTED';
  if (op !== 'check_scope') return 'ap.saved';
  const allowed = reply.body.receipt.allowed;
  return allowed === true ? 'ap.permitted' : allowed === false ? 'ap.denied' : 'ap.unknownDecision';
}
// The server starts these at the moment they reach it and at no other (038 api._live_instant). A form that asked for a time would only be refused.
export const LIVE_NOW=Object.freeze({create_site:'effective_from',configure_location:'effective_from',pause_site:'effective_from',resume_site:'effective_at',close_site:'effective_at',
  provision_legal_entity:'effective_from',provision_business:'effective_from',transition_business_lifecycle:'effective_at',revoke_device:'effective_at',enroll_device:'valid_from'});
// One session-wide attempt per payload, even across different screen links to the same command.
// A transport failure retains the key. A successful response retires it.
// The server looks for the key before it looks at the time (055), so "too late" says that nothing was written: then a new moment goes with a new key, once.
const TOO_LATE=['effective_time_not_live','grant_interval_not_live'];
function grantCommitted(reply) {
  const r=reply?.body?.receipt;
  return r?.state==='COMMITTED' && [r.grant_id,r.command_id].every(id=>typeof id==='string' && receiptId.test(id));
}
export async function sendAttempt(state, post, op, ws, input, attempts = state.attempts ??= new Map(), startNow, again) {
  if (state.busy || state.done) return null;
  const body = { tenant_id:ws.tenant_id, scope_id:ws.scope_id, input };
  const signature = JSON.stringify([op,body], (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
  const attempt = attempts.get(signature) ?? { key:'ui-' + crypto.randomUUID() };
  if (startNow) {
    attempt.start ??= startNow();
    const startField = LIVE_NOW[op] ?? (['define_attribute','publish_conversion'].includes(op) ? 'effective_from' : 'valid_from');
    body.input = {...input,[startField]:attempt.start};
  }
  attempts.set(signature,attempt);
  state.busy = true;
  try {
    attempt.pending ??= Promise.resolve().then(() => post(op,{ ...body, idempotency_key:attempt.key })).catch(() => null);
    const reply = await attempt.pending;
    if (startNow && TOO_LATE.includes(reply?.body?.reason)) {
      if (attempts.get(signature)===attempt) attempts.delete(signature);
      if (!again) { state.busy=false; return await sendAttempt(state,post,op,ws,input,attempts,startNow,true); }
    }
    state.result = actionResult(op,reply);
    if (op==='resolve_duplicate' && state.result &&
        (reply.body.receipt.dedup_case_id!==input.dedup_case_id || reply.body.receipt.state!=='RESOLVED'))
      state.result=null;
    // A stale decision lost the race. This closes only this attempt, never a receipt.
    const denial=reply?.body;
    if (op==='resolve_duplicate' && reply?.status===422 && denial?.code==='refused_invalid' &&
        denial.reason==='dedup_case_not_open' && receiptId.test(input.dedup_case_id) &&
        (denial.dedup_case_id===undefined || denial.dedup_case_id===input.dedup_case_id) &&
        (denial.tenant_id===undefined || denial.tenant_id===ws.tenant_id) &&
        (denial.scope_id===undefined || denial.scope_id===ws.scope_id)) {
      state.closedCase=input.dedup_case_id;
      state.done=true;
      attempts.delete(signature);
    }
    if ((state.jobGrant || state.home) && state.result==='ws.value.COMMITTED' && !grantCommitted(reply))
      state.result=null;
    if (state.result) {
      state.done = true;
      attempts.delete(signature);
    }
    return reply;
  } finally {
    state.busy = false;
    attempt.pending = null;
  }
}

// One button adds the device in hand (Center H-21.38). The browser makes the key pair itself. The private half is
// made so that it can never be read out, not even by this page, and is kept in this browser only.
const vault=(mode,run)=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('core10-device',1);
  open.onupgradeneeded=()=>open.result.createObjectStore('keys');
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db=open.result, tx=db.transaction('keys',mode), ask=run(tx.objectStore('keys'));
    tx.oncomplete=()=>{ db.close(); resolve(ask.result); };
    tx.onabort=tx.onerror=()=>{ db.close(); reject(tx.error); };
  };
});
export const deviceKeysWork=()=>!!globalThis.crypto?.subtle && !!globalThis.indexedDB;
export const savedDevice=id=>vault('readonly',keys=>keys.get(id));
export const DEVICE_KINDS=Object.freeze(['android-phone','android-tablet','iphone','ipad','windows-computer','mac-computer','linux-computer','device']);
export function deviceKind(agent=globalThis.navigator?.userAgent ?? '',touch=globalThis.navigator?.maxTouchPoints ?? 0) {
  if (/iPhone|iPod/.test(agent)) return 'iphone';
  // An iPad calls itself a Mac; only the iPad has a touch screen.
  if (/iPad/.test(agent) || /Macintosh/.test(agent) && touch>1) return 'ipad';
  if (/Android/.test(agent)) return /Mobile/.test(agent) ? 'android-phone' : 'android-tablet';
  return /Windows/.test(agent) ? 'windows-computer' : /Macintosh/.test(agent) ? 'mac-computer' : /Linux|CrOS/.test(agent) ? 'linux-computer' : 'device';
}
// The kind behind a name this app made. A name a person once typed has no kind.
export const deviceNameKind=key=>/-[0-9a-f]{8}$/.test(key ?? '') && DEVICE_KINDS.includes(key.slice(0,-9)) ? key.slice(0,-9) : null;
export async function makeDevice(id) {
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const print=await crypto.subtle.digest('SHA-256',await crypto.subtle.exportKey('spki',keys.publicKey));
  const fingerprint=[...new Uint8Array(print)].map(x=>x.toString(16).padStart(2,'0')).join('');
  const made={privateKey:keys.privateKey,publicKey:keys.publicKey,fingerprint,device_key:deviceKind()+'-'+fingerprint.slice(0,8)};
  // Kept before the server hears of it: a device the server knows without its key here would be of no use.
  await vault('readwrite',store=>store.put(made,id));
  return made;
}

// Paper entries use the server's published schema and exact version hash. Never collect sensitive or reference facts.
export function paperFields(row) {
  if (row?.kind !== 'FORM' || row.can_capture !== true || row.in_force !== true || !Array.isArray(row.fields)) return [];
  return row.fields.filter(f => f?.sensitive === false && typeof f.key === 'string' &&
    ['TEXT','KEY','ENUM','BOOLEAN','DATE','DATETIME','DECIMAL','INTEGER'].includes(f.kind));
}
// Match workspace-console-route's command and paper fact rules. Keep decimals as exact strings.
export function numericInput(type, raw, paper = false) {
  const digits = raw.replace(/[০-৯]/g, d => String(d.charCodeAt(0) - 0x09e6));
  if (type === 'int') {
    const value = Number(digits);
    return /^-?\d+$/.test(digits) && Number.isSafeInteger(value) && (paper || value >= 0) ? value : null;
  }
  if (type !== 'decimal') return null;
  const valid = paper ? digits.length <= 40 && /^-?(0|[1-9]\d*)(\.\d{1,12})?$/.test(digits)
    : /^(0|[1-9]\d{0,23})(\.\d{1,12})?$/.test(digits);
  return valid ? digits : null;
}

export function actionSheet(ctx) {
  const { plan, spec, data, route, ws, catalog, el, t, label, info, num, rowTitle, active, post, state, finished } = ctx;
  const op = route.op;
  const grant = op === 'grant_authority' || op === 'grant_authority_below_root';
  const timed = grant || op === 'define_attribute';
  const siteTime = op==='create_site' || op==='resume_site';
  const deviceAction = plan.context?.[0]==='devices', atOnce = Object.hasOwn(LIVE_NOW,op);
  const party = op==='register_party';
  const item = op==='register_item', barcode = op==='register_barcode';
  const paper = op==='capture_occurrence';
  const useClock = ['b04_request_period_approval','b04_request_chart_approval'].includes(op) || paper || op==='publish_conversion' || party || timed || atOnce || deviceAction || op==='delegate_authority';
  const now = useClock && ctx.serverNow ? el('input',{type:'checkbox',id:'ap-start-now',checked:atOnce,hidden:atOnce}) : null;
  const roleAction = plan.context?.[0]==='roles';
  const targets = eligibleRows(plan, data, route);
  const pinnedReview = ['reviews','my_requests'].includes(plan.context?.[0]) && route.record && targets.length===1;
  // A list that came back full may lack the very record, so nothing is said about it.
  const none = (read,kind) => !(data[read] ?? []).some(row => (!kind || row.kind===kind) && pickable(kind,row)) && !ctx.limited(read,data[read] ?? [],{},kind);
  const paperless = plan.fields.some(([name,,group]) => group!==3 && sourceFor(name,op)?.[1]==='EVIDENCE') && none('hierarchy','EVIDENCE');
  const lacking = !!plan.context && !targets.length && !ctx.limited(plan.context[0],data[plan.context[0]] ?? []) ||
    plan.fields.some(([name,type,group]) => group!==3 && ['select','uuid'].includes(type) && ['BUDGET','CHART'].includes(sourceFor(name,op)?.[1]) && none(...sourceFor(name,op)));
  if (lacking || paperless) {
    const [word,first] = lacking ? nothing[op] ?? ['ap.none.any'] : ['ap.noRecord'];
    return el('section',{className:'ap-card ap-nothing'},el('p',{role:'status',text:t(route.record && lacking ? 'ap.none.gone' : word)}),info(op),
      first && !route.record ? ctx.first(first) : null);
  }
  const form = el('form', { className:'ap-form', autocomplete:'off' });
  const output = el('div', { className:'ap-note', role:'status', hidden:true });
  const submit = el('button', { type:'submit', className:'ap-button', text:t('ap.check') });
  const warning = el('p', { className:'ap-note ap-offline', role:'alert', text:t('ws.offline') });
  let incomplete = false;
  function connectivity() {
    warning.hidden = globalThis.navigator?.onLine !== false;
    submit.disabled = !warning.hidden || incomplete || !!state.busy || !!state.done;
  }
  form.addEventListener('connectivity',connectivity);
  const groups = ctx.groups.map(k => el('fieldset', {}, el('legend', { text:t('ux.formGroup.' + k) })));
  const context = groups[0];
  form.append(ctx.badge,info(op),warning);
  context.append(el('p', { text:ctx.place }), el('p', { text:t('ap.demo') }));
  const picker = (entries, multiple, optional, title) => el('select', { multiple, required:!optional && !multiple, 'aria-label':title },
    multiple ? null : el('option', { value:'', text:t(entries.length ? 'ap.choose' : 'ap.noPicker') }),
    entries.map(([v,name]) => el('option', { value:v, text:name })));
  const target = picker(targets.map((row,i) => [String(i),rowTitle(row,i)]),false,false,t('ap.selectRecord'));
  const selectedInfo = (control, rows, key) => {
    const details = el('div');
    control.addEventListener('change', () => {
      const row = key ? rows.find(row=>row[key]===control.value) : rows[control.selectedIndex-1];
      const refs = row && [row.id,row.principal_id,row.scope_id,row.label,row.kind==='PLACE' && label('ws.value.'+row.scope_kind,''),row.action_key,row.reviewer_role,row.device_key,row.stage_key,row.review_id,row.entity_id,row.definition_id,row.purpose_key].filter(Boolean);
      details.replaceChildren(...(refs?.length ? [info(refs.join(' · '))] : []));
    });
    return details;
  };
  const fields = [];
  const comparison = el('div');
  let bound = {};
  function renderFields() {
    const selected = targets[target.value];
    bound = selected ? plan.context[2](selected) : {};
    fields.length = 0;
    for (const [i,box] of groups.entries()) if (i) box.replaceChildren(el('legend', { text:t('ux.formGroup.' + ctx.groups[i]) }));
    const facts = op === 'capture_occurrence' ? paperFields(selected) : [];
    comparison.replaceChildren();
    incomplete = false;
    if (selected && op === 'capture_occurrence' && (!facts.length || selected.fields.some(f => f.required && !facts.includes(f)))) {
      incomplete = true;
      comparison.append(t('ap.needed'));
    }
    if (selected && op==='capture_occurrence' && Array.isArray(selected.fields)) {
      for (const field of selected.fields) {
        if (field.sensitive===false && field.kind!=='REFERENCE') continue;
        const title = label('ws.formLabel.'+field.label_key,t('ap.task'));
        comparison.append(el('label',{className:'ap-field ap-private'},title,
          el('input',{type:'text',disabled:true,'aria-label':title}),
          el('small',{text:t(field.sensitive===false ? 'ws.factReference' : 'ws.factSensitive')})));
      }
    }
    if (selected && op === 'resolve_duplicate') {
      for (const [i,key] of ['first','second'].entries()) {
        const stamp = selected[key+'_at'] && ctx.localTime(selected[key+'_at']);
        if (!stamp) incomplete = true;
        comparison.append(el('p', {}, num(i+1)+' · '+(stamp || t('ap.needed')),
          info([selected[key+'_origin'],selected[key+'_occurrence_id'],JSON.stringify(selected.identity)].filter(Boolean).join(' · '))));
      }
      comparison.append(t('ap.same'));
    }
    if (selected?.kind==='APPROVAL' && plan.context[0]==='treasury') {
      const told = ['entity_id','period_id','budget_envelope_id','party_id','purpose_key','commitment_until','valid_from','valid_to'].filter(name => bound[name]).map(name => {
        if (/^(commitment|valid)_/.test(name)) return [name,ctx.localTime(bound[name],'numeric')+' · '+t('ap.dhaka')];
        const [read,kind] = sourceFor(name,op) ?? [];
        const row = data[read]?.find(x => (!kind || x.kind===kind) && x.id===bound[name]), word = keyWord('purpose_key',bound[name]);
        return [name,row ? rowTitle(row,0,true) || t('ap.needed') : name==='purpose_key' ? (word ? t(word) : bound[name].replace(/[._]/g,' ')) : t('ap.needed')];
      });
      if (told.length) comparison.append(el('dl',{className:'ap-desk-facts'},told.flatMap(([name,text]) => [el('dt',{text:label('ws.field.'+name,t('ap.task'))}),el('dd',{text})])));
    }
    const types = { BOOLEAN:'bool', DATE:'date', DATETIME:'instant', DECIMAL:'decimal', INTEGER:'int', ENUM:'enum' };
    const dynamic = facts.map((fact,i) => ['fact'+i, types[fact.kind] ?? 'text', fact.required ? 1 : 3, fact]);
    for (const [name,type,group,fact] of [...plan.fields,...dynamic]) {
      if (Object.hasOwn(bound,name)) continue;
      // Nobody knows the running number of a field's last change. The list of fields does.
      if (op==='define_attribute' && name==='expected_version') continue;
      const optional = group === 3;
      const asking = name==='valid_until';
      const title = (asking ? t('ap.askUntil') : fact ? label('ws.formLabel.' + fact.label_key, label('ws.factKind.' + fact.kind,t('ap.task')) + ' · ' + num(facts.indexOf(fact)+1))
        : label('ws.field.' + name,t('ap.task'))) + (['start','instant'].includes(type) ? ' · '+t('ap.dhaka') : '');
      const attrs = { required:!optional, 'aria-label':title };
      let control, extra, choicesById;
      const source = sourceFor(name,op);
      if (['select','multi','uuid'].includes(type)) {
        const [read,kind,key='id'] = source ?? [];
        let entries = (data[read] ?? []).filter(row => (!kind || row.kind === kind) && row[key] &&
          !(read === 'parties' && row.state !== 'ACTIVE') &&
          !(roleAction && kind==='MEMBER' && (data.roles ?? []).some(previous =>
            previous.kind==='ASSIGNMENT' && previous.reviewer_role===selected?.reviewer_role && previous.principal_id===row.principal_id)) &&
          pickable(kind,row) &&
          !(read === 'staff' && (kind === 'ACTION' ? row.state !== 'SUPPORTED' : row.state !== 'ACTIVE')) &&
          !(kind === 'ITEM' && row.state !== 'ACTIVE') &&
          !(kind === 'ENTITY' && row.state !== 'ACTIVE') &&
          !(kind === 'BUSINESS' && route.business && row.id !== route.business) &&
          !(kind === 'LOCATION' && row.parent_id !== selected?.id) &&
          !(read === 'grant_places' && route.site && row.site_id !== route.site));
        // Nothing to choose and nothing that must be chosen: the question is left out.
        if (kind==='ITEM' || kind==='UNIT') {
          entries=ctx.masterChoices(entries);
          choicesById=new Set(entries.map(row=>row[key]));
        }
        if (optional && !entries.length && !(choicesById && state.draft?.values?.[name]!==undefined) &&
            !(source && ctx.limited(read,data[read] ?? [],{},kind))) continue;
        const options = entries.map((row,i) => [row[key],rowTitle(row,i)]);
        // A hundred rights in the order of their codes cannot be searched by eye. They stand by their names.
        if (kind==='ACTION') options.sort((a,b) => a[1].localeCompare(b[1],['bn','en']));
        control = picker(options,type === 'multi',optional,title);
        if (type !== 'multi') extra = selectedInfo(control,entries,choicesById && key);
        // No screen writes such a record yet, so without one the work cannot be done here. Said at once, not after the rest is filled in.
        if (kind==='EVIDENCE' && !optional && !entries.length) {
          incomplete=true;
          extra=el('p',{role:'alert',text:t('ap.noRecord')});
        }
        // An item link is a request for that exact record, never a fallback to the first item.
        if (barcode && name==='item_id' && route.record) {
          if (entries.filter(row=>row.id===route.record).length===1) {
            control.value=route.record;
            control.disabled=true;
            control.dispatchEvent(new Event('change'));
          } else {
            incomplete=true;
            extra=el('p',{role:'alert',text:t('ap.itemFlow.noMatch')});
          }
        }
      } else if (type === 'enum') {
        control = picker((fact.allowed_values ?? []).map((v,i) => [v,label('ws.value.'+v,t('ap.choice.ENUM') + ' ' + num(i+1))]),false,optional,title);
      } else if ((name==='rounding' && op==='publish_conversion') || (name==='scheme' && op==='register_barcode') ||
                 (name==='role_key' && party) || (name==='item_kind' && item) || (!fact && namedFor(name,op))) {
        const list = !fact && namedFor(name,op);
        const keys = list ? list.map(([value,word]) => [value,t(word)]) : party ? [['customer',t('ap.screen.B10')],['supplier',t('ap.screen.B11')]]
          : item ? [['GOODS',t('ap.itemFlow.goods')],['SERVICE',t('ap.itemFlow.service')]]
          : name==='rounding' ? [['HALF_EVEN',t('ap.roundEven')]] : [['EAN13','EAN-13']];
        const other = t(party ? 'ap.otherRole' : 'ap.customValue');
        control = picker([...keys,['*',other]],false,false,title);
        const custom = el('input',{id:party?'ap-role-other':list?'ap-other-'+name:'ap-custom-key',type:'text','aria-label':other,
          autocapitalize:party || list?'none':'characters'});
        extra = el('label',{},other,custom);
        const toggle = () => {
          extra.hidden = custom.disabled = control.value!=='*';
          custom.required = !custom.disabled;
        };
        control.addEventListener('change',toggle);
        toggle();
        fields.push({name:list?'customKey:'+name:'customKey',type:'customKey',control:custom});
        // One name and no other to choose from: it is chosen, and can still be changed.
        if (list?.length===1) control.value = list[0][0];
      } else if (type === 'choice') {
        control = picker((choices[name] ?? []).map(v => [v,label('ws.value.'+v,label('ap.choice.'+v,t('ap.task')))]),false,optional,title);
        // With one answer only there is no question.
        if (!optional && choices[name]?.length===1) control.value = choices[name][0];
      } else if (type === 'bool') control = picker([['yes',t('ws.yes')],['no',t('ws.no')]],false,optional,title);
      else if (type === 'list') control = el('textarea',attrs);
      else control = el('input', { ...attrs,
        inputmode:!fact && type === 'decimal' ? 'decimal' : !fact && type === 'int' ? 'numeric' : undefined,
        type:type === 'confirm' ? 'checkbox' :
        ['instant','start'].includes(type) ? 'datetime-local' : type === 'date' ? 'date' : 'text' });
      const box = el('div', { className:'ap-field' }, el('div', { className:'ap-field-title' },
        el('label', { text:title, for:'ap-input-' + name }), info(label('ux.infoText.'+name,title) + ' · ' + (fact?.key ?? name))), control, extra);
      control.id = 'ap-input-' + name;
      // A list that came back full may lack the very record that is looked for (RC-F1).
      if (['select','multi','uuid'].includes(type) && source && ctx.limited(source[0],data[source[0]] ?? [],{},source[1])) box.append(el('small',{className:'ap-list-bound',text:t('ap.pickerLimited')}));
      // A new company has no unit at all, and no item without one.
      if (name==='base_uom_id' && ctx.makeUnit) box.append(ctx.makeUnit);
      if (name==='attribute_key' && op==='define_attribute') box.append(el('small',{text:t('ap.key.english')}));
      if (Object.hasOwn(codeFields,name)) {
        const [from] = codeFields[name];
        const fill = () => {
          if (control.dataset.typed) return;
          const kind = fields.find(f=>f.name===from)?.control.value;
          control.value = freeCode(kind==='*' ? '' : kind,data.hierarchy);
        };
        control.addEventListener('input',() => { control.dataset.typed = control.value.trim() ? '1' : ''; });
        control.addEventListener('blur',fill);
        control.fillCode = fill;
        box.append(el('small',{text:t('ap.key.codeFilled')}));
      }
      if (op==='capture_occurrence' && name==='occurred_at') control.step='1';
      if (type==='multi' && siteTime) control.required = !optional;
      if (type === 'confirm') {
        const notice = el('p',{className:'ap-note ap-confirm-warning',role:'alert',text:title});
        notice.id = control.id+'-warning';
        control.addEventListener('invalid',() => {
          if (control.validity.valueMissing) {
            box.append(notice);
            control.setAttribute('aria-describedby',notice.id);
          }
        });
        control.addEventListener('change',() => {
          if (control.checked) {
            notice.remove();
            control.removeAttribute('aria-describedby');
          }
        });
      }
      if (now && type === 'start') {
        const sync = () => {
          control.disabled = now.checked;
          control.required = !now.checked;
          control.hidden = now.checked;
        };
        now.addEventListener('change',sync);
        box.insertBefore(el('label',{className:'ap-start'},now,t('ws.startNow')),control);
        if (atOnce) sync();
      }
      // Somebody has to say yes first. A day is what the other pages give, and it can be changed.
      if (asking && ctx.serverNow) control.value = new Date(Date.parse(ctx.serverNow())+864e5+6*36e5).toISOString().slice(0,16);
      fields.push({ name, type, control, fact, choicesById });
      groups[group].append(box);
    }
    for (const {name,control} of fields) if (control.fillCode) {
      control.fillCode();
      fields.find(f=>f.name===codeFields[name][0])?.control.addEventListener('change',control.fillCode);
    }
    // What is put aside is, unless somebody says otherwise, for the budget line it is taken from.
    const line = fields.find(f=>f.name==='purpose_ref')?.control, from = fields.find(f=>f.name==='budget_envelope_id')?.control;
    const follow = id => { if (line && !line.dataset.typed && [...line.options].some(o=>o.value===id)) line.value = id; };
    line?.addEventListener('change',() => { line.dataset.typed = '1'; });
    from?.addEventListener('change',() => follow(from.value));
    if (bound.budget_envelope_id) follow(bound.budget_envelope_id);
    connectivity();
    for (const box of groups.slice(1)) box.hidden = box.childElementCount === 1;
  }
  if (plan.context) {
    context.append(el('div', { className:'ap-field' }, el('label', { text:t('ap.selectRecord') }), target, selectedInfo(target,targets),
      ctx.limited(plan.context[0],data[plan.context[0]] ?? []) ? el('small',{className:'ap-list-bound',text:t('ap.pickerLimited')}) : null));
    context.append(comparison);
    target.addEventListener('change', renderFields);
    const fixedSite = atOnce && (['create_site','transition_business_lifecycle'].includes(op) ? route.business : route.site);
    const pinned = route.record && ['b04_books','treasury','roles','devices','work_context','reviews','my_requests','forms','duplicates'].includes(plan.context[0]);
    if (targets.length===1 && (pinned || fixedSite || (op==='preview_activation' && route.record))) {
      target.value = '0';
      if (pinned) target.disabled = true;
      target.dispatchEvent(new Event('change'));
      if (pinned && op==='b04_publish_chart_of_accounts') {
        target.replaceWith(el('strong',{className:'ap-approved-chart',text:rowTitle(targets[0],0)}));
      }
    }
  }
  renderFields();
  form.append(...groups, submit, output);
  if (timed || pinnedReview || party || paper || item || barcode || op==='publish_conversion') {
    // Only this workspace and form's in-memory attempt survives a language redraw.
    if (paper && state.draft?.formId) {
      const {formId,hash} = state.draft;
      const index = targets.findIndex(row=>row.id===formId && row.form_hash===hash);
      if (index<0 || (route.record && route.record!==formId)) delete state.draft;
      else {
        target.value = String(index);
        target.dispatchEvent(new Event('change'));
      }
    }
    if (state.draft) {
      for (const {name,control,type,choicesById} of fields) {
        if (type==='confirm' || (barcode && route.record && name==='item_id')) continue;
        const saved=state.draft.values[name];
        control.value = saved ?? '';
        control.dispatchEvent(new Event('change'));
        if (choicesById && (saved===null || (saved && !choicesById.has(saved)))) {
          // Even an optional identity needs an explicit new decision.
          state.draft.values[name]=null;
          control.value='';
          control.required=true;
          const warning=el('p',{role:'alert',text:t('ap.none.gone')+' · '+t('ap.choose')});
          control.after(warning);
          control.setCustomValidity(warning.textContent);
          control.addEventListener('change',()=>{
            control.setCustomValidity('');
            warning.remove();
          },{once:true});
        }
      }
      if (now) { now.checked = state.draft.now; now.dispatchEvent(new Event('change')); }
    }
    const remember = () => {
      if (!state.done && active()) state.draft = { now:!!now?.checked,
        ...(paper ? {formId:bound.form_version_id,hash:bound.form_hash} : {}),
        values:Object.fromEntries(fields.filter(f=>f.type!=='confirm').map(f=>[f.name,
          f.choicesById && f.control.validity.customError ? null : f.control.value])) };
    };
    form.addEventListener('input',remember);
    form.addEventListener('change',remember);
  }
  if (useClock || pinnedReview || roleAction || item || barcode) {
    // Native validation stops submit before it fires. Collect only localized labels.
    const missing = () => [...fields,{control:target}].filter(f=>f.control.isConnected && f.control.validity.valueMissing)
      .map(f=>f.control.getAttribute('aria-label')).filter(Boolean);
    const message = el('p',{className:'ap-note',role:'alert',hidden:true,tabindex:'-1'});
    groups[1].before(message);
    const explain = () => {
      const names = missing();
      message.hidden = !names.length;
      message.textContent = names.length ? t('ws.missing',{fields:names.join(', ')}) : '';
    };
    form.addEventListener('invalid',event=>{
      if (!event.target.validity.valueMissing) return;
      event.preventDefault();
      explain();
      message.focus();
      message.scrollIntoView({block:'center'});
    },true);
    form.addEventListener('input',()=>{ if (!message.hidden) explain(); });
  }
  if (state.guide) {
    for (const {name,control} of fields) if (['subject_id','action_key','effect','delegable'].includes(name)) control.disabled=true;
    if (now) now.disabled=true;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    connectivity();
    if (submit.disabled || !active() || !form.isConnected || !form.reportValidity() || state.busy || state.done) return;
    const input = { ...bound };
    for (const { name, type, control, fact, choicesById } of fields) {
      if (choicesById && control.value && !choicesById.has(control.value)) return;
      if (barcode && route.record && name==='item_id' && control.value!==route.record) return;
      if (type==='customKey') continue;
      if ((['role_key','rounding','scheme','item_kind'].includes(name) || namedFor(name,op)) && control.value==='*') {
        const custom = fields.find(f=>f.type==='customKey' && (f.name==='customKey' || f.name==='customKey:'+name)).control;
        if (!custom.value.trim()) { custom.value=''; custom.reportValidity(); return; }
        input[name] = namedFor(name,op) ? keyText(custom.value) : custom.value.trim();
        continue;
      }
      if (type === 'confirm' || (type === 'start' && now?.checked)) continue;
      if (type === 'multi') { input[name] = Array.from(control.selectedOptions, o => o.value); continue; }
      const raw = control.value.trim();
      if (!raw && (pinnedReview || plan.context===review || roleAction || deviceAction) && name==='reason' && control.required) {
        control.value = '';
        control.reportValidity();
        return;
      }
      if (!raw) continue;
      const value = op==='define_attribute' && name==='attribute_key' ? keyText(raw) : barcode && name==='code' ? raw.replace(/[০-৯]/g,d=>String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
        : type === 'int' || type === 'decimal' ? numericInput(type,raw,!!fact)
        : type === 'bool' ? raw === 'yes'
        : type === 'list' ? raw.split('\n').map(s => s.trim()).filter(Boolean)
        : ['instant','start'].includes(type) ? ctx.dhakaInstant(raw)?.toISOString() ?? null : raw;
      if (value === null) {
        output.hidden = false;
        output.textContent = t('ws.err.invalid_request');
        control.focus();
        return;
      }
      if (fact) (input.values ??= []).push({ key:fact.key, kind:fact.kind, value });
      else input[name] = value;
    }
    if (op==='define_attribute') {
      const last = (data.configuration ?? []).filter(row => row.attribute_key===input.attribute_key && row.entity_kind===input.entity_kind)
        .map(row => Number(row.version)).filter(Number.isSafeInteger);
      if (last.length) input.expected_version = Math.max(...last);
    }
    if (!actionPlan(op,spec,catalog,ctx.marker,ws)) return;
    submit.disabled = true;
    const controls = [...form.elements].filter(node => !node.disabled);
    for (const control of controls) control.disabled = true;
    let reply;
    if (state.guide) {
      state.busy=true;
      try {
        reply=await ctx.confirmValuation({tenant_id:ws.tenant_id,scope_id:ws.scope_id,input});
        state.result=actionResult(op,reply);
        state.done=!!state.result;
      } finally { state.busy=false; }
    } else reply=await sendAttempt(state,post,op,ws,input,ctx.attempts,now?.checked ? ctx.serverNow : undefined);
    if (state.result==='ap.saved' && op==='b04_publish_chart_of_accounts' && reply.body.receipt.account_plan_id)
      state.bookReceipt = {op,id:reply.body.receipt.account_plan_id,receipt:reply.body.receipt.command_receipt_id,approval:route.record};
    if (state.result==='ap.saved' && op==='b04_request_period_approval' && reply.body.receipt.request_id)
      state.bookReceipt = {op,id:reply.body.receipt.request_id,status:reply.body.receipt.state};
    if (state.done && op==='preview_activation' && state.result==='ws.value.COMMITTED') {
      const count = reply.body.receipt.open_obligations;
      if (Number.isSafeInteger(count) && count>=0) state.openWork = count;
    }
    if (state.done && (timed || pinnedReview || party || paper)) delete state.draft;
    if (state.done && plan.context===review && state.result==='ap.saved') {
      const {decision,request_status,stage_state} = reply.body.receipt;
      if (decision && request_status) {
        state.result = 'ws.value.COMMITTED';
        state.review = {decision,request_status,stage_state};
      }
    }
    if (state.done && plan.context?.[0]==='my_requests' && state.result==='ap.saved') {
      const {transition,state:request_status} = reply.body.receipt;
      if (transition && request_status) {
        state.result = 'ws.value.COMMITTED';
        state.review = {decision:transition,request_status};
      }
    }
    if (state.review) {
      const row = targets.find(row=>row.id===input.request_id);
      state.review.request = {id:input.request_id,amount:row?.amount,currency:row?.currency,until:row?.valid_until};
    }
    if (state.done && plan.context?.[0]==='work_context') {
      if (state.result==='ap.saved') state.result = 'ws.value.COMMITTED';
      state.workReceipt = {reason:reply.body.receipt.reason_code};
    }
    if (op==='resolve_duplicate' && state.result==='ap.saved') {
      const {dedup_case_id,version,receipt_id,audit_seq} = reply.body.receipt;
      if (dedup_case_id===input.dedup_case_id && reply.body.receipt.state==='RESOLVED')
        state.resolution = {dedup_case_id,version,receipt_id,audit_seq};
    }
    if (op==='capture_occurrence' && state.done && reply.body.receipt.receipt_id) {
      if (state.result==='ap.saved') state.result='ws.value.COMMITTED';
      state.captureId=reply.body.receipt.receipt_id;
    }
    if (op==='publish_conversion' && state.result==='ap.saved' && reply.body.receipt.conversion_id) {
      state.result='ws.value.COMMITTED';
      state.conversionId=reply.body.receipt.conversion_id;
    }
    if ((item || barcode) && state.result==='ap.saved') {
      const receipt=reply.body.receipt;
      const id=item ? receipt.item_id : receipt.barcode_id;
      state.masterReceipt={id,receipt:receipt.command_receipt_id};
      state.result='ws.value.COMMITTED';
      delete state.draft;
    }
    if (party && state.result==='ap.saved' && reply.body.receipt.party_id) {
      state.result='ws.value.COMMITTED';
      state.partyId=reply.body.receipt.party_id;
    }
    if (deviceAction && state.result==='ap.saved' && reply.body.receipt.state) {
      const {state:status,queue_disposition,remote_wipe} = reply.body.receipt;
      state.deviceReceipt = {status,queue_disposition,remote_wipe};
      state.result = 'ws.value.COMMITTED';
    }
    if (roleAction && state.result==='ap.saved' && reply.body.receipt.assignment_id) {
      state.roleReceipt = {id:reply.body.receipt.assignment_id,operation:reply.body.receipt.operation,
        key:input.reviewer_role,person:input.principal_id};
      state.result = 'ws.value.COMMITTED';
    }
    if (siteTime && state.result==='ap.saved' && reply.body.receipt.site_id) {
      state.siteId = reply.body.receipt.site_id;
      state.result = 'ws.value.COMMITTED';
    }
    if (state.done && grant) {
      if (state.result === 'ws.value.COMMITTED') state.grant = {action:input.action_key,effect:input.effect,
        delegable:input.delegable,until:state.guide ? reply.verifiedUntil : input.valid_to,person:input.subject_id,place:input.place_id};
    }
    finished(form.isConnected);
    if (!active() || state.closedCase) return;
    output.hidden = false;
    if (!state.done) for (const control of controls) control.disabled = false;
    connectivity();
    const code = reply?.body?.code;
    output.textContent = state.done ? t(state.result) : reply?.status === 403 || code === 'not_authorized'
      ? t('ap.denied') : label('ws.err.' + code, t('ws.err.unavailable'));
    if (reply?.body?.reason) {
      // What starts at once has no later time to choose: only sending it again helps.
      const explanation = LIVE_NOW[op] && reply.body.reason==='effective_time_not_live' ? t('ap.startNowAgain')
        : label('ws.reason.'+reply.body.reason,label('ws.hold.'+reply.body.reason,''));
      if (explanation) output.append(el('p',{text:explanation}));
      output.append(info(reply.body.reason));
    }
    output.scrollIntoView({ block:'nearest' });
  });
  return form;
}

// A job is a handful of rights, each given with the same command and the same check as by hand, one after the other (C10-FLOW, 8084918316 (6)).
// SITE is the shop that is chosen, BUSINESS the business it belongs to, TENANT the whole company: who asks for an approval needs that right there too (K-157).
export const JOBS=Object.freeze({
  SELLER:Object.freeze({
    SITE:'SwitchContext CommitOrder RecordCashTender ManageCashShift RegisterCashCountEvidence RecordCashHandover OpenEvidenceIntent CancelOrder AcceptReturn RegisterSaleReturnEvidence RecordVerifiedRefund AllocateOpenItem',
    TENANT:'RegisterParty CancelOrder AcceptReturn ManageCashShift'}),
  PRICES:Object.freeze({BUSINESS:'SwitchContext SetSalesSettings PreparePriceList ApprovePrice'}),
  MAKER:Object.freeze({SITE:'SwitchContext ReleaseWorkOrder ConsumeInputs ReturnInputs RecordYield OpenEvidenceIntent RegisterStockSheetEvidence',TENANT:'RecordYield'}),
  SENDER:Object.freeze({SITE:'SwitchContext DispatchStock OpenEvidenceIntent RegisterStockSheetEvidence'}),
  // Whoever sent goods may not take them in (W-03), so somebody at the other shop gets this. The page writes the paper and the receipt in one press: both rights belong to it.
  RECEIVER:Object.freeze({SITE:'SwitchContext ConfirmReceipt OpenEvidenceIntent RegisterStockSheetEvidence'}),
});
// In the demo each of the five people keeps to one side. The server refuses the next change of the demo's people (DEMO_MEMBERS_BOTH_SIDES, 226) while one of them
// holds a right outside these jobs, so the page does not give it. Who has no such part, in the demo or anywhere else, may get every job.
const PART_JOBS=Object.freeze({APPROVER:[],CLERK:['SELLER','PRICES','RECEIVER'],REGISTRAR:['PRICES'],CHECKER:['PRICES']});
export const mayHaveJob=(part,job)=>!Object.hasOwn(PART_JOBS,part ?? '') || PART_JOBS[part].includes(job);
// The one job that holds every right a step of the home still needs, at the same kind of place, and that this person may have. Two that fit are a choice of the person, not of the page.
export function jobFor(rights,part) {
  const fits=Object.keys(JOBS).filter(k=>mayHaveJob(part,k) && rights.length && rights.every(x=>JOBS[k][x.place_kind]?.split(' ').includes(x.action_key)));
  return fits.length===1 ? fits[0] : null;
}
// The rights of a job that this server can give, at the places of the chosen shop.
const openRights=data=>new Set((data.staff ?? []).filter(x=>x.kind==='ACTION' && x.state==='SUPPORTED').map(x=>x.action_key));
// A job stands in the list once the server can give the right it is about, the first after the way in.
export const jobsOf=data=>{ const open=openRights(data); return Object.keys(JOBS).filter(k=>open.has(Object.values(JOBS[k])[0].split(' ')[1])); };
export function jobRights(job,site,data,root) {
  const places=data.grant_places ?? [], open=openRights(data);
  const scope={TENANT:root,SITE:site?.scope_id,BUSINESS:places.find(x=>x.scope_kind==='BUSINESS' && site && x.business_id===site.business_id)?.scope_id};
  return Object.entries(JOBS[job] ?? {}).flatMap(([kind,list])=>list.split(' ').filter(a=>open.has(a) && scope[kind]).map(action_key=>({action_key,kind,place_id:scope[kind]})));
}
export function jobSheet(ctx) {
  const {data,route,ws,catalog,el,t,info,num,label,rowTitle,rightName,active,post,readAt,serverNow,attempts,state,redraw,changed}=ctx, job=state.job;
  const can=op=>catalog.ops?.[op]?.kind==='command' && catalog.ops[op].outcome==='SUPPORTED';
  const sites=(data.grant_places ?? []).filter(x=>x.scope_kind==='SITE' && (!route.site || x.site_id===route.site) && (!route.business || x.business_id===route.business) && (!job?.business || x.business_id===job.business));
  // Opened from a step of the home that needs several rights of no one job: the server named the person, each right and its place, and just those are given.
  const named=job?.rights;
  if (named) {
    // A stale named list must not turn into a generic grant or cross business boundaries.
    const supported=openRights(data);
    const valid=x=>x && !isMethodRight(x.action_key) && supported.has(x.action_key) && x.place_id &&
      (x.kind==='TENANT' ? x.place_id===ws.scope_id : ['SITE','BUSINESS'].includes(x.kind) &&
        data.grant_places?.some(p=>p.scope_id===x.place_id && p.scope_kind===x.kind && p.business_id===job.business));
    const target=data.staff?.filter(x=>x.kind==='MEMBER' && x.principal_id===job.who);
    if (!Array.isArray(named) || !named.length || !named.every(valid) ||
        new Set(named.map(x=>x.place_id+' '+x.action_key)).size!==named.length ||
        target?.length!==1 || target[0].state!=='ACTIVE' || target[0].part==='APPROVER' ||
        data.staff.length>=500 || data.grant_places?.length>=500)
      return el('p',{role:'alert',text:t('ap.mstate.VERIFICATION_FAILED')});
  }
  if (!serverNow || (!named && !sites.length) || !can('grant_authority') || !can('grant_authority_below_root')) return null;
  if (!job) return el('section',{className:'ap-card ap-job'},el('strong',{text:t('ap.job.title')}),el('p',{className:'ap-card-note',text:t('ap.job.lead')}),
    el('button',{type:'button',className:'ap-button',text:t('ap.job.open'),onclick:()=>{ state.job={site:sites.length===1 ? sites[0].scope_id : ''}; redraw(); }}));
  const approves=x=>x.part==='APPROVER', members=(data.staff ?? []).filter(x=>x.kind==='MEMBER' && x.state==='ACTIVE'), site=sites.find(x=>x.scope_id===job.site), person=members.find(x=>x.principal_id===job.who);
  // Another person is chosen after the job: a job that is not for this one is taken off again.
  if (!named && person && job.kind && !mayHaveJob(person.part,job.kind)) job.kind='';
  const shown=jobsOf(data), closed=person ? shown.filter(k=>!mayHaveJob(person.part,k)) : [];
  const rights=named ?? (person && site && job.kind ? jobRights(job.kind,site,data,ws.scope_id) : []);
  job.until ??= new Date(Date.parse(serverNow())+365*864e5+6*36e5).toISOString().slice(0,16);
  // What this person holds there already is not given twice, unless it ends before the day that is chosen: then it is given for longer. The last day may differ by hours.
  // A right that is barred stays barred whatever is given (051), so it is said and not given. A list that does not open leaves the question to the server.
  const key=x=>x.place_id+' '+x.action_key, ends=x=>job.held?.get(key(x)), barred=x=>!!job.barred?.has(key(x));
  const has=x=>!barred(x) && ends(x)>=(+(ctx.dhakaInstant(job.until) ?? 0))-864e5, toGive=()=>rights.filter(x=>!has(x) && !barred(x)), left=toGive(), stopped=rights.filter(barred);
  async function look() {
    const mine=job.serial=(job.serial ?? 0)+1;
    Object.assign(job,{held:null,barred:null,error:null});
    if (!rightsNow().length) return redraw();
    job.loading=true; redraw();
    const held=new Map(), bars=new Set(), lists=new Map();
    // A bar higher up counts below it too: the shop stands under its business, its company and the whole workspace.
    const chainOf=start=>{
      const here=(data.grant_places ?? []).find(x=>x.scope_id===start), above=(kind,id)=>here?.[id] && data.grant_places.find(x=>x.scope_kind===kind && x[id]===here[id])?.scope_id;
      return [...new Set([start,above('BUSINESS','business_id'),above('ENTITY','entity_id'),ws.scope_id].filter(Boolean))];
    };
    const starts=named ? [...new Set(named.map(x=>x.place_id))] : [job.site];
    await Promise.all(starts.map(chainOf).flatMap(chain=>chain.map(async(id,depth)=>{
      if (!lists.has(id)) lists.set(id,id===ws.scope_id ? data.staff : readAt(id).catch(()=>null));
      const rows=await lists.get(id);
      if (!Array.isArray(rows) || (named && rows.length>=500)) {
        if (named) for (const x of named) bars.add(key(x));
        return;
      }
      for (const x of rows) if (x.kind==='GRANT' && x.principal_id===job.who && x.state==='CURRENT') {
        if (x.effect==='ALLOW') held.set(id+' '+x.action_key,Math.max(held.get(id+' '+x.action_key) ?? 0,x.valid_to ? Date.parse(x.valid_to) : Infinity));
        else for (const below of chain.slice(0,depth+1)) bars.add(below+' '+x.action_key);
      }
    })));
    if (job.serial!==mine || state.job!==job) return;
    Object.assign(job,{held,barred:bars,loading:false}); if (active()) redraw();
  }
  // Opened from a step of the home: person, job and shop are filled in, and what is held already is looked up at once.
  if (job.fresh) { delete job.fresh; if (!named) job.site ??= sites[0].scope_id; job.loading=true; queueMicrotask(()=>void look()); }
  const rightsNow=()=>named ?? (job.who && job.kind && mayHaveJob(members.find(x=>x.principal_id===job.who)?.part,job.kind) && sites.some(x=>x.scope_id===job.site) ? jobRights(job.kind,sites.find(x=>x.scope_id===job.site),data,ws.scope_id) : []);
  async function give() {
    if (!active() || job.busy || job.loading || state.job!==job) return;
    const until=ctx.dhakaInstant(job.until);
    if (!until || +until<=Date.parse(serverNow())) { job.error={word:'ap.job.untilRule'}; return redraw(); }
    Object.assign(job,{busy:true,error:null}); redraw();
    for (const x of left) {
      if (!active() || state.job!==job) break;
      const op=x.kind==='TENANT' ? 'grant_authority' : 'grant_authority_below_root';
      const attempt={jobGrant:true}, reply=await sendAttempt(attempt,post,op,ws,{subject_id:job.who,action_key:x.action_key,...(x.kind==='TENANT' ? {} : {place_id:x.place_id}),
        effect:'ALLOW',valid_to:until.toISOString(),delegable:false},attempts,serverNow);
      if (!active() || state.job!==job) { job.busy=false; return; }
      if (!attempt.done || !grantCommitted(reply)) { job.error={right:x,reason:reply?.body?.reason ?? reply?.body?.code,status:reply?.status}; break; }
      (job.held ??= new Map()).set(key(x),+until);
      job.gave=true;
      if (active()) redraw();
    }
    job.busy=false; changed(); if (active()) redraw();
  }
  const pick=(id,word,list,value,change)=>el('div',{className:'ap-field'},el('div',{className:'ap-field-title'},el('label',{for:id,text:t(word)})),
    el('select',{id,required:true,disabled:!!job.busy,onchange:e=>{ change(e.target.value); void look(); }},el('option',{value:'',text:t('ap.choose')}),list.map(([v,text,disabled])=>el('option',{value:v,text,disabled:!!disabled,selected:v===value}))));
  const whole=rights.length>0 && rights.every(has) && !job.busy, where={SITE:'ap.job.here',BUSINESS:'ap.job.business',TENANT:'ap.job.company'}, given=rights.filter(has).length;
  return el('section',{className:'ap-card ap-desk ap-job'},named ? [el('strong',{text:job.title}),el('p',{text:t('ap.job.who')+' · '+job.name})] : [el('strong',{text:t('ap.job.title')}),
    pick('job-who','ap.job.who',members.map((x,i)=>[x.principal_id,rowTitle(x,i)+(approves(x) ? ' · '+t('ap.job.approves') : ''),approves(x)]),job.who,v=>{ job.who=v; }),
    pick('job-kind','ap.job.kind',shown.map(k=>[k,t('ap.job.'+k)+(closed.includes(k) ? ' · '+t('ap.job.notDemo') : ''),closed.includes(k)]),job.kind,v=>{ job.kind=v; }),
    closed.length ? el('p',{className:'ap-card-note ap-job-closed',text:t('ap.job.notDemoWhy',{jobs:closed.map(k=>t('ap.job.'+k)).join(', ')})}) : null,
    sites.length>1 ? pick('job-site','ap.site',sites.map(x=>[x.scope_id,ctx.publicName(x.label.split(' · ')[0])]),job.site,v=>{ job.site=v; }) : el('p',{text:t('ap.site')+' · '+ctx.publicName(site?.label.split(' · ')[0])})],
    el('div',{className:'ap-field'},el('div',{className:'ap-field-title'},el('label',{for:'job-until',text:t('ap.job.until')+' · '+t('ap.dhaka')})),
      el('input',{id:'job-until',type:'datetime-local',required:true,disabled:!!job.busy,value:job.until,oninput:e=>{ job.until=e.target.value; },
        // Drawn again only when another day changes what there is to give, so a press on the button is not lost.
        onchange:()=>{ if (toGive().length!==left.length) redraw(); }})),
    [data.staff,data.grant_places].some(x=>x?.length>=500) ? el('p',{className:'ap-card-note',text:t('ap.pickerLimited')}) : null,
    job.loading ? el('p',{role:'status',text:t('ap.loading')}) : null,
    rights.length && !job.loading && (job.busy || given && left.length) ? el('p',{role:'status',text:t('ap.job.progress',{n:num(given),all:num(rights.length)})}) : null,
    job.error ? el('div',{className:'ap-note',role:'alert'},el('p',{text:job.error.word ? t(job.error.word) : t('ap.job.stopped',{right:rightName(job.error.right.action_key)})}),
      job.error.reason ? el('p',{text:label('ws.reason.'+job.error.reason,label('ws.hold.'+job.error.reason,job.error.status===403 ? t('ap.denied') : t('ws.err.unavailable')))}) : job.error.right ? el('p',{text:t('ws.err.unavailable')}) : null,
      job.error.reason ? info(String(job.error.reason)) : null) : null,
    !job.loading && stopped.length ? el('p',{className:'ap-note',role:'status',text:t('ap.job.barredWhy',{n:num(stopped.length)})}) : null,
    whole ? el('p',{className:'ap-note ap-desk-done',role:'status'},el('strong',{text:t('ap.job.finished')})) : null,
    left.length && !job.loading ? el('button',{type:'button',className:'ap-button ap-buy-send',disabled:!!job.busy,text:t(given ? 'ap.job.giveRest' : 'ap.job.giveAll',{n:num(left.length)}),onclick:()=>void give()}) : null,
    rights.length ? [el('h3',{className:'ap-h',text:t('ap.job.can')}),el('ul',{className:'ap-rows'},rights.map(x=>el('li',{className:'ap-report-row','data-right':x.action_key+' '+x.kind},
      el('div',{},el('strong',{text:rightName(x.action_key)}),el('small',{className:'ap-card-note',text:ctx.publicName(x.place_label) || t(where[x.kind])})),barred(x) ? el('span',{className:'ap-chip warn',text:t('ap.job.barred')}) : has(x) ? el('span',{className:'ap-chip',text:t('ap.job.has')})
        : ends(x) ? el('span',{className:'ap-chip warn',text:t('ap.job.untilDay',{time:ctx.localTime(ends(x))})}) : null)))] : null,
    el('button',{type:'button',className:'ap-button'+(whole && job.business ? ' ap-buy-send' : ''),disabled:!!job.busy,text:t(whole && job.business ? 'ap.open.home' : 'ap.back'),onclick:()=>{
      // Opened from the home of a business: back there, not to the form for one right.
      if (job.business) return ctx.home(job.business);
      delete state.job; (job.gave ? ctx.reload : redraw)(); }}));
}

// Catalog checks stay available before the subjects editor is requested.
export const subjectRead='approval_subjects',subjectWrite='register_approval_subject';
export const subjectGrant='approval_settings.register_action';
export function subjectReady(catalog) {
  const c=catalog?.ops?.[subjectWrite];
  return c?.kind==='command' && c.action===subjectGrant && c.outcome==='SUPPORTED' &&
    [subjectRead,'my_authority'].every(k=>catalog.ops[k]?.kind==='read' && catalog.ops[k].outcome==='SUPPORTED');
}

// Catalog checks stay available before the reactivation editor is requested.
export const reactivationRead='business_reactivation',reactivationWrite='set_business_reactivation';

export function reactivationReady(catalog) {
  const command=catalog?.ops?.[reactivationWrite];
  return command?.kind==='command' && command.action==='ConfigureBusinessReactivation' && command.outcome==='SUPPORTED' &&
    catalog.screens?.reactivation?.ops?.includes(reactivationWrite) &&
    [reactivationRead,'my_authority'].every(k=>catalog.ops[k]?.kind==='read' && catalog.ops[k].outcome==='SUPPORTED');
}

// Catalog checks stay available before the activation editor is requested.
export const activationRead='activation_status',activationWrite='activate_profile_verified';
// The packs a business has, and the two changes to them that the server still holds (#281).
export const packRead='pack_assignments',packWrites=Object.freeze(['retire_pack','transition_capability_assignment']);
export function activationReady(catalog) {
  const command=catalog?.ops?.[activationWrite], screen=catalog?.screens?.verified_profile;
  return command?.kind==='command' && command.action==='ActivateProfile' && command.outcome==='SUPPORTED' &&
    screen?.ops?.includes(activationWrite) && screen.authority?.includes('ActivateProfile') &&
    [activationRead,'my_authority','profile'].every(k=>catalog.ops[k]?.kind==='read' && catalog.ops[k].outcome==='SUPPORTED');
}

// Catalog checks stay available before the evidence editor is requested.
export const placesRead='evidence_places';
export const hasPlaces=catalog=>!!catalog?.screens?.evidence_places && catalog.ops?.[placesRead]?.kind==='read' && catalog.ops[placesRead].outcome==='SUPPORTED';
export const intentRead='evidence_intents', intentWrite='open_evidence_intent';
export function intentReady(catalog) {
  const write=catalog?.ops?.[intentWrite], read=catalog?.ops?.[intentRead];
  return write?.kind==='command' && write.action==='OpenEvidenceIntent' && write.outcome==='SUPPORTED' &&
    read?.kind==='read' && read.outcome==='SUPPORTED' && catalog.screens?.evidence?.ops?.includes(intentWrite) &&
    catalog.ops.my_authority?.kind==='read' && catalog.ops.my_authority.outcome==='SUPPORTED' &&
    catalog.screens.evidence.authority?.includes('OpenEvidenceIntent');
}
export const stageRead='opening_staging',stageWrite='stage_opening_r1';
export function stageReady(catalog) {
  const command=catalog?.ops?.[stageWrite],screen=catalog?.screens?.opening_staging;
  return command?.kind==='command' && command.outcome==='SUPPORTED' && command.action==='StageOpeningR1' &&
    screen?.ops?.includes(stageWrite) && screen.authority?.includes('StageOpeningR1') &&
    [stageRead,'my_authority'].every(name=>catalog.ops[name]?.kind==='read' && catalog.ops[name].outcome==='SUPPORTED');
}
export const evidencePairs=[
  {list:'opening_evidence',write:'register_opening_source_evidence',action:'RegisterOpeningSourceEvidence',
    kind:'OPENING_IMPORT',document:'OPENING_SOURCE_DOCUMENT'},
  {list:'rule_evidence',write:'register_rule_definition_evidence',action:'RegisterRuleDefinitionEvidence',
    kind:'RULE_DEFINITION',document:'RULE_DEFINITION_DOCUMENT'}
];
export const evidencePair=op=>evidencePairs.find(x=>x.list===op || x.write===op);
export function artifactReady(catalog,pair) {
  const command=catalog?.ops?.[pair.write], screen=pair.kind==='OPENING_IMPORT' ? catalog?.screens?.opening_evidence : catalog?.screens?.rule_evidence;
  return command?.kind==='command' && command.action===pair.action && command.outcome==='SUPPORTED' &&
    screen?.ops?.includes(pair.write) && screen.authority?.includes(pair.action) &&
    [pair.list,pair.kind==='OPENING_IMPORT' && hasPlaces(catalog)?placesRead:intentRead,'my_authority'].every(op=>catalog.ops[op]?.kind==='read' && catalog.ops[op].outcome==='SUPPORTED');
}

// Shared by the held form, module menu and the on-demand purchase editor.
export const APP_REQUEST_SCREEN=Object.freeze({
  id:'B15',source:'b04_purchase',action:'RecordPurchaseRequestSynthetic',
  requestOp:'record_purchase_request_synthetic',optionsOp:'manual_purchase_options',resultsOp:'purchase_requests'
});
export const {requestOp,optionsOp,resultsOp}=APP_REQUEST_SCREEN;
export function purchaseReady(catalog) {
  const op=catalog?.ops?.[requestOp];
  return op?.kind==='command' && op.action===APP_REQUEST_SCREEN.action && op.outcome==='SUPPORTED' &&
    catalog.screens?.[APP_REQUEST_SCREEN.source]?.ops?.includes(requestOp) && [optionsOp,resultsOp].every(key=>
      catalog.ops[key]?.kind==='read' && catalog.ops[key].outcome==='SUPPORTED');
}

// Search the authorized options already bound to this line. Choosing a
// result runs the same change handler as choosing it from the full list.
export function productFinder({el,t,latinDigits},select,quantity,codes) {
  const hint=t(codes?'ap.findBarcode':'ap.screen.O28');
  const label=t('ws.field.item_id')+' · '+hint;
  const panel=el('details',{className:'ap-product-find'},el('summary',{text:label}));
  const results=el('div',{className:'ap-product-matches'});
  const search=el('input',{type:'search',autocomplete:'off','aria-label':label,placeholder:hint});
  function filter() {
    const query=latinDigits(search.value.trim().toLowerCase());
    results.replaceChildren();
    if (!query) return;
    for (const option of select.options) {
      if (!option.value || option.disabled || !(latinDigits(option.text.toLowerCase()).includes(query) ||
          codes?.get(option.value)?.has(query))) continue;
      results.append(el('button',{type:'button',className:'ap-row',text:option.text,onclick:()=>{
        if (!panel.isConnected || select.disabled) return;
        if (!option.selected) {
          select.selectedIndex=option.index;
          select.dispatchEvent(new Event('change',{bubbles:true}));
        }
        panel.open=false;
        quantity.focus();
      }}));
    }
    if (!results.childElementCount) results.append(el('p',{role:'status',text:t('ap.empty')}));
  }
  search.addEventListener('input',filter);
  search.addEventListener('keydown',e=>{
    if (e.key==='Enter') e.preventDefault();
  });
  panel.addEventListener('toggle',()=>{
    if (panel.open) search.focus();
    else { search.value=''; results.replaceChildren(); }
  });
  panel.append(search,results);
  return panel;
}

// Slice 1 (H-21.32): opening stock, account roles, purchase order, goods receipt, reversal. One page serves every step of a task.
// The value says which page; web/app-buying.js draws it. The reads and commands a page needs are listed once, in deskNeeds.
export const deskOps=Object.freeze({opening_sheet:'sheet',opening_plan:'opening',request_opening_approval:'opening',approve_opening:'opening',
  account_roles:'roles',set_account_role:'roles',request_account_role_change:'roles',
  purchase_orders:'orders',request_purchase_approval:'orders',b04_authorize_purchase:'orders',
  open_delivery_note:'receive',register_delivery_note:'receive',request_receipt_approval:'receive',b04_record_receipt_evidence:'receive',
  request_stock_reversal:'reverse',b04_reverse_stock_movement:'reverse',
  supplier_invoices:'bills',b04_match_supplier_invoice:'bills',b04_resolve_invoice_match:'bills',
  bank_accounts:'bank',request_bank_account:'bank',register_bank_account:'bank',
  supplier_payment_desk:'pay',open_bank_advice:'pay',register_bank_advice:'pay',request_supplier_payment_approval:'pay',b04_record_manual_bank_tender:'pay',
  request_advance_use_approval:'advance',b04_allocate_open_item:'advance',
  paid_bills:'offbill',request_payment_off_bill_approval:'offbill',b04_reverse_tender_allocation:'offbill',
  payments_back:'takeback',request_payment_back_approval:'takeback',reverse_supplier_payment:'takeback',
  direct_purchases:'market',open_purchase_slip:'market',register_purchase_slip:'market',withdraw_purchase_slip:'market',request_direct_purchase_approval:'market',b04_record_direct_purchase:'market',
  stock_places:'use',open_stock_sheet:'use',register_stock_sheet:'use',b04_issue_stock:'use',request_waste_approval:'waste',b04_record_disposition:'waste',
  account_names:'names',set_account_name:'names',
  charts:'chart',request_chart_definition:'chart',register_chart_definition:'chart',
  item_settings:'goods',set_item_settings:'goods',set_item_aside:'goods',publish_unit:'unit',publish_conversion:'pack',
  stock_transfers:'transfer',b04_dispatch_stock:'transfer',b04_confirm_receipt:'transfer',request_transfer_settlement_approval:'transfer',b04_settle_transfer:'transfer',
  work_orders:'making',release_work_order:'making',consume_inputs:'making',return_inputs:'making',request_yield_approval:'making',record_yield:'making',
  request_work_order_cancellation:'making',cancel_work_order:'making',request_yield_reversal_approval:'making',reverse_yield:'making',
  transformations:'changing',request_transform_approval:'changing',transform_lot:'changing',
  b04_record_count:'count',stock_counts:'counts',request_count_approval:'counts',b04_approve_count_adjustment:'counts',
  lots:'lots',request_lot_expiry:'lots',correct_lot_expiry:'lots',
  method_definitions:'method',record_release_evidence:'method',review_capability_registration:'method',register_capability:'method',
  request_method_definition:'method',register_method_definition:'method',
  supplier_cash:'handpay',open_supplier_voucher:'handpay',register_supplier_voucher:'handpay',request_supplier_cash_approval:'handpay',pay_supplier_in_cash:'handpay',
  operating_expenses:'cost',open_expense_voucher:'cost',register_expense_voucher:'cost',request_operating_expense_approval:'cost',b04_record_operating_expense:'cost',
  request_expense_reversal_approval:'cost',b04_reverse_operating_expense:'cost',open_bank_return_advice:'cost',register_bank_return_advice:'cost',
  request_expense_move_approval:'cost',b04_reclassify_operating_expense:'cost',
  business_options:'options',set_business_option:'options',request_business_option:'options',
  recipes:'recipes',request_recipe:'recipes',publish_recipe:'recipes',
  // L2: web/app-sales.js draws these.
  sales_counter:'counter',commit_order:'counter',b04_record_cash_tender:'money',use_customer_advance:'money',request_advance_refund_approval:'money',
  sales_setup:'prices',prepare_price_list:'prices',approve_price:'prices',set_sales_settings:'choices',
  cash_drawers:'drawer',open_cash_sheet:'drawer',register_cash_sheet:'drawer',b04_manage_cash_shift:'drawer',open_handover_sheet:'drawer',register_handover_sheet:'drawer',b04_record_cash_handover:'drawer',request_cash_difference_approval:'drawer',b04_post_cash_difference:'drawer',shop_day:'day',
  sale:'voucher',open_return_slip:'voucher',register_return_slip:'voucher',request_sale_return_approval:'voucher',cancel_order:'voucher',request_part_return_approval:'voucher',accept_return:'voucher',b04_record_verified_refund:'voucher'});
export const salesPages=Object.freeze(['counter','money','prices','choices','drawer','day','voucher']);
const deskNeeds=Object.freeze({opening:['openings','opening_plan'],roles:['account_roles'],orders:['purchase_orders'],
  receive:['purchase_orders'],reverse:['stock_movements'],bills:['supplier_invoices'],bank:['bank_accounts'],pay:['supplier_payment_desk'],handpay:['supplier_cash'],advance:['supplier_payment_desk'],offbill:['paid_bills'],takeback:['payments_back'],
  market:['direct_purchases'],use:['stock_places'],waste:['stock_places'],count:['stock_places'],transfer:['stock_transfers','stock_places'],making:['work_orders'],changing:['transformations'],names:['account_names'],chart:['charts'],goods:['item_settings'],unit:['units'],pack:['units'],counts:['stock_counts'],lots:['lots'],
  method:['method_definitions'],cost:['operating_expenses'],options:['business_options'],recipes:['recipes'],
  counter:['sales_counter'],money:['sales_counter'],prices:['sales_setup'],choices:['sales_setup'],drawer:['cash_drawers'],day:['shop_day'],voucher:['sale']});
export const deskReady=(catalog,op)=>(deskNeeds[deskOps[op]] ?? [op]).every(x=>catalog?.ops?.[x]?.kind==='read' && catalog.ops[x].outcome==='SUPPORTED');
// The menu places where each of these pages opens.
export const deskMenu=Object.freeze({sheet:['B12'],opening:['B12'],roles:['O23'],orders:['B17'],receive:['B18','S07'],reverse:['B30'],bills:['B19'],bank:['B41'],pay:['B41'],handpay:['B41','S13'],
  advance:['B21'],offbill:['B41','B21'],takeback:['B41'],market:['B17','S07'],use:['S10'],transfer:['B23','S08'],making:['PB2'],changing:['PB3'],names:['O23'],chart:['O23'],goods:['B07','B06'],unit:['B08'],pack:['B08'],waste:['B27','S10'],count:['S11','B24'],counts:['S11','B24'],lots:['B29','S10'],
  method:['B12','O23'],cost:['B41','S13'],options:['B58'],recipes:['PB1'],
  counter:['S12','B31'],money:['S12','B40'],prices:['B32'],choices:['B32'],drawer:['S13'],day:['S13','B43'],voucher:['B31']});
// Steps inside a page. They are never a task of their own in a list.
export const stepOps=Object.freeze(['business_home','set_account_name','set_item_settings','set_item_aside','request_opening_approval','request_purchase_approval','open_delivery_note','register_delivery_note',
  'request_receipt_approval','request_stock_reversal','request_account_role_change','b04_resolve_invoice_match','request_bank_account','register_bank_account',
  'supplier_payment_desk','open_bank_advice','register_bank_advice','request_supplier_payment_approval','request_advance_use_approval','request_payment_off_bill_approval','b04_reverse_tender_allocation','request_payment_back_approval','reverse_supplier_payment',
  'open_supplier_voucher','register_supplier_voucher','request_supplier_cash_approval',
  'open_purchase_slip','register_purchase_slip','request_direct_purchase_approval','b04_record_direct_purchase',
  'stock_places','open_stock_sheet','register_stock_sheet','request_waste_approval','request_count_approval','b04_approve_count_adjustment','request_lot_expiry','correct_lot_expiry','request_transfer_settlement_approval','b04_settle_transfer',
  'consume_inputs','return_inputs','request_yield_approval','record_yield','request_work_order_cancellation','cancel_work_order','request_yield_reversal_approval','reverse_yield','request_transform_approval',
  'record_release_evidence','review_capability_registration','register_capability','request_method_definition','register_method_definition','request_chart_definition','register_chart_definition',
  'open_expense_voucher','register_expense_voucher','request_operating_expense_approval','b04_record_operating_expense',
  'sales_counter','sales_setup','cash_drawers','open_cash_sheet','register_cash_sheet','sale','open_return_slip','register_return_slip','request_sale_return_approval','cancel_order','request_part_return_approval','accept_return','b04_record_verified_refund','use_customer_advance','request_advance_refund_approval',
  'request_expense_reversal_approval','b04_reverse_operating_expense','open_bank_return_advice','register_bank_return_advice','request_expense_move_approval','b04_reclassify_operating_expense','open_handover_sheet','register_handover_sheet','b04_record_cash_handover','request_cash_difference_approval','b04_post_cash_difference','set_business_option','request_business_option','request_recipe','publish_recipe']);
// Commands whose permission is given at a site or a legal entity, not at the company.
export const placeOps=Object.freeze(['set_account_role','set_account_name','set_item_settings','set_item_aside','b04_record_receipt_evidence','b04_match_supplier_invoice','b04_resolve_invoice_match',
  'register_bank_account','b04_record_manual_bank_tender','pay_supplier_in_cash','b04_allocate_open_item','b04_reverse_tender_allocation','reverse_supplier_payment','b04_issue_stock','b04_record_count','b04_dispatch_stock','b04_confirm_receipt','release_work_order','consume_inputs','return_inputs','record_yield','reverse_yield','transform_lot','b04_record_operating_expense','b04_reverse_operating_expense','b04_reclassify_operating_expense','register_bank_return_advice',
  'commit_order','use_customer_advance','cancel_order','accept_return','b04_record_verified_refund','b04_record_cash_tender','b04_manage_cash_shift','prepare_price_list','approve_price','set_sales_settings','b04_record_cash_handover','set_business_option','publish_recipe']);
// The place of a site, a business or a legal entity as the server lists it. Nothing is guessed: without a row the person has no such place.
export function placeScope(rows,kind,id) {
  const field={SITE:'site_id',BUSINESS:'business_id',ENTITY:'entity_id'}[kind];
  return rows.find(x=>x?.kind==='PLACE' && x.scope_kind===kind && x[field]===id)?.scope_id ?? null;
}
// A permission given at one place is used at that place, not at the company (R-08). Null: neither list names such a place.
export async function ownScope(ask,catalog,kind,id) {
  let failed;
  for (const op of ['grant_places','work_context']) {
    if (catalog.ops[op]?.outcome!=='SUPPORTED') continue;
    try {
      const found=placeScope((await ask(op)).rows ?? [],kind,id);
      if (found) return found;
    } catch (error) { if (error?.failure?.failed!==403) failed=error; }
  }
  if (failed) throw failed;
  return null;
}
