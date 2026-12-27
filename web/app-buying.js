// #264. The site grant supplies the entity. No demand reference or user-entered keys.
import {deskOps, deskReady, ownScope, sendAttempt, synthetic, requestOp,optionsOp,resultsOp,purchaseReady,productFinder} from './app-actions.js';

// Words that only these pages use. The app adds them to its own when it loads this file.
export {default as words} from './app-sales-text.js';

const validTime = value => typeof value==='string' && /T.*(Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const report = body => Array.isArray(body?.rows) && typeof body.complete==='boolean' && validTime(body.as_of);
const decimal = value => value.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');

// New request clears the completed attempt, not other sites' unsent work.
// No picker, permission, receipt or idempotency data survives the reset.
export function nextPurchaseDraft(state) {
  const drafts=new Map(state.drafts);
  drafts.delete(state.site);
  return {tenant:state.tenant,lines:[{}],drafts};
}

// A write can finish after navigation. Only the affected readback can be stale.
export function invalidatePurchaseResults(cache,tenant,site) {
  for (const [key,entry] of cache)
    if (entry.list && entry.tenant===tenant && entry.site===site) cache.delete(key);
}

// Keep tenant and workspace on the transport. The business filter never
// substitutes a business or site identifier for a workspace scope.
export function purchaseScope(route,input) {
  return route.business ? {...input,business_id:route.business} : input;
}

// The same confirmed request can be retried from either the Owner or
// business route after a lost reply. Keep one canonical attempt identity.
export function purchasePayload(route,target,input) {
  if (!target?.business_id || target.can_request!==true ||
      (route.business && route.business!==target.business_id) ||
      (route.site && route.site!==target.site_id)) return null;
  return {...input,business_id:target.business_id,entity_id:target.entity_id,site_id:target.site_id};
}

// Keep one server page. The next cursor must be the last visible request,
// never a page offset or a caller-supplied route parameter.
export function historyCursor(body,after,receipt,trail=[]) {
  const ids=body.rows.map(row=>row.purchase_request_id);
  const next=body.next_after_request_id;
  // The first request never uses an offset. A missing boundary on an
  // incomplete first page must not look like the end of history.
  const anchors=new Set(trail);
  if (after) anchors.add(after);
  if ((body.page!==undefined && body.page!==(after?null:0)) || (!after && !body.complete && next==null) ||
      ids.length>200 || new Set(ids).size!==ids.length || (after && !ids.length) || ids.some(id=>anchors.has(id)) ||
      (next!=null && (!next || next!==ids.at(-1) || body.complete)) ||
      (receipt && (!body.complete || next!=null || ids.some(id=>id!==receipt)))) throw Error();
  return next ?? null;
}

// Each response is a separate server decision. A site and its items can be
// on different pages. Never grant a write from a truncated or looping list.
export async function purchaseOptions(fetchPage,signal) {
  const rows=[];
  let as_of;
  for (let page=0;page<50;page++) {
    if (signal?.aborted) throw Error();
    const body=await fetchPage(page?{page}:{});
    if (signal?.aborted || !report(body) || body.page!==page ||
        body.complete!==(page===0 && body.next_page===null) || body.rows.length>400) throw Error();
    as_of ??= body.as_of;
    rows.push(...body.rows);
    if (body.next_page===null) return {rows,as_of,complete:true};
    if (body.next_page!==page+1 || !body.rows.length) throw Error();
  }
  throw Error();
}

// Use only the server's scoped write decision, never the presence of a readable site.
export function currentPurchaseSelection(body,site,goods,lines) {
  if (!report(body) || !body.complete || site?.can_request!==true || !lines.length) return false;
  const matches=body.rows.filter(row=>row?.kind==='SITE' && row.site_id===site.site_id);
  if (matches.length!==1 || matches[0].can_request!==true || matches[0].business_id!==site.business_id ||
      matches[0].entity_id!==site.entity_id || matches[0].site_label!==site.site_label) return false;
  return lines.every(line=>{
    const before=goods.find(g=>g.item_id===line.item_id && g.uom_id===line.uom_id);
    const items=body.rows.filter(row=>row?.kind==='ITEM' && row.item_id===line.item_id);
    return before && items.length===1 && ['uom_id','unit','item_label','precision'].every(k=>items[0][k]===before[k]);
  });
}

export function purchasePage(ctx) {
  const {el,t,info,num,ws,r,bar,place,catalog,marker,read,post,current,draw,chip,asOfRow,uuid,
    unitName,validRequestQuantity,latinDigits,dhakaInstant,stamp,attempts,groups,options,cache}=ctx;
  // Items and sites carry names typed by people (Oil_5L, WH-1). Show and store them as typed:
  // the app's displayName drops such names as technical codes, and a stored line is append-only.
  const displayName=name=>typeof name==='string' && name.trim() ? name : t('ap.task');
  const key=[ws.tenant_id,ws.scope_id,r.business,r.site,r.op].join('/');
  const previous=cache.get(key);
  // Keep only this form's editable draft on re-entry. Picker and readback data
  // must be acquired again. Never create another attempt during a pending send.
  const stale=previous?.signal?.aborted && !previous.busy;
  const state=stale && previous.done
    ? {...previous,at:null,loading:false,error:null,rows:null}
    : stale
    ? {lines:previous.lines,when:previous.when,reason:previous.reason,site:previous.site,
       tenant:ws.tenant_id,list:previous.list,drafts:previous.drafts}
    : previous ?? {lines:[{}],tenant:ws.tenant_id,list:r.op!==requestOp};
  state.signal=ctx.signal;
  cache.set(key,state);
  const active=()=>current() && cache.get(key)===state;
  const writing=r.op===requestOp;
  const permitted=()=>synthetic(marker,ws) && purchaseReady(catalog);
  const button=(name,onclick)=>el('button',{type:'button',className:'ap-button',text:t(name),onclick});
  const wrap=(...children)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-purchase'},el('strong',{text:place}),...children)))];
  if (options.languagePicker) bar.append(options.languagePicker());
  if (!synthetic(marker,ws) || ![optionsOp,resultsOp].every(op=>catalog?.ops?.[op]?.kind==='read' &&
      catalog.ops[op].outcome==='SUPPORTED') || (writing && !permitted())) return wrap(chip('BUILT'),t('ap.buyOff'));
  const site=()=>state.places?.find(x=>x.site_id===state.site);
  const writable=()=>site()?.can_request===true;
  const loadOptions=()=>purchaseOptions(input=>read(ws,optionsOp,purchaseScope(r,input),undefined,ctx.signal),ctx.signal);
  const refresh=async()=>{
    if (!active() || state.loading || state.busy) return;
    state.loading=true;
    state.error=null;
    try {
      const result=(state.done && site()) || (!writing && site());
      const receipt=state.done ? state.receipt.purchase_request_id : null;
      const selector=receipt ? {purchase_request_id:receipt} : state.after ? {after_request_id:state.after} : {};
      const body=result ? await read(ws,resultsOp,purchaseScope(r,{site_id:state.site,...selector}),undefined,ctx.signal)
        : await loadOptions();
      if (!active() || ctx.signal?.aborted) { state.loading=false; return; }
      if (!report(body)) throw Error();
      state.at=new Date(body.as_of);
      state.partial=!body.complete;
      if (result) {
        const rows=body.rows.filter(row=>row?.site_id===state.site && row.business_id===site().business_id &&
          uuid.test(row.purchase_request_id) && row.state==='REQUESTED' && row.complete===true && validTime(row.needed_at) &&
          Array.isArray(row.lines) && row.lines.length && row.lines.every((line,i)=>line?.line_no===i+1 &&
            uuid.test(line.item_id) && uuid.test(line.uom_id) && typeof line.quantity==='string' &&
            validRequestQuantity(decimal(line.quantity))));
        if (rows.length!==body.rows.length) throw Error();
        state.next=historyCursor(body,state.after,receipt,state.trail);
        state.offset=state.fromEnd && rows.length ? Math.floor((rows.length-1)/20)*20 : 0;
        state.fromEnd=false;
        state.rows=rows;
      } else {
        state.places=body.rows.filter(x=>x?.kind==='SITE' && uuid.test(x.site_id) && uuid.test(x.entity_id) &&
          uuid.test(x.business_id) && (!r.business || x.business_id===r.business) && (!r.site || x.site_id===r.site));
        state.goods=body.rows.filter(x=>x?.kind==='ITEM' && uuid.test(x.item_id) && uuid.test(x.uom_id) &&
          Number.isInteger(x.precision) && x.precision>=0 && unitName(x.unit));
        if (new Set(state.places.map(x=>x.site_id)).size!==state.places.length ||
            new Set(state.goods.map(x=>x.item_id)).size!==state.goods.length) throw Error();
        if (writing && r.site && !state.site && state.places.length===1) state.site=state.places[0].site_id;
        // Re-entry discarded the old permission and history. Reopen a retained
        // selection only when the fresh scoped options still contain it.
        if (!writing && state.site) {
          if (!site()) state.site=null;
          else {
            state.loading=false;
            return refresh();
          }
        }
      }
    } catch (e) {
      state.rows=null;
      state.error=[401,403].includes(e?.failure?.failed)?'ap.denied':'ws.err.unavailable';
    }
    state.loading=false;
    if (active()) draw();
  };
  const reload=()=>{ void refresh(); draw(); };
  if (!state.at && !state.error && !state.loading) void refresh();
  if (state.busy || state.loading || state.checking) return wrap(el('p',{role:'status',text:t('ap.loading')}));
  const proof=state.done && state.error!=='ap.denied' ? info([state.receipt.purchase_request_id,state.receipt.command_receipt_id].join(' · ')) : null;
  // Keep only cursor IDs across server pages. Read the page again on back.
  const goToPage=(trail,fromEnd=false)=>{
    if (!active() || state.loading || state.done) return;
    state.trail=trail;
    state.after=trail.at(-1);
    state.fromEnd=fromEnd;
    state.rows=null;
    state.next=null;
    reload();
  };
  if (state.error) return wrap(state.done?t('ap.buyWait'):null,proof,
    el('p',{role:'alert',text:t(state.error)}),button('ap.retry',reload),
    state.after ? button('ap.buy.latest',()=>goToPage([])) : null);
  const head=[asOfRow(state.at,state.after?()=>goToPage([]):reload),
    state.partial && !state.after && !state.next ? el('p',{text:t('ap.list.bound')}) : null];
  const again=button(writing?'ap.buyNew':'ap.site',()=>{
    if (writing) cache.set(key,nextPurchaseDraft(state));
    else cache.delete(key);
    draw();
  });
  if (state.rows) {
    const matches=state.done ? state.rows.filter(row=>row.purchase_request_id===state.receipt.purchase_request_id &&
      Date.parse(row.needed_at)===Date.parse(state.input.needed_at) && row.lines.length===state.input.lines.length &&
      row.lines.every((line,i)=>{
        const sent=state.input.lines[i];
        return line.item_id===sent.item_id && line.uom_id===sent.uom_id && decimal(line.quantity)===sent.qty;
      })) : state.rows;
    if (state.done && matches.length!==1) return wrap(...head,t('ap.buyWait'),proof);
    const offset=state.offset;
    const cards=matches.slice(offset,offset+20).map(row=>el('article',{className:'ap-card ap-buy-result'},
      el('strong',{text:t('ap.buyRequested')+' · '+displayName(row.site_label)}),
      el('span',{text:t('ws.field.needed_at')+' · '+stamp(row.needed_at)+' · '+t('ap.dhaka')}),
      row.lines.map(line=>el('p',{text:displayName(line.item_label)+' · '+ctx.digits(decimal(line.quantity))+' '+unitName(line.unit)})),
      info(row.purchase_request_id)));
    if (state.done) return wrap(...head,...cards,proof,again);
    const trail=state.trail ?? [];
    const move=direction=>{
      if (!active() || state.loading) return;
      const start=offset+direction*20;
      if (start<0) goToPage(trail.slice(0,-1),true);
      else if (start>=matches.length) goToPage([...trail,state.next]);
      else { state.offset=start; draw(); }
    };
    const newer=offset>0 || trail.length;
    const older=offset+20<matches.length || state.next;
    const pager=(newer || older) ? el('div',{className:'ap-buy-pager'},
      newer?button('ap.buy.newer',()=>move(-1)):null,
      older?button('ap.buy.older',()=>move(1)):null) : null;
    if (pager) queueMicrotask(()=>{
      if (active() && pager.isConnected) {
        pager.tabIndex=-1;
        pager.focus({preventScroll:true});
      }
    });
    return wrap(...head,pager,...cards,cards.length?null:t('ap.empty'),
      newer?button('ap.buy.latest',()=>goToPage([])):null,again);
  }
  const field=(key,label,input)=>el('div',{className:'ap-field'},
    el('div',{className:'ap-field-title'},el('label',{for:key,text:label}),info(label+' · '+key)),input);
  const select=(id,rows,selected,value,title,change)=>el('select',{id,required:true,onchange:e=>change(e.target.value)},
    el('option',{value:'',text:t('ap.choose')}),rows.map((row,i)=>el('option',{value:value(row),
      selected:selected===value(row),text:num(i+1)+' · '+title(row)})));
  if (!state.places.length || (writing && !state.goods.length)) return wrap(...head,t('ap.empty'));
  const location=field('site_id',t('ap.site'),select('site_id',state.places,state.site,x=>x.site_id,
    x=>displayName(x.site_label),id=>{
      if (!writing) {
        state.site=id;
        if (id) reload();
        return;
      }
      if (id===state.site) return;
      const drafts=state.drafts ??= new Map();
      if (state.site) drafts.set(state.site,{lines:state.lines,when:state.when,reason:state.reason});
      Object.assign(state,{site:id,refused:null,lines:[{}],when:'',reason:''},drafts.get(id));
      draw();
    }));
  if (!writing) return wrap(...head,location);
  if (!state.site) return wrap(...head,el('form',{className:'ap-form',onsubmit:e=>e.preventDefault()},location));
  if (!writable()) return wrap(...head,location,
    chip(site()?.can_request===false?'READ_ONLY':'VERIFICATION_FAILED'),
    el('p',{role:'alert',text:t(!site()?'ap.buy.omitted':site().can_request===false?'ap.noMasterWrite':'ap.mstate.VERIFICATION_FAILED')}));

  if (!groups) return wrap(chip('VERIFICATION_FAILED'),t('ws.err.unavailable'));
  const boxes=groups.map(k=>el('fieldset',{},el('legend',{text:t('ux.formGroup.'+k)})));
  boxes[0].append(location);
  const needed=el('input',{type:'datetime-local',id:'needed_at',required:true,value:state.when??'',
    oninput:e=>{state.when=e.target.value;}});
  const reason=el('textarea',{id:'reason',required:true,maxlength:4000,text:state.reason??'',
    oninput:e=>{state.reason=e.target.value;}});
  boxes[1].append(field('needed_at',t('ws.field.needed_at')+' · '+t('ap.dhaka'),needed),
    field('reason',t('ws.field.reason'),reason));
  const product=line=>state.goods.find(x=>x.item_id===line.item && x.uom_id===line.unit);
  state.lines.forEach((line,i)=>{
    const prefix='line-'+i+'-';
    const description=el('textarea',{id:prefix+'description',required:true,maxlength:1000,text:line.description??'',
      oninput:e=>{line.description=e.target.value;}});
    const item=select(prefix+'item',state.goods,product(line)?.item_id,x=>x.item_id,
      x=>displayName(x.item_label)+' · '+unitName(x.unit),id=>{
        const selected=state.goods.find(x=>x.item_id===id);
        line.item=id;
        line.unit=selected?.uom_id;
        description.value=line.description=selected?.item_label?.trim()?selected.item_label:'';
      });
    const qty=el('input',{id:prefix+'qty',type:'text',required:true,inputmode:'decimal',value:ctx.digits(line.qty??''),
      oninput:e=>{
        const input=e.target,cursor=input.selectionStart;
        line.qty=latinDigits(input.value);
        input.value=ctx.digits(line.qty);
        input.setSelectionRange(cursor,cursor);
      }});
    boxes[1].append(el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ws.field.item_id')+' '+num(i+1)}),
      field(prefix+'item',t('ws.field.item_id'),item),productFinder(ctx,item,qty),field(prefix+'qty',t('ws.field.qty'),qty),
      field(prefix+'description',t('ws.field.description'),description),
      state.lines.length>1?button('ap.removeItem',()=>{state.lines.splice(i,1);draw();}):null));
  });
  if (state.lines.length<1000) boxes[1].append(button('ap.addItem',()=>{state.lines.push({});draw();}));
  const warning=el('p',{role:'alert',text:state.refused?t(state.refused):''});
  // The summary is a local review of entered lines. Only an explicit, fresh
  // confirmation may invoke the native command. Never infer a supplier.
  const submit=el('button',{className:'ap-button',type:'submit',text:t('ap.buy.review'),disabled:options.offline?.()});
  const form=el('form',{className:'ap-form'},boxes.filter(x=>x.children.length>1),warning,submit);
  const sync=()=>{
    const denied=!writable();
    submit.disabled=!!options.offline?.() || !!denied;
    warning.textContent=denied?t('ap.noMasterWrite'):options.offline?.()?t('ws.offline'):state.refused?t(state.refused):'';
  };
  sync();
  form.addEventListener('connectivity',sync);
  const payload=()=>{
    const target=site(), when=dhakaInstant(needed.value);
    const fail=(key,node,params)=>{
      warning.textContent=t(key,params);
      node.focus();
      node.setAttribute('aria-invalid','true');
      node.addEventListener('input',()=>node.removeAttribute('aria-invalid'),{once:true});
      return null;
    };
    if (!target || !writable()) return fail('ap.choose',location.querySelector('select'));
    if (!when || when<=state.at) return fail('ap.buy.when',needed);
    if (!reason.value.trim()) return fail('ws.err.invalid_request',reason);
    const lines=[];
    for (const [i,line] of state.lines.entries()) {
      const item=product(line);
      const control=key=>form.querySelector('#line-'+i+'-'+key);
      if (!item) return fail('ap.choose',control('item'));
      if (!line.description?.trim()) return fail('ap.descRule',control('description'));
      if (!validRequestQuantity(line.qty)) return fail('ap.qtyRule',control('qty'));
      if (!validRequestQuantity(line.qty,item.precision)) return fail('ap.unitScale',control('qty'),{n:item.precision});
      lines.push({line_no:i+1,item_id:item.item_id,uom_id:item.uom_id,qty:line.qty,description:line.description.trim()});
    }
    return purchasePayload(r,target,{reason:reason.value.trim(),needed_at:when.toISOString(),lines});
  };
  const canSend=()=>active() && permitted() && !ctx.signal?.aborted && !state.loading && !state.checking && !state.busy && !state.done && !options.offline?.();
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if (!canSend() || !form.isConnected) return;
    const input=payload();
    if (!input) return;
    state.review=JSON.stringify(input);
    draw();
  });
  if (!state.review) return wrap(...head,form);
  const input=payload();
  if (!input || JSON.stringify(input)!==state.review) {
    delete state.review;
    return wrap(...head,form);
  }
  const back=button('ap.buy.change',()=>{delete state.review;draw();});
  const send=button('ap.buy.send',async()=>{
    if (!canSend() || !writable() || !send.isConnected || send.disabled) return;
    send.disabled=true;
    delete state.review;
    state.checking=true;
    draw();
    let fresh;
    try { fresh=await loadOptions(); }
    catch (error) { state.error=error?.failure?.failed===403?'ap.denied':'ws.err.unavailable'; }
    state.checking=false;
    if (!active() || ctx.signal?.aborted) return;
    if (!canSend() || !currentPurchaseSelection(fresh,site(),state.goods,input.lines)) {
      state.error ??= options.offline?.()?'ws.offline':'ap.buy.recheck';
      draw();
      return;
    }
    const pending=sendAttempt(state,post,requestOp,ws,input,attempts);
    draw();
    const reply=await pending;
    if (state.done && state.result==='ap.saved') {
      state.receipt=reply.body.receipt;
      state.at=null;
      state.lines=[];
      state.input={needed_at:input.needed_at,lines:input.lines.map(({item_id,uom_id,qty})=>({item_id,uom_id,qty}))};
      delete state.reason;
      state.drafts?.delete(input.site_id);
      invalidatePurchaseResults(cache,ws.tenant_id,input.site_id);
    } else {
      state.done=false;
      if ([401,403].includes(reply?.status)) state.error='ap.denied';
      state.refused=reply?.status===403?'ap.denied':reply?.status===422?'ws.err.invalid_request':'ws.err.unavailable';
    }
    if (active() || (state.done && ctx.purchaseOpen())) draw();
  });
  send.classList.add('ap-buy-send');
  const review=el('section',{className:'ap-card ap-demand-review',tabindex:'-1'},
    el('h3',{text:t('ap.buy.review')}),
    el('strong',{text:displayName(site().site_label)}),
    el('span',{text:stamp(input.needed_at)+' · '+t('ap.dhaka')}),
    el('p',{text:input.reason}),
    state.lines.map((line,i)=>el('div',{className:'ap-buy-summary'},
      el('strong',{text:num(i+1)+' · '+displayName(product(line).item_label)}),
      el('span',{text:ctx.digits(line.qty)+' '+unitName(product(line).unit)}),
      el('small',{text:line.description}))),
    el('p',{className:'ap-note',text:t('ap.buy.scope')}),warning,back,send);
  review.addEventListener('connectivity',()=>{
    send.disabled=!!options.offline?.();
    warning.textContent=send.disabled?t('ws.offline'):'';
  });
  send.disabled=!!options.offline?.();
  queueMicrotask(()=>{ if (review.isConnected) review.focus(); });
  return wrap(review);
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Slice 1 (H-21.32): opening stock (B12), account roles (O23), purchase order (B17), goods receipt (B18, S07), reversal (B30), supplier bill (B19),
// bank account and payment (B41), the use of an advance (B21), goods bought at the market (B17, S07), goods used (S10), waste (B27, S10) and counts (S11, B24).
// The server decides everything. A page shows what the server read, keeps the unsent draft, and sends exactly what the person confirmed.

// What a refusal means for the person who reads it. The server's own key stays behind the info button.
const REFUSALS={
  approval:'SUPPLIER_RETURN_APPROVAL_HELD TRANSFORM_APPROVAL_HELD YIELD_APPROVAL_HELD YIELD_REVERSAL_APPROVAL_HELD WORK_ORDER_CANCELLATION_NEEDS_REVIEW work_order_cancellation_review_unknown TRANSFER_SETTLEMENT_APPROVAL_HELD APPROVAL_INVALID DISPOSITION_APPROVAL_HELD COUNT_APPROVAL_HELD DIRECT_PURCHASE_NEEDS_APPROVAL APPROVAL_REQUIRED ACCOUNT_ROLE_CHANGE_NEEDS_REVIEW account_role_review_unknown bank_account_review_unknown BANK_ACCOUNT_NEEDS_REVIEW review_not_an_approval opening_review_invalid stock_reversal_review_invalid',
  billPrice:'supplier_invoice_price_mismatch INVOICE_PRICE_VARIANCE_HELD',
  billQty:'supplier_invoice_allocation_mismatch supplier_invoice_over_ordered',
  billLimit:'supplier_invoice_over_limit',
  billLike:'supplier_invoice_number_similar',
  billTwice:'supplier_invoice_duplicate',
  billDate:'supplier_invoice_date_in_future supplier_invoice_posted_before_receipt',
  billGoods:'supplier_invoice_over_allocated supplier_invoice_receipt_reversed supplier_invoice_receipt_returned supplier_invoice_receipt_condition supplier_invoice_po_state',
  billOnce:'INVOICE_PAYABLE_SPLIT_HELD supplier_invoice_scope_mismatch',
  billFix:'INVOICE_RELEASE_HELD INVOICE_STILL_HELD supplier_invoice_confirmation_mismatch INVOICE_REQUEST_NOT_KEPT',
  billOwn:'invoice_resolution_needs_another_person',
  bankName:'bank_account_alias_exists',
  payTwice:'supplier_payment_reversal_bank_reference_used expense_reversal_bank_reference_used supplier_payment_duplicate_reference expense_bank_reference_used',
  payEarly:'supplier_payment_before_bill PAYMENT_BEFORE_BILL_HELD',
  payShop:'PAYMENT_ADVANCE_SITE_HELD ADVANCE_OTHER_SHOP_HELD',
  payAbove:'supplier_payment_over_allocated supplier_payment_exceeds_tender allocate_open_item_above_advance allocate_open_item_above_bill open_item_allocation_exceeds_tender',
  payPaper:'supplier_payment_reversal_bank_evidence_mismatch supplier_payment_reversal_bank_evidence_unknown supplier_payment_reversal_evidence_not_of_payment expense_reversal_bank_evidence_mismatch expense_reversal_bank_evidence_unknown supplier_payment_evidence_mismatch supplier_payment_evidence_unknown expense_bank_evidence_mismatch expense_bank_evidence_unknown',
  tookPart:'cash_payment_same_person expense_same_person payment_same_person expense_reversal_same_person expense_reclassification_same_person',
  // The same words as the list of costs uses for one that cannot be taken back (BACK_WHY).
  backBank:'EXPENSE_BANK_REVERSAL_HELD',
  backPaid:'expense_reversal_is_paid',
  backMoved:'expense_reversal_moved EXPENSE_BANK_REVERSAL_MOVED',
  backBefore:'expense_reversal_before_move EXPENSE_BANK_REVERSAL_BEFORE_MOVE',
  moveSame:'expense_reclassification_same_account',
  moveClosed:'expense_reclassification_old_account_inactive expense_reclassification_account_invalid',
  backDrawer:'supplier_payment_reversal_custodian_unknown supplier_payment_reversal_no_shift supplier_payment_reversal_shift_state supplier_payment_reversal_cash_account expense_reversal_custodian_unknown expense_reversal_no_shift expense_reversal_shift_state expense_reversal_cash_account expense_reversal_drawer_shop',
  backChanged:'expense_reversal_other_drawer',
  // NOT_FREE, USED_LATER and PAYMENT_CHANGED are the words of the list of payments; the others are what the command answers.
  backOnBills:'NOT_FREE supplier_payment_reversal_not_free',
  backUsed:'USED_LATER',
  backParts:'PAYMENT_CHANGED',
  backShut:'SUPPLIER_PAYMENT_DRAWER_CLOSED',
  backOlder:'SUPPLIER_PAYMENT_BACK_BEFORE_ADVANCE',
  cashShort:'cash_payment_not_enough_cash expense_not_enough_cash',
  drawer:'cash_payment_no_shift cash_payment_shift_state cash_payment_custodian_unknown expense_no_shift expense_shift_state expense_custodian_unknown',
  drawerTime:'cash_payment_before_last_event expense_before_last_event',
  handTwice:'cash_payment_already_recorded cash_payment_voucher_used',
  drawerOpen:'site_cash_drawer_running',
  noValue:'STOCK_ZERO_VALUE_HELD',
  usedSince:'STOCK_REVERSAL_REVALUE_HELD',
  period:'journal_period_not_open supplier_payment_reversal_period_closed expense_reclassification_period_closed expense_period_closed expense_reversal_period_closed',
  voucher:'expense_evidence_mismatch expense_evidence_unknown',
  self:'opening_stager_cannot_approve opening_stager_cannot_review',
  offChanged:'ADVANCE_ACCOUNT_CHANGED',
  offHeld:'SUPPLIER_CREDIT_REVERSAL_HELD PAYMENT_PARTIAL_REVERSAL_HELD ADVANCE_USE_REVERSAL_HELD CUSTOMER_CASH_REVERSAL_HELD PAYMENT_TENDER_LINE_HELD allocation_reversal_amount_not_enforceable allocation_reversal_of_reversal',
  done:'supplier_credit_already_reversed supplier_payment_reversal_already allocation_reversal_already_reversed transfer_already_dispatched expense_reclassification_taken_back expense_reversal_already opening_batch_already_posted stock_movement_already_reversed request_already_adopted receipt_note_already_used receipt_note_no_already_recorded invoice_match_already_resolved direct_purchase_note_already_used count_discrepancy_already_adjusted count_already_recorded_for_moment expense_voucher_used invoice_match_not_held evidence_intent_already_consumed',
  sheet:'stock_sheet_of_another_site yield_reversal_evidence_unknown stock_sheet_already_used stock_sheet_no_already_recorded stock_sheet_unknown stock_sheet_of_another_kind',
  short:'stock_negative_not_allowed NEGATIVE_STOCK_HELD',
  expiredLeft:'stock_only_expired_left stock_lot_expired',
  costPaused:'expense_shop_paused',
  // A person said the amount of the first two. For the others the server took it from the books.
  worth:'DISPOSITION_ABOVE_APPROVAL_HELD COUNT_ABOVE_APPROVAL_HELD',
  worthNow:'TRANSFORM_ABOVE_APPROVAL_HELD YIELD_ABOVE_APPROVAL_HELD YIELD_REVERSAL_ABOVE_APPROVAL_HELD TRANSFER_ABOVE_APPROVAL_HELD',
  moved:'COUNT_STOCK_MOVED',
  surplus:'COUNT_SURPLUS_NO_AVERAGE COUNT_SURPLUS_ZERO_VALUE',
  nameUsed:'account_name_in_use',
  nameText:'account_name_not_readable',
  nameSame:'account_name_unchanged',
  recipeOff:'PRODUCTION_CAPABILITY_HELD MANUFACTURE_CAPABILITY_HELD',
  goodsFixed:'CLASS_CHANGE_HELD COST_SCOPE_CHANGE_HELD TRACKING_CHANGE_HELD',
  goodsUnit:'item_profile_unit_without_conversion',
  unitTwice:'unit_code_exists',
  unitRule:'publish_unit_request_invalid unit_dimension_unknown',
  makeEnded:'work_order_completed work_order_cancelled yield_already_reversed',
  makeRecipe:'work_order_recipe_not_in_force work_order_recipe_unknown work_order_recipe_of_another_item',
  makeGoods:'work_order_output_not_made_here INPUT_NOT_IN_RECIPE_HELD YIELD_OTHER_GOODS_HELD',
  makeStart:'work_order_start_out_of_range',
  makeNothingIn:'YIELD_WITHOUT_COST_HELD',
  makeStillIn:'work_order_has_materials',
  makeHandled:'yield_approved_by_a_handler yield_reversal_approved_by_its_writer',
  beforeOrder:'consume_before_the_order yield_before_its_materials',
  beforeTaken:'input_return_before_its_issue',
  backMuch:'input_return_more_than_taken',
  sentIt:'transfer_received_by_its_sender',
  handled:'transfer_settled_by_a_handler',
  tookIn:'transfer_already_received',
  onWay:'transfer_more_than_on_the_way',
  notYet:'transfer_not_received_yet',
  beforeSent:'transfer_before_it_was_sent transfer_before_its_receipt',
  business:'TRANSFER_BETWEEN_BUSINESSES_HELD transfer_destination_unknown',
  counter:'count_adjustment_by_the_counter count_adjustment_approved_by_the_counter',
  slipTotal:'direct_purchase_total_differs_from_note',
  slipTwice:'direct_purchase_note_no_already_recorded',
  slipOther:'direct_purchase_note_names_another_supplier direct_purchase_note_is_a_delivery_note direct_purchase_note_unknown',
  account:'supplier_payment_reversal_account_invalid stock_account_invalid opening_account_unknown opening_offset_not_equity ACCOUNT_ROLE_UNASSIGNED ACCOUNT_ROLE_ACCOUNT_NOT_ACTIVE account_role_account_not_active supplier_invoice_account_invalid supplier_payment_account_invalid expense_credit_account_invalid expense_reversal_account_invalid',
  method:'TRANSFORM_VALUATION_HELD TRANSFORM_VALUATION_AMBIGUOUS YIELD_METHOD_HELD YIELD_METHOD_AMBIGUOUS TRANSFER_VALUATION_HELD TRANSFER_VALUATION_AMBIGUOUS OPENING_METHOD_NOT_REGISTERED OPENING_METHOD_AMBIGUOUS RECEIPT_METHOD_HELD RECEIPT_METHOD_AMBIGUOUS',
  profile:'ITEM_PROFILE_MISSING ITEM_PROFILE_SUSPENDED purchase_item_not_bought_here receipt_item_not_bought_here RECEIPT_NOT_STOCK_HELD opening_row_not_stock stock_item_not_stockable',
  unit:'purchase_unit_unknown purchase_unit_without_conversion receipt_unit_unknown receipt_unit_without_conversion receipt_conversion_inexact RECEIPT_ORDER_UNIT_HELD opening_unit_unknown supplier_invoice_conversion_missing supplier_invoice_conversion_inexact INVOICE_CONVERSION_REVISION_HELD stock_unit_unknown stock_conversion_missing stock_conversion_inexact',
  precision:'supplier_credit_qty_inexact stock_qty_precision purchase_qty_precision receipt_qty_precision opening_qty_precision',
  rounding:'SUPPLIER_CREDIT_ZERO_VALUE_HELD SUPPLIER_RETURN_ZERO_VALUE_HELD TRANSFORM_ZERO_VALUE_HELD INPUT_RETURN_ZERO_VALUE_HELD YIELD_ZERO_VALUE_HELD PURCHASE_ROUNDING_HELD RECEIPT_ROUNDING_HELD INVOICE_ROUNDING_HELD TRANSFER_ZERO_VALUE_HELD',
  goods:'PURCHASE_FREE_GOODS_HELD PURCHASE_SERVICE_HELD purchase_item_unknown opening_item_unknown',
  currency:'SUPPLIER_CREDIT_FX_HELD PURCHASE_CURRENCY_HELD account_role_account_currency INVOICE_FX_HELD BANK_ACCOUNT_CURRENCY_HELD PAYMENT_FX_HELD EXPENSE_CURRENCY_HELD',
  supplier:'purchase_supplier_not_active purchase_supplier_unknown',
  limit:'purchase_limit_below_total purchase_limit_not_enforceable receipt_total_not_enforceable opening_total_not_enforceable',
  above:'RECEIPT_ABOVE_ORDER_HELD',
  counted:'RECEIPT_BEFORE_COUNT_HELD',
  beforeCount:'STOCK_BEFORE_COUNT_HELD',
  goodsBilled:'INVOICED_RECEIPT_REVERSAL_HELD',
  goodsSent:'RETURNED_RECEIPT_REVERSAL_HELD',
  goodsCredited:'CREDITED_RETURN_REVERSAL_HELD',
  creditMuch:'supplier_credit_over_returned',
  creditTwice:'supplier_credit_duplicate',
  creditAlike:'SUPPLIER_CREDIT_NUMBER_SIMILAR_HELD',
  creditAmount:'SUPPLIER_CREDIT_AMOUNT_HELD',
  creditDate:'supplier_credit_date_invalid',
  creditAnew:'CREDIT_CHANGED',
  creditUsed:'SUPPLIER_CREDIT_USED_HELD supplier_credit_reversal_rest_used',
  sentMuch:'supplier_return_over_received',
  sentAnew:'RETURN_CHANGED',
  sentLot:'supplier_return_lot_mismatch',
  earlierMonth:'STOCK_BACKDATED_HELD',
  voterLeft:'approval_reviewer_no_longer_authorized',
  lotNeeded:'made_lot_required STOCK_LOT_REQUIRED stock_lot_required receipt_lot_required',
  lotFresh:'disposition_lot_not_expired',
  lotDate:'made_expiry_required made_lot_other_expiry receipt_expiry_required receipt_lot_other_expiry',
  lotExpired:'receipt_lot_expired',
  lotSame:'lot_expiry_nothing_to_change',
  lotMust:'lot_expiry_required',
  lotNone:'receipt_lot_not_tracked',
  zone:'BUSINESS_TIMEZONE_HELD',
  makeLotOld:'made_lot_expired',
  makeLotSelf:'made_lot_of_itself',
  note:'receipt_note_names_another_order receipt_note_unknown evidence_intent_digest_mismatch',
  future:'transform_date_in_future consume_date_in_future input_return_date_in_future yield_date_in_future transfer_date_in_future issue_date_in_future count_moment_in_future receipt_date_in_future direct_purchase_date_in_future supplier_payment_in_future expense_in_future',
  place:'transform_business_not_of_entity work_order_site_not_active stock_location_unknown stock_site_not_active stock_business_not_of_entity direct_purchase_site_without_entity receipt_location_unknown receipt_site_not_active receipt_site_not_of_order_entity opening_location_unknown opening_site_not_active opening_site_unknown expense_site_unknown supplier_payment_site_unknown supplier_payment_site_closed stock_location_is_a_safe',
  row:'opening_row_incomplete opening_row_amount_invalid opening_batch_not_validated opening_batch_empty',
  first:'opening_stock_not_first',
  kind:'expense_reclassification_account_has_role expense_account_invalid expense_account_has_role account_role_account_has_expenses account_role_account_kind account_role_account_has_another_role account_role_account_is_a_bank bank_account_ledger_account_in_use bank_account_ledger_account_invalid bank_account_ledger_account_not_active bank_account_ledger_account_taken',
  makeNoApproval:'yield_needs_no_approval',
  changeSum:'transform_quantities_do_not_balance',
  changeGoods:'transform_output_not_made_here transform_loss_of_other_goods',
  changeSame:'transform_changes_nothing',
  changeYoung:'transform_makes_goods_younger',
  changeRule:'transform_method_unknown transform_method_not_in_force',
  changeUnits:'TRANSFORM_UNITS_HELD',
  changeBig:'TRANSFORM_TRACE_TOO_LARGE_HELD',
  changed:'supplier_credit_return_unknown supplier_credit_bill_unknown supplier_credit_bill_mismatch supplier_credit_evidence_unknown supplier_credit_evidence_mismatch supplier_credit_confirmation_mismatch supplier_credit_line_unknown supplier_credit_return_reversed supplier_credit_line_not_billed supplier_credit_bill_line_required supplier_credit_line_repeated supplier_return_receipt_unknown supplier_return_line_unknown supplier_return_line_reversed supplier_return_line_not_in_stock transformation_unknown chart_revision_not_next chart_definition_version_already_registered lot_expiry_changed_meanwhile recipe_revision_conflict recipe_review_unknown item_profile_revision_conflict item_profile_already_suspended item_profile_nothing_to_suspend work_order_unknown yield_unknown input_return_issue_unknown input_return_line_unknown account_name_revision_conflict transfer_unknown transfer_line_unknown expense_reclassification_unknown expense_reversal_unknown stock_item_unknown stock_account_unknown count_account_unknown count_unknown count_discrepancy_unknown account_role_revision_conflict purchase_order_busy REPORT_CHANGED invoice_match_unknown supplier_payment_bank_account_state expense_unknown expense_party_unknown expense_bank_account_unknown supplier_payment_open_item_unknown supplier_payment_bank_account_unknown supplier_payment_party_not_a_supplier option_revision_conflict option_unknown option_review_unknown option_business_not_of_entity option_is_of_a_business option_is_of_the_entity',
  chartOther:'chart_revision_changes_account',
  recipeSelf:'recipe_made_of_itself recipe_too_deep',
  recipeGoods:'recipe_output_unknown recipe_output_not_made_here recipe_output_not_stocked recipe_input_not_stocked recipe_names_goods_not_stock RECIPE_UNIT_CHANGED',
  recipeMethod:'RECIPE_METHOD_NOT_REGISTERED RECIPE_METHOD_AMBIGUOUS',
  slipUsed:'purchase_slip_made_a_purchase',
  slipGone:'purchase_slip_already_withdrawn direct_purchase_note_withdrawn',
  optionValue:'option_value_invalid option_needs_a_value',
  optionSame:'option_nothing_to_change',
  optionLoose:'OPTION_CHANGE_NEEDS_REVIEW',
  time:'recipe_not_after_previous effective_time_not_live effective_time_not_after_previous_revision',
  nothing:'account_role_nothing_to_clear account_role_default_needs_account',
  source:'STOCK_REVERSAL_SOURCE_HELD RECEIPT_ORDER_BASIS_HELD RECEIPT_LEDGER_HELD stock_reversal_of_reversal',
  practice:'SYNTHETIC_CONTEXT_REQUIRED SYNTHETIC_MARKER_REQUIRED OPENING_POSTING_HELD'};
const refusalWord=new Map(Object.entries(REFUSALS).flatMap(([word,keys])=>keys.split(' ').map(key=>[key,word])));
export function refusalText(reason,has=()=>false) {
  if (refusalWord.has(reason)) return 'ap.no.'+refusalWord.get(reason);
  return ['ws.hold.','ws.reason.'].map(x=>x+reason).find(has) ?? 'ap.no.other';
}

// Exact decimals as whole numbers of 10^-18. A float would change the money a person approves.
const SCALE=18, POINT=10n**18n;
const whole=text=>{
  const [,n,f='']=/^(\d+)(?:\.(\d{1,18}))?$/.exec(text ?? '') ?? [];
  return n===undefined ? null : BigInt(n+f.padEnd(SCALE,'0'));
};
const plainNumber=value=>decimal(String(value/POINT)+'.'+String(value%POINT).padStart(SCALE,'0'));
export function orderTotal(lines) {
  let sum=0n;
  for (const {qty,unit_price} of lines) {
    const a=whole(qty), b=whole(unit_price);
    if (!a || !b || (a*b)%POINT) return null;
    sum+=a*b/POINT;
  }
  return lines.length ? plainNumber(sum) : null;
}
export const decimalSum=list=>plainNumber(list.reduce((sum,x)=>sum+whole(x),0n));
// Null when more would be taken than there is.
export const decimalLess=(from,part)=>whole(from)<whole(part) ? null : plainNumber(whole(from)-whole(part));
export const validMoney=value=>/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/.test(value ?? '') && /[1-9]/.test(value);
// A safe is a place of a shop too, but no goods go into it.
const forGoods=body=>{ if (Array.isArray(body.places)) body.places=body.places.filter(x=>x.location_kind!=='SAFE'); return body; };
// Which received goods a bill line is for, oldest first, in the unit of the order. What is left is known in the base unit only; the line with the most
// left of what came gives the size of one order unit. A bill for more than came takes all of it, and the server keeps that bill for another person.
export function billAllocations(row,receipts,qty) {
  const lines=receipts.filter(x=>x.po_line_id===row.po_line_id).map(x=>({id:x.receipt_line_id,left:whole(x.left),got:whole(x.received),same:x.base_uom_id===row.uom_id}));
  const full=lines.reduce((a,b)=>b.left*a.got>a.left*b.got ? b : a,lines[0]);
  let need=whole(qty);
  return lines.flatMap(x=>{
    const free=x.same ? x.left : x.left*full.got/full.left, take=free<need ? free : need;
    need-=take;
    return take>0n ? [{receipt_line_id:x.id,quantity:plainNumber(take),uom_id:row.uom_id}] : [];
  });
}
// An approval is asked for an amount with at most six decimals, never below the total.
export function approvalLimit(total,places=6) {
  const value=whole(total), step=10n**BigInt(18-places);
  return value===null ? null : plainNumber((value+step-1n)/step*step);
}
export const validPrice=value=>/^(0|[1-9]\d{0,19})(\.\d{1,8})?$/.test(value ?? '') && /[1-9]/.test(value);
export const validNoteNumber=value=>/^[A-Za-z0-9_.:/-]{1,160}$/.test(value ?? '');
const signed=(value,code)=>(value[0]==='-' ? '−' : '+')+code(decimalText(value.replace('-','')));
const wall=ms=>new Date(ms+6*3600000).toISOString().slice(0,16);  // Dhaka has no daylight saving
const dhakaDay=at=>Number.isFinite(Date.parse(at)) ? wall(Date.parse(at)).slice(0,10) : '';

// The account roles of the engine (K-149) and the kinds of account each one takes.
const ROLE_KINDS={INVENTORY:'ASSET',GOODS_IN_TRANSIT:'ASSET',WORK_IN_PROGRESS:'ASSET',GOODS_RECEIVED_NOT_INVOICED:'LIABILITY',COST_OF_GOODS:'EXPENSE',STOCK_WASTE:'EXPENSE',STOCK_COUNT_DIFFERENCE:'EXPENSE',
  OPENING_EQUITY:'EQUITY',SUPPLIER_PAYABLE:'LIABILITY',SUPPLIER_ADVANCE:'ASSET',CASH_OVER_SHORT:'EXPENSE INCOME',
  CASH_ON_HAND:'ASSET',OWNER_SUSPENSE:'LIABILITY',SALES_REVENUE:'INCOME',SALES_DISCOUNT:'EXPENSE INCOME',CUSTOMER_RECEIVABLE:'ASSET',CUSTOMER_ADVANCE:'LIABILITY'};
export function roleAccounts(role,accounts,rows) {
  const kinds=(ROLE_KINDS[role] ?? '').split(' ');
  const own=['INVENTORY','SUPPLIER_ADVANCE','GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OPENING_EQUITY','CASH_ON_HAND','OWNER_SUSPENSE','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE','WORK_IN_PROGRESS','GOODS_IN_TRANSIT'];
  const taken=new Set(rows.filter(x=>x.role_key!==role && (own.includes(role) || own.includes(x.role_key)))
    .flatMap(x=>[x.account_id,x.next?.account_id]).filter(Boolean));
  return accounts.filter(a=>kinds.includes(a.account_kind) && !taken.has(a.account_id));
}
// ---------------------------------------------------------------- what somebody asked an approval for (K-156)
// The document comes back exactly as it was sent, with the names behind its ids. Every part of it is shown in words. A part this page has no
// word or no name for is never dropped in silence: the page says that something is left, and the reference is behind the information button.
const SUBJECT_WORDS=Object.freeze({entity_id:'ap.desk.entity',supplier_id:'ap.desk.supplier',approved_limit:'ap.desk.limit',account_id:'ap.desk.account',
  business_id:'ap.desk.roleFor',role_key:'ap.desk.roleUse',po_id:'ap.read.purchase_orders',counted_at:'ap.desk.countedAt',movement_id:'ap.desk.whichGoods',order_id:'ap.read.sale',actual_at:'ap.desk.arrived',bought_at:'ap.desk.boughtAt',location_id:'ap.desk.store',
  condition:'ap.desk.conditionTitle',unit_price:'ap.desk.price',evidence_ids:'ap.desk.papers',evidence_id:'ap.desk.papers',note_id:'ap.desk.papers',
  party_id:'ap.desk.supplier',bank_account_id:'ap.desk.bankFrom',external_ref:'ap.desk.bankRef',open_item_id:'ap.desk.bill',tender_id:'ap.desk.kind.ADVANCE',
  account_alias:'ap.desk.bankName',masked_reference:'ap.desk.bankLast',ledger_account_id:'ap.desk.account',
  refund_id:'ap.sale.advance',original_tender_id:'ap.sale.advanceTaken',
  disposition_kind:'ap.desk.conditionTitle',settlement_kind:'ap.move.became',transfer_id:'ap.move.paper',count_id:'ap.desk.countOf',site_id:'ap.site',
  expense_account_id:'ap.cost.account',paid_from:'ap.cost.from',description:'ap.cost.what',due_date:'ap.desk.due',bank_evidence_id:'ap.desk.bankPaper',custodian_id:'ap.cost.drawerIs',
  expense_voucher_id:'ap.cost.what',lot_id:'ap.lot.goods',current_expiry_date:'ap.lot.dateNow',expiry_date:'ap.lot.dateRight',output_item_id:'ap.recipe.good',planned_yield:'ap.recipe.yield',revision:'ap.recipe.version',
  cash_shift_id:'ap.sale.drawer',count:'ap.sale.off.title',counted:'ap.sale.counted',expected:'ap.sale.expected',difference:'ap.sale.difference',
  work_order_id:'ap.make.whichOrder',yield_id:'ap.make.whichMade',method_version_id:'ap.method.rule',cost_evidence_ids:'ap.desk.papers',allocation_id:'ap.desk.bill',receipt_id:'ap.sentback.delivery',
  supplier_return_id:'ap.credit.goodsBack',original_supplier_document_id:'ap.desk.bill',supplier_credit_number:'ap.credit.number',other_credit_notes:'ap.credit.alike',supplier_credit_id:'ap.read.supplier_credits',supplier_credit_note_id:'ap.read.supplier_credits'});
// Goods that were made: the good ones and the spoiled ones are two lists, and nobody ordered them.
// The server keeps them in no order that says anything: they are read in this one.
const SUBJECT_LISTS=Object.freeze({input_lines:'ap.change.in',output_lines:'ap.make.goodQty',waste_lines:'ap.make.badQty',loss_lines:'ap.change.lost'});
// Why a cost cannot be taken back, or why an approval for it is of no use any more, as the server says it.
const BACK_WHY={BANK_DOCUMENT:'ap.no.backBank',PAID:'ap.no.backPaid',NO_DRAWER:'ap.no.backDrawer',DRAWER_CHANGED:'ap.no.backChanged',
  BANK_DOCUMENT_CHANGED:'ap.no.backPaper',BANK_BEFORE_MOVE:'ap.no.backBefore',BANK_MOVED:'ap.no.backMoved',MOVED:'ap.no.backMoved',MOVED_SINCE:'ap.no.moveSince',ACCOUNT_CLOSED:'ap.no.moveClosed'};
// The number is what the books go by. Beside it stands the name somebody gave the account, in the language of the page (K-191).
const accountWords=(number,names,{code,publicName,profile})=>[code(number),publicName(names?.[profile])].filter(Boolean).join(' · ');
// A lot is named as it stands on the goods. The server takes these characters and no others.
const LOT_CODE=/^[A-Za-z0-9_.:/-]{1,160}$/;
// Why a recipe that was asked for can never start any more (C-211).
const RECIPE_WHY={START_PASSED:'ap.recipe.late',REVISION_TAKEN:'ap.recipe.taken'};
// ---------------------------------------------------------------- the rules a business sets for itself (K-161 (5), K-162 (1), K-176)
// Every option of the server's store has a name here. One without a name is shown, and not changed: nobody decides about what they cannot read.
export const optionName=(key,has)=>/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(key ?? '') && has('ap.option.'+key) ? 'ap.option.'+key : null;
// What an option says, in words. No value means that there is no limit.
export function optionText({t,money,code},kind,value,currency) {
  if (value===null || value===undefined) return t('ap.opt.none');
  if (kind==='BOOL') return ['true','false'].includes(value) ? t(value==='true' ? 'ws.yes' : 'ws.no') : '';
  return kind==='AMOUNT' ? money(value,currency) : code(decimalText(value))+(kind==='PERCENT' ? '%' : '');
}
// The forms of a number that the server keeps (165). Whether the change is allowed is the server's answer.
export const validOption=(kind,value)=>({BOOL:/^(true|false)$/,WHOLE:/^(0|[1-9]\d{0,8})$/,AMOUNT:/^(0|[1-9]\d{0,13})(\.\d{1,6})?$/,PERCENT:/^(100(\.0{1,4})?|[1-9]?\d(\.\d{1,4})?)$/})[kind]?.test(value ?? '') ?? false;
const OPTION_FROM={BUSINESS:'ap.opt.fromBusiness',ENTITY:'ap.opt.fromCompany',DEFAULT:'ap.opt.fromStart'};
// Bookkeeping of the request itself. The amounts it belongs to carry the currency.
// A payment comes off a bill whole: its sum is the sum asked for, and it is always a supplier's bill.
// The paper of a payment that is taken back.
const PAID_BACK=Object.freeze({tender_id:'ap.payback.payment',case:'ap.payback.case',custodian_id:'ap.cost.backTo',bank_evidence_id:'ap.cost.returnPaper'});
const SUBJECT_QUIET=['line_key','currency','expected_revision','uom_id','final','allocation_kind'];
const SUBJECT_MONEY=['reversal_amount','approved_limit','amount','unit_price','counted','expected'];
export function subjectView({el,t,has,info,body,uuid,displayName,publicName,unitName,code,stamp,day,money,profile,chart,actions=[]}) {
  const names=new Map((Array.isArray(body.names) ? body.names : []).map(x=>[x.id,x])), refs=[body.action_key,body.request_id];
  const doc=body.document, currency=body.currency ?? doc?.currency;
  let missed=0;
  // The credit note that was taken back and whose place a new one takes.
  const stoodBefore=x=>[code(x.credit_number),x.credited_at ? day(dhakaDay(x.credited_at)) : '',x.amount ? money(x.amount,x.currency) : '',x.reason].filter(Boolean).join(' · ');
  const nameFor=id=>{
    const x=names.get(id);
    if (!x) return null;
    if (x.kind==='DOCUMENT' && x.document_kind==='SUPPLIER_CREDIT_NOTE') return [t('ap.credit.number')+' '+code(x.paper_no),x.dated_at ? day(dhakaDay(x.dated_at)) : '',x.amount ? money(x.amount,x.currency) : '',x.takes_place_of ? t('ap.creditback.inPlace')+' '+stoodBefore(x.takes_place_of) : ''].filter(Boolean).join(' · ');
    // The one that is taken back says all that goes with it; another one is known by its number, day and sum.
    if (x.kind==='CREDIT_NOTE' && doc?.supplier_credit_note_id===id) return [publicName(x.supplier_label),code(x.label),x.credited_at ? day(dhakaDay(x.credited_at)) : '',x.amount ? money(x.amount,x.currency) : '',t('ap.desk.bill')+' '+code(x.bill_number),
      x.return_sheet_no ? t('ap.credit.goodsBack')+' '+code(x.return_sheet_no) : '',/[1-9]/.test(x.bill_took ?? '') ? t('ap.creditback.billUp')+' '+money(x.bill_took,x.currency) : '',/[1-9]/.test(x.supplier_owed ?? '') ? t('ap.creditback.owedLess')+' '+money(x.supplier_owed,x.currency) : ''].filter(Boolean).join(' · ');
    if (x.kind==='CREDIT_NOTE') return [code(x.label),x.credited_at ? day(dhakaDay(x.credited_at)) : '',x.amount ? money(x.amount,x.currency) : ''].filter(Boolean).join(' · ');
    if (x.kind==='SUPPLIER_RETURN') return [publicName(x.supplier_label),t('ap.desk.sheetNo')+' '+code(x.label),x.note_no ? t('ap.desk.note')+' '+code(x.note_no) : '',code(x.order_code),x.returned_at ? stamp(x.returned_at) : '',x.reason].filter(Boolean).join(' · ');
    if (x.kind==='DOCUMENT') return [x.external_ref ? code(x.external_ref) : '',x.came_back_at ? stamp(x.came_back_at) : '',x.came_back_at && x.amount ? money(x.amount,x.currency) : '',x.paper_no ? t('ap.sale.slipNo')+' '+code(x.paper_no) : '',x.registered_at && !x.came_back_at ? stamp(x.registered_at) : ''].filter(Boolean).join(' · ') || null;
    if (x.kind==='ORDER') return [code(x.label),publicName(x.supplier_label)].filter(Boolean).join(' · ');
    if (x.kind==='SALE') return [code(x.label),publicName(x.site_label),publicName(x.customer_label),stamp(x.sold_at)].filter(Boolean).join(' · ');
    if (x.kind==='ACCOUNT' || x.kind==='BANK_ACCOUNT') return accountWords(x.label,x.names,{code,publicName,profile});
    // An opening balance has no bill number. Its supplier and its day still say which one it is.
    // A running cost still owed has no number either: its label is what the voucher says.
    if (x.kind==='BILL') return [x.label ? code(x.label) || publicName(x.label) : publicName(x.supplier_label),x.bill_date ? day(x.bill_date) : '',x.due_date ? t('ap.desk.due')+' '+day(x.due_date) : '',x.open===undefined ? '' : t('ap.desk.total')+' '+money(x.amount,x.currency)+' · '+t('ap.desk.open')+' '+money(x.open,x.currency)].filter(Boolean).join(' · ') || null;
    if (x.kind==='BILL_PAYMENT') return [code(x.label) || publicName(x.label),publicName(x.supplier_label),x.in_cash===true ? t('ap.cost.from.CASH') : code(x.bank_reference),stamp(x.paid_at)].filter(Boolean).join(' · ');
    // The goods that go back: how much of what, where and when. Without this nobody could say yes to a reversal.
    if (x.kind==='MOVEMENT') return [displayName(x.label),(x.direction==='OUT' ? '−' : '+')+code(decimalText(x.quantity))+' '+unitName(x.unit),x.lot_code ? t('ap.move.lot')+' '+code(x.lot_code) : '',code(x.order_code),publicName(x.supplier_label),publicName(x.site_label),stamp(x.occurred_at)].filter(Boolean).join(' · ');
    if (x.kind==='DELIVERY') return [publicName(x.supplier_label),t('ap.desk.note')+' '+code(x.label),code(x.order_code),x.received_at ? stamp(x.received_at) : ''].filter(Boolean).join(' · ');
    if (x.kind==='LOT') return [displayName(x.label),t('ap.move.lot')+' '+code(x.lot_code)].join(' · ');
    if (x.kind==='METHOD') return /^TransformLot\//.test(x.label ?? '') ? t('ap.method.change') : null;
    if (x.kind==='WORK_ORDER' || x.kind==='YIELD') return [t('ap.make.no',{n:code(x.label)}),displayName(x.item_label),publicName(x.site_label),x.made ? t('ap.make.goodQty')+' '+code(decimalText(x.made))+' '+unitName(x.unit) : '',
      /[1-9]/.test(x.spoiled ?? '') ? t('ap.make.badQty')+' '+code(decimalText(x.spoiled))+' '+unitName(x.unit) : ''].filter(Boolean).join(' · ');
    if (x.kind==='COUNT') return [publicName(x.label),code(x.sheet_no),stamp(x.counted_at)].filter(Boolean).join(' · ');
    if (x.kind==='CUSTOMER_ADVANCE') return [publicName(x.label),publicName(x.site_label)].filter(Boolean).join(' · ');
    if (x.kind==='TRANSFER') return [code(x.label),[publicName(x.from_label),publicName(x.to_label)].filter(Boolean).join(' → '),stamp(x.sent_at)].filter(Boolean).join(' · ');
    if (x.kind==='PAYMENT') return [publicName(x.supplier_label),x.in_cash===true ? t('ap.cost.from.CASH') : x.label ? code(x.label) : publicName(x.customer_label),stamp(x.paid_at)].filter(Boolean).join(' · ');
    if (x.kind==='EXPENSE') return [publicName(x.label),publicName(x.site_label),has('ap.cost.from.'+x.paid_from) ? t('ap.cost.from.'+x.paid_from) : '',accountWords(x.account_code,x.account_names,{code,publicName,profile}),publicName(x.party_label),stamp(x.actual_at)].filter(Boolean).join(' · ');
    if (x.kind==='DRAWER') return [publicName(x.label),x.opened_at ? t('ap.cost.openedAt',{time:stamp(x.opened_at)}) : ''].filter(Boolean).join(' · ');
    if (x.kind==='CASH_SHIFT') return [publicName(x.label),[stamp(x.opened_at),x.closed_at ? stamp(x.closed_at) : ''].filter(Boolean).join(' – ')].filter(Boolean).join(' · ');
    return x.kind==='UNIT' ? unitName(x.label) : publicName(x.label);
  };
  const say=(key,value)=>{
    if (key==='revision' && Number.isSafeInteger(value)) return code(String(value));
    if (value===null) return ['expiry_date','current_expiry_date'].includes(key) ? t('ap.lot.noDate') : key==='account_id' ? t('ap.desk.roleDefault') : key==='business_id' ? t('ap.desk.roleAll') : null;
    if (Array.isArray(value)) { const all=value.map(x=>say(key,x)); return all.every(Boolean) ? all.join(' · ') : null; }
    if (typeof value!=='string') return null;
    // Without a drawer of that person at the shop there is no name. The page says so, and the reference is behind the information button.
    if (key==='custodian_id' && !nameFor(value)) { refs.push('custodian_id: '+value); return t('ap.cost.unnamed'); }
    if (uuid.test(value)) return nameFor(value);
    if (['supplier_credit_number','external_ref','account_alias','currency','lot_code'].includes(key)) return code(value) || null;
    if (key==='masked_reference') return code(value.replace(/^[* ]+/,'')) || null;
    if (key==='role_key') return has('ap.role.'+value) ? t('ap.role.'+value) : null;
    if (['condition','disposition_kind'].includes(key)) return [value].flatMap(v=>['ap.desk.condition.'+v,'ap.sentback.condition.'+v]).filter(has).map(k=>t(k))[0] ?? null;
    if (SUBJECT_MONEY.includes(key)) return money(value,currency) || null;
    if (key==='case') return has('ap.payback.case.'+value) ? t('ap.payback.case.'+value) : null;
    if (key==='settlement_kind') return has('ap.move.kind.'+value) ? t('ap.move.kind.'+value) : null;
    if (key==='paid_from') return has('ap.cost.from.'+value) ? t('ap.cost.from.'+value) : null;
    if (key==='description') return publicName(value) || null;
    if (key==='count') return has('ap.sale.off.'+value) ? t('ap.sale.off.'+value) : null;
    if (key==='difference') return /^-?\d+(\.\d+)?$/.test(value) ? (value[0]==='-' ? '−' : '+')+money(value.replace('-',''),currency) : null;
    if (/^\d{4}-\d\d-\d\d$/.test(value)) return day(value) || null;
    if (key==='actual_at' && doc.supplier_credit_number) return day(dhakaDay(value)) || null;       // the paper says a day
    if (/^\d{4}-\d\d-\d\dT/.test(value)) return stamp(value)+' · '+t('ap.dhaka');
    if (/^\d+(\.\d+)?$/.test(value)) return code(decimalText(value));
    if (has('ws.value.'+value)) return t('ws.value.'+value);
    return key==='reason' ? value : null;
  };
  // Goods that became other goods: both sides are on the paper. A recipe has only what goes in, and says itself what is made.
  const became=!!(doc?.input_lines && doc.output_lines);
  const wordOf=key=>key==='actual_at' && doc.supplier_credit_number ? t('ap.credit.date') : doc.tender_id && doc.case && PAID_BACK[key] ? t(PAID_BACK[key]) : became && key==='actual_at' ? t('ap.change.when') : doc.output_lines && ['actual_at','lot_code','expiry_date'].includes(key) ? t({actual_at:'ap.make.madeAt',lot_code:'ap.make.lot',expiry_date:'ap.make.expiry'}[key]) : key==='actual_at' && doc.settlement_kind ? t('ap.move.when') : key==='actual_at' && doc.custodian_id && doc.allocations ? t('ap.hand.at') : key==='actual_at' && doc.cash_shift_id ? t('ap.sale.off.at') : key==='custodian_id' && doc.expense_voucher_id ? t('ap.cost.backTo') : doc.expense_voucher_id && key==='expense_account_id' ? t('ap.cost.moveTo') : doc.expense_voucher_id && key==='bank_evidence_id' ? t('ap.cost.returnPaper') : key==='actual_at' && doc.paid_from ? t('ap.cost.at') : key==='party_id' && doc.paid_from ? t('ap.cost.party') : key==='actual_at' && doc.bank_account_id ? t('ap.desk.paidAt') : SUBJECT_WORDS[key] ? t(SUBJECT_WORDS[key]) : has('ws.field.'+key) ? t('ws.field.'+key) : null;
  const facts=(object,skip=[],rows=[])=>{
    for (const [key,value] of Object.entries(object)) {
      // Said already: the currency stands with each amount, the amount above. A payment to a supplier only ever goes out.
      if (skip.includes(key) || SUBJECT_QUIET.includes(key) && !(key==='currency' && !body.currency && !object.lines)
        || object===doc && ['amount','reversal_amount'].includes(key) && value===body.amount || object===doc && value==='POST_DIFFERENCE' && key==='action' || key==='direction' && value==='OUTFLOW' || key==='basis_kind' && value==='INVOICE') continue;
      if (Array.isArray(value) && !value.length) continue;
      // A quantity says its unit. Without the name of the unit it is not said at all.
      const made=key==='planned_yield' && names.get(object.output_item_id)?.unit;     // a yield is counted in the unit of the good itself
      if (key==='planned_yield' && !made) { missed++; refs.push('planned_yield: '+value); continue; }
      const unit=['qty','qty_received'].includes(key) && object.uom_id, word=wordOf(key), said=say(key,value), text=made ? said+' '+unitName(made) : unit ? said && nameFor(unit) && said+' '+nameFor(unit) : said;
      if (word && text) rows.push(el('dt',{text:word}),el('dd',{text}));
      else { missed++; refs.push(key+': '+(typeof value==='string' ? value : JSON.stringify(value))); }
    }
    return rows.length ? el('dl',{className:'ap-desk-facts'},rows) : null;
  };
  // A line of a count that differs: what was counted, and how much more or less than the books that is.
  const differs=id=>{
    const x=names.get(id);
    if (x?.kind!=='COUNT_DIFFERENCE') { missed++; refs.push('discrepancy_ids: '+id); return null; }
    return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:[displayName(x.label),x.lot_code ? t('ap.move.lot')+' '+code(x.lot_code) : ''].filter(Boolean).join(' · ')}),el('small',{className:'ap-card-note',text:t('ap.desk.counted')+' '+code(decimalText(x.counted))+' '+unitName(x.unit)})),
      el('strong',{text:signed(x.difference,code)+' '+unitName(x.unit)}));
  };
  const line=(x,plain)=>{
    const from=names.get(x.po_line_id ?? x.original_line_id), qty=x.qty_received ?? x.qty, unit=nameFor(x.uom_id);
    const id=x.item_id ?? x.po_line_id ?? x.original_line_id, name=nameFor(id);
    if (x.open_item_id && nameFor(x.open_item_id)) return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:t('ap.desk.bill')}),
      el('small',{className:'ap-card-note',text:nameFor(x.open_item_id)}),facts(x,['open_item_id','amount'])),el('strong',{text:money(x.amount,currency)}));
    // Goods that went back and that the supplier's credit note is for: how much of what went back, what was credited before, and what the bill asked for them.
    const back=names.get(x.return_line_id), billed=names.get(x.original_invoice_line_id);
    if (back?.kind==='SUPPLIER_RETURN_LINE' && qty!==undefined && billed) return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:[displayName(back.label),back.lot_code ? t('ap.move.lot')+' '+code(back.lot_code) : ''].filter(Boolean).join(' · ')}),
      el('small',{className:'ap-card-note',text:[t('ap.credit.wentBack')+' '+code(decimalText(back.returned))+' '+unitName(back.unit),/[1-9]/.test(back.credited_before ?? '') ? t('ap.credit.before')+' '+code(decimalText(back.credited_before))+' '+unitName(back.unit) : '',
        billed.unit_price ? t('ap.credit.price')+' '+money(billed.unit_price,currency)+' / '+unitName(billed.unit) : ''].filter(Boolean).join(' · ')})),el('strong',{text:code(decimalText(qty))+' '+unitName(back.unit)}));
    if (!name || qty===undefined || !unit) return el('li',{className:'ap-report-row'},facts(x));
    // Goods of a sale that come back: how much of what was sold, and whether it is sold again.
    if (x.original_line_id && ['RESTOCK','DISCARD'].includes(x.disposition)) return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(names.get(id).label)}),
      el('small',{className:'ap-card-note',text:[from?.sold===undefined ? '' : t('ap.sale.wasSold')+' '+code(decimalText(from.sold))+' '+unitName(from.unit),
        t('ap.sale.comesBack')+' '+code(decimalText(qty))+' '+unit].filter(Boolean).join(' · ')})),
      el('span',{className:'ap-chip',text:x.disposition==='RESTOCK' ? t('ap.sale.goes.RESTOCK') : t('ap.sale.goes.DISCARD')}));
    // Goods of a delivery that go back to the supplier: how much of what came, what went back before, and in what condition they are.
    if (x.original_line_id && x.disposition==='RETURN_TO_SUPPLIER' && from?.kind==='DELIVERY_LINE') return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(from.label)}),
      el('small',{className:'ap-card-note',text:[t('ap.sentback.howMuch')+' '+code(decimalText(qty))+' '+unit,...[['came','received'],['back','returned_before'],['billed','billed']].map(([word,k])=>/[1-9]/.test(from[k] ?? '') ? t('ap.sentback.'+word)+' '+code(decimalText(from[k]))+' '+unitName(from.unit) : ''),
        x.lot_id ? nameFor(x.lot_id) : '',publicName(from.site_label)].filter(Boolean).join(' · ')}),x.lot_id && !nameFor(x.lot_id) ? facts({lot_id:x.lot_id}) : null),
      el('span',{className:'ap-chip',text:say('condition',x.condition) ?? t('ap.desk.conditionUnknown')}));
    const total=x.unit_price===undefined ? null : orderTotal([{qty,unit_price:x.unit_price}]);
    const amount=(plain ? '' : t(doc.settlement_kind ? 'ap.move.kind.'+doc.settlement_kind : doc.output_item_id ? 'ap.recipe.takes' : doc.bought_at ? 'ap.desk.bought' : x.qty_received===undefined ? 'ap.desk.ordered' : 'ap.desk.received')+' ')+code(decimalText(qty))+' '+unit;
    return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(names.get(id).label)}),
      el('small',{className:'ap-card-note',text:[from?.ordered===undefined ? '' : t('ap.desk.ordered')+' '+code(decimalText(from.ordered))+' '+unitName(from.unit),amount].filter(Boolean).join(' · ')}),
      facts(x,['item_id','po_line_id','source_line_id','qty','qty_received'])),total ? el('strong',{text:money(total,currency)}) : null);
  };
  // A rule of the business: which one, for whom, what counts today and what is asked instead.
  const rule=doc?.option_key!==undefined && body.option, ruleName=rule && optionName(doc.option_key,has), ruleSays=value=>optionText({t,money,code},rule.value_kind,value,body.option.currency ?? currency);
  const ruleFacts=ruleName ? [['ap.opt.rule',t(ruleName)],['ap.desk.roleFor',doc.business_id ? null : t('ap.desk.roleAll')],['ap.opt.today',[ruleSays(rule.value),t(OPTION_FROM[rule.source] ?? 'ap.opt.fromStart')].join(' · ')],
    ['ap.opt.asked',doc.mode==='INHERIT' ? t(doc.business_id ? 'ap.opt.likeCompany' : 'ap.opt.likeStart') : ruleSays(doc.mode==='NONE' ? null : doc.value)]] : [];
  const asked=body.amount && money(body.amount,currency);
  const head=[['ap.desk.askedSum',asked],['ap.desk.askedAt',stamp(body.asked_at)+' · '+t('ap.dhaka')],
    ['ws.field.valid_until',body.valid_until ? stamp(body.valid_until)+' · '+t('ap.dhaka') : null],['ap.chart.list',chart && t('ap.chart.version',{n:code(String(chart.version))})],...ruleFacts].filter(([,v])=>v)
    .flatMap(([k,v])=>[el('dt',{text:t(k)}),el('dd',{text:v})]);
  const parts=[];
  if (doc && typeof doc==='object') {
    const turn=([key])=>Object.keys(SUBJECT_LISTS).indexOf(key);
    const lists=Object.entries(doc).filter(([,v])=>Array.isArray(v) && v.length && v.every(x=>x && typeof x==='object')).sort((a,b)=>turn(a)-turn(b));
    const counted=Array.isArray(doc.discrepancy_ids) ? doc.discrepancy_ids : [];
    parts.push(facts(doc,[...lists.map(([key])=>key),'discrepancy_ids',...(ruleName ? ['option_key','mode','value'] : []),...(chart ? ['account_definition_ref','revision'] : [])],head));
    if (counted.length) parts.push(el('ul',{className:'ap-rows'},counted.map(differs)));
    // An advance goes back while its customer still owes the shop: whoever approves it is told, and decides.
    const kept=names.get(doc.refund_id);
    if (Number(kept?.owes)>0) parts.push(el('p',{className:'ap-note',text:t('ap.sale.owesHere',{n:money(kept.owes,kept.currency)})}));
    if (doc.disposition_kind || doc.settlement_kind || counted.length) parts.push(el('p',{className:'ap-note',text:t('ap.desk.worthWhy')}));
    for (const [key,rows] of lists) {
      const title=became && key==='output_lines' ? 'ap.change.out' : key==='input_lines' && !became ? undefined : SUBJECT_LISTS[key];
      parts.push(title ? el('h3',{className:'ap-h',text:t(title)}) : null,el('ul',{className:'ap-rows'},rows.map(x=>line(x,!!title))));
    }
    // Whoever agrees that goods were made otherwise than the recipe says sees what went in beside what the recipe asks for.
    const pot=doc.output_lines && names.get(doc.work_order_id), much=(qty,unit)=>code(decimalText(qty))+' '+unitName(unit);
    if (Array.isArray(pot?.materials) && pot.materials.length) parts.push(el('h3',{className:'ap-h',text:t('ap.make.materials')}),el('ul',{className:'ap-rows'},pot.materials.map(m=>el('li',{className:'ap-report-row'},
      el('strong',{text:displayName(m.item_label)}),el('span',{text:[m.planned_qty ? t('ap.make.need')+' '+much(m.planned_qty,m.unit) : '',t('ap.make.in')+' '+much(m.used_qty ?? '0',m.unit)].filter(Boolean).join(' · ')})))),
      Array.isArray(body.counted_before) && body.counted_before.length ? null : el('p',{className:'ap-note',text:t('ap.make.askedWhy')}));
    if (became) parts.push(el('p',{className:'ap-note',text:t('ap.change.askedWhy')}));
    if (doc.tender_id && has('ap.payback.stays.'+doc.case)) parts.push(el('p',{className:'ap-note',text:t('ap.payback.stays.'+doc.case)}));
    if (doc.allocation_id) parts.push(el('p',{className:'ap-note',text:t('ap.off.stays')}));
    const whole=doc.lines && orderTotal(doc.lines);
    // What the bills do not take stays with the supplier. Who approves reads it here, like the person who asked.
    const rest=doc.allocations && decimalLess(doc.amount,decimalSum(doc.allocations.map(a=>a.amount)));
    if (rest && /[1-9]/.test(rest)) parts.push(el('p',{className:'ap-note',text:t('ap.desk.willStay',{amount:money(rest,currency)})}));
    // Goods a settled count already saw, as the plan of the server names them. Who agrees here agrees that nothing is added to the stock.
    const seen=Array.isArray(body.counted_before) ? body.counted_before : [];
    if (seen.length) parts.push(el('div',{className:'ap-note',role:'note'},el('strong',{text:t('ap.desk.countedTitle')}),
      el('ul',{className:'ap-rows'},seen.map(x=>el('li',{},[displayName(x.item_label ?? names.get(x.item_id)?.label),stamp(x.counted_at)+' · '+t('ap.dhaka')].filter(Boolean).join(' · ')))),el('p',{text:t(pot ? 'ap.make.countedWhy' : 'ap.desk.countedWhy')})));
    // The same for a delivery that goes back: the paper itself names the count.
    if (body.action_key==='ReverseStockMovement' && doc.counted_at) parts.push(el('div',{className:'ap-note',role:'note'},el('strong',{text:t('ap.desk.countedTitle')}),el('p',{text:t('ap.desk.countedBack')})));
    if (whole) parts.push(el('p',{className:'ap-desk-sum'},t('ap.desk.total')+' ',el('strong',{text:money(whole,currency)})));
  } else parts.push(el('dl',{className:'ap-desk-facts'},head),chart ? null : el('p',{className:'ap-note',text:t('ap.desk.noPaper')}));
  // Nobody agrees to a list of accounts without having read it.
  if (chart?.accounts && chart.known?.length && chart.accounts.some(x=>!chart.known.some(y=>y.account_code===x.account_code))) parts.push(el('p',{className:'ap-note',text:chart.before ? t('ap.chart.newWhy',{n:code(String(chart.before))}) : t('ap.chart.newBooks')}));
  if (chart) parts.push(chart.accounts ? chartRows({el,t,has,code,publicName,profile},chart.accounts,chart.known) : el('p',{className:'ap-note',role:'alert',text:t('ap.chart.unread')}));
  // Said before the vote. Afterwards only a new request helps.
  if (body.involved===true && body.mine!==true) parts.unshift(el('p',{className:'ap-note',role:'note',text:t('ap.desk.voteLost')}));
  return el('div',{className:'ap-card ap-subject'},
    parts,missed ? el('p',{className:'ap-note',role:'note'},t('ap.desk.unnamed')) : null,info(refs.join(' · ')),
    actions.length ? el('div',{className:'ap-review-actions'},actions) : null);
}

// The rule by which stock gets its price, step by step (K-159, K-160). The rows say what is done; the first thing missing is the step of now.
export const RULE_STEPS=Object.freeze(['paper','proof','check','list','ask','answer','start']);
export function ruleStep(rows,now) {
  const all=kind=>rows.filter(x=>x?.kind===kind), live=x=>Date.parse(x.valid_to)>now;
  const [schema]=all('SCHEMA'), rules=all('DEFINITION');
  if (!schema || !['NONE','DRIFT','RECONCILED'].includes(schema.state)) throw Error();
  const papers=all('PAPER').filter(x=>x.state==='READY' && live(x) && x.version_key===schema.version_key), listed=schema.state==='RECONCILED';
  // The newest answer to the newest result counts. A yes is good for a day.
  const proof=all('PROOF')[0], last=proof && all('REVIEW').find(x=>x.digest===proof.digest), yes=last?.state==='APPROVE' && live(last) ? last : undefined;
  // A request falls with its paper: the server starts no rule from a paper that has ended.
  const request=all('REQUEST').find(x=>x.version_key===schema.version_key && ['SUBMITTED','APPROVED'].includes(x.state) && live(x) && papers.some(p=>p.intent_id===x.intent_id));
  const rule=rules.find(x=>x.state==='IN_FORCE') ?? rules.find(x=>x.state==='FUTURE');
  const has={paper:!!papers[0],proof:listed || !!proof,check:listed || !!yes,list:listed,ask:!!request,answer:!!request?.approval_id,start:!!rule};
  const lapsed=all('REQUEST').some(x=>x.version_key===schema.version_key && x.state==='ASK_AGAIN');
  return {schema,paper:papers[0],proof,last,yes,request,lapsed,rule,release:all('RELEASE')[0],has,
    step:rule ? null : schema.state==='DRIFT' ? 'drift' : RULE_STEPS.find(x=>!has[x])};
}

// ---------------------------------------------------------------- the list of accounts of the books (K-189 (2), K-196)
const ACCOUNT_KINDS=['ASSET','LIABILITY','EQUITY','INCOME','EXPENSE'];
const versionNo=x=>Number(x.version_key.slice(x.version_key.lastIndexOf('/')+1));
// Where the next version of one list stands. The rows come newest first; the version, the paper and the approval are all named by the server.
export function chartNow(rows,now,which) {
  const all=kind=>rows.filter(x=>x?.kind===kind), live=x=>!x.valid_to || Date.parse(x.valid_to)>now, ready=x=>x.state==='READY' && live(x);
  const keys=all('NEXT').map(x=>x.chart_key), key=keys.includes(which) ? which : keys.find(k=>k===all('CHART')[0]?.chart_key) ?? all('PAPER').find(ready)?.chart_key ?? 'accounts';
  const next=all('NEXT').find(x=>x.chart_key===key), mine=x=>x.version_key===version;
  const version=next?.version_key ?? all('PAPER').find(x=>x.chart_key===key && ready(x))?.version_key ?? key+'/1';
  const last=all('CHART').filter(x=>x.chart_key===key).toSorted((a,b)=>versionNo(b)-versionNo(a))[0];
  const requests=all('REQUEST').filter(mine), asked=requests.find(x=>live(x) && ['SUBMITTED','APPROVED'].includes(x.state));
  const papers=all('PAPER').filter(mine), paper=asked ? papers.find(x=>x.artifact_id===asked.artifact_id) : papers.find(ready);
  return {keys,key,version,last,asked,paper,before:asked ? null : requests[0]?.state ?? null,step:asked ? asked.approval_id ? 'start' : 'answer' : paper ? 'ask' : 'write'};
}
// What the books of each company use, beside the list at hand. A company that keeps another list is not asked about this one.
export function chartBooks(rows,chart) {
  const of=(kind,id)=>rows.filter(x=>x?.kind===kind && x.entity_id===id), family=x=>x.slice(0,x.lastIndexOf('/'));
  return rows.filter(x=>x?.kind==='ENTITY' && x.state==='ACTIVE').flatMap(({id,label,revision})=>{
    const plan=of('PLAN',id).toSorted((a,b)=>Number(b.revision)-Number(a.revision))[0];
    if (plan?.label && family(plan.label)!==chart.chart_key) return [];
    const asks=of('APPROVAL',id).filter(x=>x.action_key==='PublishChartOfAccounts' && x.definition_id===chart.id && Number(x.revision)===Number(revision) && x.used===false);
    return [{id,label,revision:Number(revision),taken:plan?.definition_id===chart.id,asked:asks.find(x=>x.state==='SUBMITTED' || x.state==='APPROVED' && x.review_id),lapsed:asks[0]?.state==='ASK_AGAIN'}];
  });
}
// The next free number of a kind of account, after the highest one there is.
export function nextNumber(kind,accounts) {
  const plain=x=>/^\d{1,9}$/.test(x.account_code), used=new Set(accounts.map(x=>x.account_code));
  const highest=Math.max(...accounts.filter(x=>x.account_kind===kind && plain(x)).map(x=>Number(x.account_code)));
  let n=Number.isFinite(highest) ? highest+10 : 1000*(ACCOUNT_KINDS.indexOf(kind)+1);
  while (used.has(String(n))) n+=10;
  return String(n);
}
// What each account is for, one to a line, in the words of whoever wrote the list. It goes in beside the paper, for a chart itself has numbers and kinds only.
// The newest stand first, so what no longer fits is the oldest; by then it has its name.
export const purposeText=accounts=>accounts.filter(x=>x.purpose).reduce((text,x)=>{ const more=(text && text+'\n')+x.account_code+': '+x.purpose; return more.length>4000 ? text : more; },'');
const purposes=(row,accounts)=>accounts?.map(x=>{
  const line=row.source_description?.split?.('\n').find(y=>y.startsWith(x.account_code+': '));
  return {...x,purpose:line?.slice(x.account_code.length+2)};
});
// The accounts of a list. What the version before does not have stands first, and says so.
function chartRows(say,accounts,known) {
  const {el,t,has,code}=say;
  const old=known && new Set(known.map(x=>x.account_code)), fresh=x=>!!old && !old.has(x.account_code);
  return el('ul',{className:'ap-rows'},[...accounts.filter(fresh),...accounts.filter(x=>!fresh(x))].map(x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:accountWords(x.account_code,x.account_names,say)}),
    el('small',{className:'ap-card-note',text:[x.account_names ? '' : x.purpose,has('ws.value.'+x.account_kind) ? t('ws.value.'+x.account_kind) : '',x.parent_code ? t('ap.chart.under',{name:accountWords(x.parent_code,accounts.find(y=>y.account_code===x.parent_code)?.account_names,say)}) : ''].filter(Boolean).join(' · ')}),
      !fresh(x) || x.purpose || x.account_names ? null : el('small',{className:'ap-card-note',text:t('ap.chart.unsaid')})),
    fresh(x) ? el('span',{className:'ap-chip',text:t('ap.chart.new')}) : null)));
}
// The list that a request is about, for whoever decides on it. Null when it is about something else.
export async function chartAsked(ask,{request_id,action_key,document:doc,new_accounts:added}) {
  const rows=(await ask({})).rows, of=async x=>purposes(x,(await ask({artifact_id:x.artifact_id})).rows.find(y=>y.kind===x.kind && y.id===x.id)?.accounts);
  const taking=action_key==='PublishChartOfAccounts', row=taking ? rows.find(x=>x.kind==='CHART' && x.id===doc?.account_definition_ref) : rows.find(x=>x.kind==='REQUEST' && x.id===request_id);
  if (!row) return null;
  const base=rows.filter(x=>x.kind==='CHART' && x.chart_key===row.chart_key && versionNo(x)<versionNo(row)).toSorted((a,b)=>versionNo(b)-versionNo(a))[0];
  const accounts=await of(row), version=versionNo(row);
  if (!accounts || !Array.isArray(added)) return {accounts,known:base && accounts ? await of(base) : undefined,version,before:base && versionNo(base)};
  // The server says what is new, for a company beside its own books, and each time in the words of the paper that brought it.
  const fresh=new Map(added.map(x=>[x.account_code,purposes({source_description:x.purpose},[x])[0].purpose])), known=accounts.filter(x=>!fresh.has(x.account_code));
  return {accounts:accounts.map(x=>fresh.get(x.account_code) ? {...x,purpose:fresh.get(x.account_code)} : x),known:known.length ? known : undefined,version,before:taking ? undefined : base && versionNo(base)};
}

// The paper of an opening list: its columns, their kinds and what each says to the server (119).
const SHEET_COLUMNS=[['site','KEY','stock.site_code'],['place','KEY','stock.location_code'],['item','KEY','stock.item_code'],['unit','KEY','stock.uom_code'],
  ['quantity','DECIMAL','stock.qty'],['value','DECIMAL','stock.value'],['stock_account','KEY','stock.inventory_account_code'],['offset_account','KEY','stock.offset_account_code']];
const SHEET_STEPS=['open_evidence_intent','register_opening_source_evidence','stage_opening_r1'];

// The usual units: what each measures, and how many decimals it is written with. Their names in Bangla stand in ap.unit.
const KINDS=['COUNT','MASS','VOLUME','LENGTH','AREA','TIME'];
export const UNITS=Object.freeze({pc:['COUNT',0],dozen:['COUNT',0],packet:['COUNT',0],box:['COUNT',0],bag:['COUNT',0],bottle:['COUNT',0],kg:['MASS',3],g:['MASS',0],litre:['VOLUME',3],ml:['VOLUME',0],
  m:['LENGTH',2],ft:['LENGTH',2],sqft:['AREA',2],hour:['TIME',2]});

export function deskPage(ctx) {
  const {el,t,has,info,num,ws,r,bar,place,catalog,read,current,draw,asOfRow,uuid,displayName,publicName,unitName,code,stamp,money,
    latinDigits,dhakaInstant,validRequestQuantity,attempts,options,cache}=ctx;
  const page=deskOps[r.op];
  const key=[ws.tenant_id,ws.scope_id,r.business,r.site,page,['orders','bills','transfer','making','changing'].includes(page)?r.op:r.record].join('/');
  let state=cache.get(key);
  // A draft survives leaving the page. What the server said does not. A finished step is told once, also to who left before the answer came.
  if (state?.signal?.aborted && !state.loading) state={draft:state.draft,once:state.once,...(state.told ? {} : {done:state.done,doneWord:state.doneWord,held:state.held})};
  state ??= {draft:{},once:{}};
  if (state.signal!==ctx.signal && !state.loading) state.signal=ctx.signal;
  cache.set(key,state);
  // What the page shows was typed into this draft. A press that begins a new one replaces state.draft: whatever loads after it reads state.draft, never this one.
  const draft=state.draft;
  const active=()=>current() && cache.get(key)===state;
  const offline=()=>!!options.offline?.();
  const group={opening:catalog.screens?.openings,roles:catalog.screens?.account_roles,orders:catalog.screens?.b04_purchase,
    receive:catalog.screens?.b04_purchase,reverse:catalog.screens?.b04_stock,bills:catalog.screens?.b04_purchase,market:catalog.screens?.b04_purchase,
    use:catalog.screens?.b04_transfer,count:catalog.screens?.b04_transfer,counts:catalog.screens?.b04_transfer,lots:catalog.screens?.lots,waste:catalog.screens?.b04_stock,
    bank:catalog.screens?.b04_tenders,pay:catalog.screens?.b04_tenders,handpay:catalog.screens?.supplier_cash,cost:catalog.screens?.b04_tenders,advance:catalog.screens?.b04_open_items,offbill:catalog.screens?.b04_open_items,takeback:catalog.screens?.payments_back,sentback:catalog.screens?.supplier_returns,creditnote:catalog.screens?.supplier_credits,creditback:catalog.screens?.supplier_credits_back,
    transfer:catalog.screens?.b04_transfer,making:catalog.screens?.production,changing:catalog.screens?.transformations,names:catalog.screens?.account_names,chart:catalog.screens?.charts,goods:catalog.screens?.item_settings,unit:catalog.screens?.units,method:catalog.screens?.method_definitions,options:catalog.screens?.business_options,recipes:catalog.screens?.recipes,sheet:catalog.screens?.opening_staging}[page];
  // A work of another page is looked for in the group of that page.
  const on=(op,of=group)=>catalog.ops[op]?.kind==='command' && catalog.ops[op].outcome==='SUPPORTED' && !!of?.ops?.includes(op);
  const button=(name,onclick,more={})=>el('button',{type:'button',className:'ap-button',text:t(name),onclick,...more});
  const digits=value=>code(decimalText(value));
  const accountText=x=>accountWords(x.account_code,x.account_names,ctx);
  const untilDay=date=>date ? ctx.day(date) : t('ap.lot.noDate');
  const lotText=x=>x.lot_code ? [t('ap.move.lot')+' '+code(x.lot_code),x.expiry_date ? t('ap.lot.until',{day:ctx.day(x.expiry_date)}) : ''].filter(Boolean).join(' · ') : '';
  if (options.languagePicker) bar.append(options.languagePicker());
  const alert=el('div',{role:'alert'});
  const wrap=(...children)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-desk'},el('strong',{text:place}),alert,...children)))];
  const say=(word,params)=>{ alert.replaceChildren(el('p',{className:'ap-note',text:t(word,params)})); alert.scrollIntoView?.({block:'nearest'}); return null; };

  async function work(run) {
    if (!active() || state.loading) return;
    Object.assign(state,{loading:true,error:null});
    draw();
    try { await run(); }
    catch (error) {
      const reply=error?.reply, failure=error?.failure;
      if (reply || error?.sent) {
        state.error={word:error.word ?? (!reply || reply.status>=500 ? 'ap.desk.unknown' : reply.status===403 ? 'ap.desk.noRight'
          : reply.body?.reason ? refusalText(reply.body.reason,has) : 'ap.no.other'),
          ref:reply && ['HTTP '+reply.status,reply.body?.code,reply.body?.reason].filter(Boolean).join(' · '),reason:reply?.body?.reason};
        if (reply && reply.status<500) state.once={};   // refused: nothing was written, so the next try takes a new time
      } else {
        state.error={word:failure?.failed===403 ? 'ap.desk.noRight' : failure?.failed===401 ? 'ap.denied' : failure?.reason ? refusalText(failure.reason,has) : 'ws.err.unavailable',
          ref:failure && ['HTTP '+failure.failed,failure.code,failure.reason].filter(Boolean).join(' · '),read:true};
      }
    }
    state.loading=false;
    if (active()) draw();
  }
  // The server's time, by its last answer. A paper from a phone whose clock runs minutes ahead would be refused, for it may not come from the future. The
  // answer says whole seconds, so this never runs ahead of the server.
  const heard=at=>{ const time=Date.parse(at); if (time) state.skew=time-Date.now(); };
  const clock=()=>Date.now()+(state.skew ?? 0);
  // The same confirmed step keeps its key and its times until the server answers, so sending again never does it twice.
  const once=(name,make)=>state.once[name] ??= make();
  async function send(op,input,scope_id=ws.scope_id) {
    if (offline()) throw {failure:{failed:0}};
    const attempt={};
    const reply=await sendAttempt(attempt,ctx.post,op,{...ws,scope_id},input,attempts);
    if (attempt.result!=='ap.saved') throw {sent:true,reply};
    return reply.body.receipt;
  }
  // The unit of a money field, written as the amounts beside it are.
  const taka=currency=>currency==='BDT' ? '৳' : currency;
  const ask=(op,input={},scope_id=ws.scope_id)=>read({...ws,scope_id},op,input,heard,ctx.signal);
  const scopeOf=(kind,id)=>ownScope(ask,catalog,kind,id);
  // The paper of a rule goes in as the server reads it: its place first, then the paper itself. The answer is its fingerprint, which nobody has to know.
  async function handIn({target_key,version_key,key,about},paper) {
    const bytes=new TextEncoder().encode(JSON.stringify(paper)), short=ms=>new Date(clock()+ms).toISOString().replace(/\.\d+Z$/,'Z');
    const form=once('paper'+JSON.stringify(paper),()=>({quarantine:crypto.randomUUID(),at:short(-5000),until:short(7*86400000)}));
    form.hash ??= [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
    form.intent ??= (await send('open_evidence_intent',{intent_kind:'RULE_DEFINITION',intent_key:key+form.quarantine,target_key,version_key,target_digest:form.hash,expires_at:form.until})).intent_id;
    await send('register_rule_definition_evidence',{intent_id:form.intent,quarantine_id:form.quarantine,expected_content_hash:form.hash,captured_at:form.at,
      source_description:about,content_base64:btoa(String.fromCharCode(...bytes))});
    return form.hash;
  }
  const mayDo=async needs=>catalog.ops.my_authority?.outcome!=='SUPPORTED' ? true
    : (await ask('my_authority',{actions:needs})).rows.filter(x=>needs.includes(x?.action_key) && x.allowed===true).length===needs.length;
  const field=(id,label,control,hint)=>el('div',{className:'ap-field'},el('div',{className:'ap-field-title'},el('label',{for:id,text:label})),
    control,hint?el('small',{text:hint}):null);
  const select=(id,list,value,change)=>el('select',{id,required:true,onchange:e=>{change(e.target.value);}},
    el('option',{value:'',text:t('ap.choose')}),list.map(([v,text])=>el('option',{value:v,text,selected:v===value})));
  const numeric=(id,value,change)=>el('input',{id,type:'text',inputmode:'decimal',autocomplete:'off',value:code(value ?? ''),oninput:e=>{
    const input=e.target, at=input.selectionStart, text=latinDigits(input.value);
    change(text);
    input.value=code(text);
    input.setSelectionRange(at,at);
  }});
  const moment=(id,fallback)=>el('input',{id,type:'datetime-local',required:true,value:draft[id] ??= wall(clock()+fallback),
    oninput:e=>{ draft[id]=e.target.value; draft[id+'Set']=true; }});
  const until=()=>field('until',t('ws.field.valid_until')+' · '+t('ap.dhaka'),moment('until',86400000));
  const instantOf=id=>{
    const at=dhakaInstant(draft[id] ?? '');
    return at ? at.toISOString() : null;
  };
  const later=id=>{ const at=instantOf(id); return at && Date.parse(at)>clock() ? at : null; };
  const submit=(text,run)=>el('button',{type:'button',className:'ap-button ap-buy-send',text:t(text),disabled:offline(),onclick:run});
  const facts=pairs=>el('dl',{className:'ap-desk-facts'},pairs.filter(([,v])=>v).flatMap(([k,v])=>[el('dt',{text:t(k)}),el('dd',{text:v})]));
  // What is done here is one step of a longer way: the home of the business says what comes next and who does it.
  const turn=()=>ctx.home ? ctx.open(ctx.home,t('ap.open.home')) : null;
  const done=(word,receipt,...rest)=>(state.told=true,wrap(el('p',{className:'ap-note ap-desk-done',role:'status'},el('strong',{text:t(word)}),
    receipt?.command_receipt_id ? info(receipt.command_receipt_id) : null),...rest,turn()));
  // Who decides next. The request and its two reviewers live in the approvals list.
  // An approval has an end. After it the server still says APPROVED but refuses the work, so the page looks at the end itself.
  const ended=x=>!!x?.valid_until && Date.parse(x.valid_until)<=clock();
  // The place the server keeps for a document lasts one hour. After it a new one is opened, or every further try would be refused.
  const placeFor=step=>{
    if (step.expires && Date.parse(step.expires)<=clock()+5000) { delete step.intent; delete step.expires; }
    return step;
  };
  const openRequest=x=>['SUBMITTED','APPROVED'].includes(x?.state) && !ended(x);
  // Approved, but who approved may not do so any more: the server does not take it (K-195 (5)). It stays in sight, and what it was asked for is open again.
  const lapsed=x=>x?.state==='ASK_AGAIN' && !ended(x);
  const waiting=(request,actions=[])=>{
    const closed=ended(request) || !!request?.state && !['SUBMITTED','APPROVED'].includes(request.state);
    // One main button: looking whether it is approved, and once it is, the act itself.
    const [look,act]=[actions].flat();
    if (act && request?.state!=='APPROVED') { act.classList.remove('ap-buy-send'); look?.classList.add('ap-buy-send'); }
    return el('section',{className:'ap-card'},el('strong',{text:t('ap.desk.waiting')}),
      el('p',{text:t(lapsed(request)?'ap.desk.askAgain':closed?'ap.desk.closed':request?.state==='APPROVED'?'ap.desk.approved':'ap.desk.waitingWhy')}),
      request?.valid_until ? el('small',{text:t('ws.field.valid_until')+' · '+stamp(request.valid_until)+' · '+t('ap.dhaka')}) : null,
      closed ? null : actions,
      // A wrong request is taken back in the list of one's own requests.
      closed || request?.mine===false ? null : ctx.open({level:'o',hub:'APPROVALS',screen:'O07'},t('ap.screen.O07')));
  };

  if (state.loading) return wrap(el('p',{role:'status',text:t('ap.loading')}));
  if (state.error) {
    alert.append(el('p',{className:'ap-note'},t(state.error.word),state.error.ref?info(state.error.ref):null));
    // The page is drawn anew and reads again at its end: a press here cannot reach what is only set up below.
    if (state.error.read) return wrap(button('ap.retry',()=>{ Object.assign(state,{ready:false,error:null}); draw(); }));
  }

  const toChart=()=>deskReady(catalog,'charts') ? ctx.open({level:'o',hub:'MONEY',screen:'O23',op:'charts'},t('ap.read.charts')) : null;
  // ------------------------------------------------------------------ B12: the staged opening sheet, its approval and its posting
  const opening={
    async load() {
      const batches=(await ask('openings')).rows.filter(x=>x?.kind==='BATCH' && uuid.test(x.id));
      state.batches=batches;
      // The list written last is the one at hand. The older ones stay in the choice.
      const id=draft.batch ?? batches.toSorted((a,b)=>Date.parse(b.as_of)-Date.parse(a.as_of))[0]?.id;
      state.plan=id && batches.some(x=>x.id===id) ? await ask('opening_plan',{batch_id:id}) : null;
      if (state.plan && !['READY','NOT_READY','POSTED'].includes(state.plan.state)) throw Error();
      if (state.plan) draft.batch=id;
      state.ready=true;
    },
    view() {
      const choose=field('batch',t('ap.desk.batch'),select('batch',state.batches.map((x,i)=>[x.id,[num(i+1),stamp(x.as_of),t('ap.desk.rows',{n:num(x.row_count)})].join(' · ')]),
        draft.batch,id=>{ draft.batch=id; void work(()=>opening.load()); }));
      const write=r.business && deskReady(catalog,'opening_sheet') ? 'opening_sheet' : 'stage_opening_r1', start=ctx.open({...r,op:write,record:undefined},t('ap.read.'+write));
      if (!state.batches.length) return wrap(t('ap.desk.noBatch'),start);
      const plan=state.plan;
      if (!plan) return wrap(choose);
      const head=[choose,facts([['ap.desk.entity',publicName(plan.entity_label)],['ap.stageAsOf',stamp(plan.as_of)+' · '+t('ap.dhaka')]])];
      if (plan.state==='POSTED') return wrap(...head,el('p',{className:'ap-note ap-desk-done',text:t('ap.desk.openingPosted',{time:stamp(plan.posted_at)})}),
        ctx.open({...r,hub:'STOCK',screen:'B22',op:undefined,record:undefined},t('ap.screen.B22')));
      if (plan.state==='NOT_READY') return wrap(...head,el('p',{className:'ap-note',role:'alert'},t('ap.desk.notReady')+' ',t(refusalText(plan.reason,has)),
        info([plan.reason,plan.row_key].filter(Boolean).join(' · '))),
        plan.reason==='OPENING_METHOD_NOT_REGISTERED' && deskReady(catalog,'method_definitions') ? ctx.open({...r,op:'method_definitions',record:undefined},t('ap.read.method_definitions')) : null,
        button('ap.again',()=>void work(()=>opening.load())));
      const list=el('ul',{className:'ap-rows'},plan.rows.slice(0,state.all?plan.rows.length:25).map(x=>el('li',{className:'ap-report-row'},
        el('div',{},el('strong',{text:displayName(x.item_label)}),el('small',{className:'ap-card-note',text:[publicName(x.business_label),publicName(x.site_label),publicName(x.location_code)].filter(Boolean).join(' · ')})),
        el('div',{className:'ap-balances'},el('strong',{text:money(x.value,plan.currency)}),el('span',{text:digits(x.quantity)+' '+unitName(x.unit)})))));
      const more=!state.all && plan.rows.length>25 ? button('ap.moreRows',()=>{ state.all=true; draw(); },{text:t('ap.moreRows',{n:plan.rows.length-25})}) : null;
      const total=facts([['ap.desk.total',money(plan.total,plan.currency)]]);
      const asked=plan.approval;
      const live=openRequest(asked);
      const step=!on('approve_opening') ? null
        : plan.staged_by_me ? el('p',{className:'ap-note',text:t('ap.desk.openingSelf')})
        : asked?.state==='APPROVED' && asked.review_id ? [waiting(asked),submit('ap.desk.postOpening',()=>void work(async()=>{
            state.receipt=await send('approve_opening',{batch_id:draft.batch,review_receipt_id:asked.review_id});
            await opening.load();
          }))]
        : live ? waiting(asked) : null;
      const request=!live && on('request_opening_approval') ? [asked?waiting(asked):null,until(),submit('ap.desk.ask',()=>{
        if (!later('until')) return say('ap.desk.untilRule');
        const input=once('ask',()=>({batch_id:draft.batch,valid_until:later('until')}));
        void work(async()=>{ await send('request_opening_approval',input); state.once={}; await opening.load(); });
      })] : null;
      return wrap(...head,total,list,more,step,request,button('ap.again',()=>void work(()=>opening.load())));
    }};

  // ------------------------------------------------------------------ O23: which account plays which role
  const roles={
    async load() {
      const entity=ctx.entity ?? state.draft.entity ?? (ctx.entities.length===1 ? ctx.entities[0].id : null);
      state.ready=true;
      state.entity=entity;
      if (!entity) return;
      state.scope=await scopeOf('ENTITY',entity) ?? ws.scope_id;
      state.book=await ask('account_roles',{entity_id:entity},state.scope);
      heard(state.book.as_of);
      if (!Array.isArray(state.book.rows) || !Array.isArray(state.book.accounts) || !Array.isArray(state.book.businesses)) throw Error();
    },
    view() {
      const pick=ctx.entity ? null : field('entity',t('ap.desk.entity'),select('entity',ctx.entities.map(x=>[x.id,displayName(x.label)]),state.entity,
        id=>{ draft.entity=id; void work(()=>roles.load()); }));
      if (!state.entity) return wrap(ctx.entities.length ? pick : t('ap.empty'));
      const {rows,accounts,businesses}=state.book;
      const row=(role,business)=>rows.find(x=>x.role_key===role && (x.business_id ?? null)===(business ?? null));
      const kindWord=kind=>has('ws.value.'+kind) ? t('ws.value.'+kind) : '';
      const accountName=(id,text)=>{
        const a=accounts.find(a=>a.account_id===id);
        return [accountText({...a,account_code:text ?? a?.account_code ?? ''}),kindWord(a?.account_kind)].filter(Boolean).join(' · ');
      };
      const head=[pick,asOfRow(new Date(state.book.as_of),()=>void work(()=>roles.load()))];
      if (!draft.role || !on('set_account_role')) return wrap(...head,el('p',{className:'ap-lead',text:t('ap.desk.rolesLead')}),
        el('ul',{className:'ap-rows'},Object.keys(ROLE_KINDS).map(role=>{
          const main=row(role), own=rows.filter(x=>x.role_key===role && x.business_id && x.account_id);
          return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:t('ap.role.'+role)}),
            el('small',{className:'ap-card-note',text:[main?.account_id ? accountName(main.account_id,main.account_code) : t('ap.desk.roleNone'),
              (state.book.requests ?? []).some(x=>x.role_key===role && openRequest(x)) ? t('ap.desk.changeAsked') : (state.book.requests ?? []).some(x=>x.role_key===role && lapsed(x)) ? t('ap.desk.asked.ASK_AGAIN') : '',
              main?.next ? t('ap.desk.roleNext',{time:stamp(main.next.effective_from),name:accountName(main.next.account_id,main.next.account_code)}) : '',
              ...own.map(x=>publicName(x.business_label)+': '+accountName(x.account_id,x.account_code))].filter(Boolean).join(' · ')})),
            on('set_account_role') ? button('ap.desk.change',()=>{ Object.assign(draft,{role,forBusiness:'',account:'',from:undefined,fromSet:false}); state.saved=null; draw(); },
              {'aria-label':t('ap.desk.change')+' · '+t('ap.role.'+role)}) : null);
        })));
      const now=row(draft.role,draft.forBusiness || null);
      // Changing an account that is already there needs other people. The request and its approval stay on this page.
      const change=!!(now || draft.forBusiness && row(draft.role,null));
      const asked=(state.book.requests ?? []).find(x=>x.role_key===draft.role && (x.business_id ?? null)===(draft.forBusiness || null));
      const inTime=asked && Date.parse(asked.effective_from)>clock();
      const who=field('forBusiness',t('ap.desk.roleFor'),el('select',{id:'forBusiness',onchange:e=>{ draft.forBusiness=e.target.value; draft.account=''; if (!draft.fromSet) draft.from=undefined; draw(); }},
        el('option',{value:'',text:t('ap.desk.roleAll'),selected:!draft.forBusiness}),
        businesses.map(b=>el('option',{value:b.business_id,text:displayName(b.business_label),selected:draft.forBusiness===b.business_id}))));
      const leave=button('ap.back',()=>{ state.draft={entity:draft.entity}; state.error=null; draw(); });
      if (inTime && openRequest(asked)) return wrap(...head,el('h3',{className:'ap-h',text:t('ap.role.'+draft.role)}),who,
        facts([['ap.desk.account',asked.account_id ? accountName(asked.account_id,asked.account_code) : t('ap.desk.roleDefault')],
          ['ws.field.effective_from',stamp(asked.effective_from)+' · '+t('ap.dhaka')]]),
        waiting(asked,asked.state==='APPROVED' && asked.review_id ? asked.mine ? submit('ap.desk.changeNow',()=>void work(async()=>{
          await send('set_account_role',{entity_id:state.entity,...(asked.business_id?{business_id:asked.business_id}:{}),role_key:asked.role_key,account_id:asked.account_id,
            expected_revision:Number(asked.expected_revision),effective_from:asked.effective_from,review_id:asked.review_id},state.scope);
          state.once={}; state.draft={entity:draft.entity}; await roles.load();
        })) : el('p',{className:'ap-note',text:t('ap.desk.askerFinishes')}) : null),
        leave);
      // The first account of a use may start at once, so goods can be received today. Every later change starts later.
      const first=!now && !draft.forBusiness;
      const choices=roleAccounts(draft.role,accounts,rows).map(a=>[a.account_id,[accountText(a),kindWord(a.account_kind)].filter(Boolean).join(' · ')]);
      if (draft.forBusiness && now) choices.push(['default',t('ap.desk.roleDefault')]);
      return wrap(...head,el('h3',{className:'ap-h',text:t('ap.role.'+draft.role)}),
        who,change ? el('p',{className:'ap-lead',text:t(asked && !inTime ? 'ap.desk.changeLate' : ended(asked) ? 'ap.desk.closed' : lapsed(asked) ? 'ap.desk.askAgain' : 'ap.desk.changeWhy')}) : null,
        choices.length ? field('account',t('ap.desk.account'),select('account',choices,draft.account,id=>{ draft.account=id; }))
          : [el('p',{className:'ap-note',text:t('ap.desk.noAccount')}),toChart()],
        field('from',t('ws.field.effective_from')+' · '+t('ap.dhaka'),moment('from',first ? 0 : 86400000)),
        change ? field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:1000,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }})) : null,
        choices.length && (!change || on('request_account_role_change')) ? submit(change ? 'ap.desk.ask' : 'ap.desk.save',()=>{
          if (!draft.account) return say('ap.choose');
          const from=first && !draft.fromSet ? once('now '+[state.entity,draft.role,draft.account],()=>new Date(clock()-1000).toISOString()) : later('from');
          if (!from) return say('ap.desk.fromRule');
          const input={entity_id:state.entity,...(draft.forBusiness?{business_id:draft.forBusiness}:{}),role_key:draft.role,
            account_id:draft.account==='default'?null:draft.account,expected_revision:Number(now?.revision ?? 0),effective_from:from};
          if (change) {
            const reason=draft.reason?.trim();
            if (!reason) return say('ap.desk.changeReason');
            // The change has to be carried out before it starts, so the approval ends then; a week at most.
            const body=once(JSON.stringify([input,reason]),()=>({...input,reason,
              valid_until:new Date(Math.min(Date.parse(from),clock()+604800000)).toISOString()}));
            return void work(async()=>{ await send('request_account_role_change',body); state.once={}; Object.assign(draft,{reason:'',account:''}); await roles.load(); });
          }
          void work(async()=>{ await send('set_account_role',input,state.scope); state.once={}; state.draft={entity:draft.entity}; await roles.load(); });
        }) : null,leave);
    }};

  // ------------------------------------------------------------------ O23: the name of an account, in the three languages of the pages (C-325, K-191)
  const names={
    async load() {
      const entity=ctx.entity ?? state.draft.entity ?? (ctx.entities.length===1 ? ctx.entities[0].id : null);
      Object.assign(state,{ready:true,entity});
      if (!entity) return;
      state.scope=await scopeOf('ENTITY',entity) ?? ws.scope_id;
      state.book=lists(await ask('account_names',{entity_id:entity},state.scope),'rows');
    },
    view() {
      const pick=ctx.entity ? null : field('entity',t('ap.desk.entity'),select('entity',ctx.entities.map(x=>[x.id,displayName(x.label)]),state.entity,id=>{ state.draft={entity:id}; void work(()=>names.load()); }));
      if (!state.entity) return wrap(ctx.entities.length ? pick : t('ap.empty'));
      if (!state.book) return wrap(pick,again());
      const rows=state.book.rows, x=rows.find(a=>a.account_id===draft.account), kind=a=>has('ws.value.'+a.account_kind) ? t('ws.value.'+a.account_kind) : '';
      // Nobody can name a bare number: beside it stands what the books use the account for.
      const uses=a=>[...(a.used_as ?? []).filter(x=>has('ap.role.'+x)).map(x=>t('ap.role.'+x)),...(a.bank_accounts ?? []).map(x=>t('ap.name.bank',{name:displayName(x)}))].join(', ');
      const row=a=>[el('strong',{text:accountText(a)}),el('small',{className:'ap-card-note',text:[kind(a),a.account_names ? '' : t('ap.name.none')].filter(Boolean).join(' · ')}),
        a.used_as ? el('small',{className:'ap-card-note',text:uses(a) ? t('ap.name.usedFor',{what:uses(a)}) : t('ap.name.unused')}) : null];
      if (!x || !on('set_account_name')) return wrap(pick,draft.saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.name.saved')}) : null,el('p',{className:'ap-lead',text:t('ap.name.lead')}),
        rows.length ? el('ul',{className:'ap-rows'},rows.map(a=>el('li',{className:'ap-report-row'},el('div',{},...row(a)),on('set_account_name') ? button(a.account_names ? 'ap.desk.change' : 'ap.name.give',()=>{
          state.draft={entity:draft.entity,account:a.account_id,text:{...a.account_names}}; state.error=null; draw(); },{'aria-label':t(a.account_names ? 'ap.desk.change' : 'ap.name.give')+' · '+accountText(a)}) : null))) : el('p',{className:'ap-note',text:t('ap.desk.noAccount')}),again());
      const text=draft.text, line=(id,word,hint)=>field('name'+id,t(word),el('input',{id:'name'+id,type:'text',maxlength:80,autocomplete:'off',value:text[id] ?? '',oninput:e=>{ text[id]=e.target.value; }}),hint && t(hint));
      const earlier=(x.history ?? []).filter(h=>Number(h.revision)<Number(x.revision));
      return wrap(el('section',{className:'ap-card'},...row(x)),line('BN','ap.name.BN'),line('EN','ap.name.EN'),line('ENG_BNG','ap.name.ENG_BNG','ap.name.same'),
        submit('ap.desk.save',()=>{
          const said={BN:text.BN?.trim(),EN:text.EN?.trim(),ENG_BNG:text.ENG_BNG?.trim() || text.EN?.trim()};
          if (!said.BN || !said.EN) return say('ap.name.both');
          void work(async()=>{ await send('set_account_name',{account_id:x.account_id,names:said,expected_revision:Number(x.revision)},state.scope); state.draft={entity:draft.entity,saved:true}; await names.load(); });
        }),
        earlier.length ? [el('h3',{className:'ap-h',text:t('ap.name.before')}),el('ul',{className:'ap-rows'},earlier.map(h=>el('li',{className:'ap-report-row'},el('strong',{text:publicName(h[ctx.profile])}),el('small',{className:'ap-card-note',text:stamp(h.named_at)}))))] : null,
        button('ap.back',()=>{ state.draft={entity:draft.entity}; state.error=null; draw(); }));
    }};

  // ------------------------------------------------------------------ B07: what this business does with an item (C-311, K-200)
  // Asked in the words of a shop: what it is, what is done with it, how it is kept, its units. What the server calls a role or a class is worked out from the answers.
  const goods={
    async load() {
      state.scope=await scopeOf('BUSINESS',r.business) ?? ws.scope_id;
      const read=await ask('item_settings',{business_id:r.business,...(state.draft.item ? {item_id:state.draft.item} : {})},state.scope);
      heard(read.as_of);
      if (!read.business || !Array.isArray(read.business.items)) throw Error();
      const makes=(read.businesses ?? []).find(x=>x.business_id===r.business)?.makes_goods===true;
      if (state.draft.item) {
        state.one={...read.business,makes,item:read.business.items[0]};
        if (!state.one.item) throw Error();
        goods.fill();
      } else state.book={...read.business,makes};
      state.ready=true;
    },
    // The answers of the settings that count last: what starts later is the newest word.
    fill() {
      const {item}=state.one, was=item.next ?? item.now, service=item.item_kind==='SERVICE', has=x=>was?.roles.includes(x) ?? false;
      Object.assign(state.draft,{what:was?.accounting_class ?? (service ? 'EXPENSE' : ''),tool:has('EQUIPMENT'),from:'',stop:false,
        uses:{buy:!!was?.can_buy,sell:!!was?.can_sell,make:!!was?.can_manufacture,used:has('RAW_MATERIAL'),pack:has('PACKAGING'),rent:!!was?.can_rent,maintain:!!was?.can_maintain},
        // Sellable but not sold at the moment stays so: the page never drops what it cannot show.
        sellable:has('SELLABLE'),kept:!was ? '' : was.tracking_mode==='LOT' ? was.expiry_required ? 'EXPIRY' : 'LOT' : was.tracking_mode,
        // Few people have a view on averages, so the engine's own default stands there until somebody changes it.
        cost:!was || was.stock_cost_per_site ? 'costSite' : 'costAll',bought:was?.purchase_uom_id ?? item.base_uom_id,sold:was?.sales_uom_id ?? item.base_uom_id});
    },
    uses:s=>[s.can_buy && 'buy',s.can_sell && 'sell',s.can_manufacture && 'make',s.roles.includes('RAW_MATERIAL') && 'used',s.roles.includes('PACKAGING') && 'pack',s.can_rent && 'rent',s.can_maintain && 'maintain'].filter(Boolean),
    tell:s=>s.state==='SUSPENDED' ? t('ap.goods.aside') : [t('ap.goods.'+s.accounting_class),...goods.uses(s).map(x=>t('ap.goods.'+x))].join(' · '),
    list(more={}) { state.draft={find:draft.find,...more}; Object.assign(state,{one:null,error:null,once:{}}); void work(()=>goods.load()); },
    view() {
      if (draft.item && state.one) return goods.one();
      if (!state.book) return wrap(again());
      const {items,can_set:may}=state.book;
      const list=el('div');
      // Typing redraws the list alone, so the cursor and a half-written Bangla letter stay in the box.
      const show=()=>{
        const plain=x=>latinDigits(x).trim().toLowerCase(), wanted=plain(draft.find ?? ''), found=items.filter(x=>plain(displayName(x.item_label)).includes(wanted)), shown=state.all ? found : found.slice(0,25);
        const word=x=>!may ? 'ap.goods.look' : x.revision ? 'ap.desk.change' : 'ap.goods.set';
        list.replaceChildren(shown.length ? el('ul',{className:'ap-rows'},shown.map(x=>el('li',{className:'ap-report-row'},
          el('div',{},el('strong',{text:displayName(x.item_label)}),el('small',{className:'ap-card-note',text:[x.now ? goods.tell(x.now) : x.next ? '' : t('ap.goods.unsaid'),
            x.next ? t('ap.goods.next',{time:stamp(x.next.effective_from),what:goods.tell(x.next)}) : ''].filter(Boolean).join(' · ')})),
          button(word(x),()=>{ state.draft={find:draft.find,item:x.item_id}; Object.assign(state,{error:null,once:{}}); void work(()=>goods.load()); },{'aria-label':t(word(x))+' · '+displayName(x.item_label)}))))
          : el('p',{className:'ap-note',text:t('ap.empty')}),...(found.length>shown.length ? [button('ap.moreRows',()=>{ state.all=true; show(); },{text:t('ap.moreRows',{n:found.length-shown.length})})] : []));
      };
      show();
      return wrap(draft.saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.goods.saved',{name:draft.saved})}) : null,el('p',{className:'ap-lead',text:t('ap.goods.lead')}),
        may ? null : el('p',{className:'ap-note',text:t('ap.goods.readOnly')}),
        items.length>8 ? field('find',t('ap.goods.find'),el('input',{id:'find',type:'search',autocomplete:'off',value:draft.find ?? '',oninput:e=>{ draft.find=e.target.value; show(); }})) : null,list,again());
    },
    one() {
      const {item,can_set:may,makes,versions}=state.one, name=displayName(item.item_label), was=item.next ?? item.now, off=was?.state==='SUSPENDED', fixed=x=>item.fixed.includes(x);
      const back=button('ap.back',()=>goods.list()), service=item.item_kind==='SERVICE', time=at=>stamp(at)+' · '+t('ap.dhaka');
      const unit=id=>unitName(item.units.find(u=>u.uom_id===id)?.unit ?? '');
      const head=el('section',{className:'ap-card'},el('strong',{text:name}),facts([['ap.opt.today',item.now ? goods.tell(item.now) : t('ap.goods.unsaid')],['ap.goods.unit',unit(item.base_uom_id)]]),
        item.next ? el('p',{text:t('ap.goods.next',{time:time(item.next.effective_from),what:goods.tell(item.next)})}) : null);
      const old=(versions ?? []).filter(v=>v.revision!==item.now?.revision && v.revision!==item.next?.revision);
      const before=old.length ? [el('h3',{className:'ap-h',text:t('ap.goods.before')}),el('ul',{className:'ap-rows'},old.map(v=>el('li',{className:'ap-report-row'},el('strong',{text:goods.tell(v)}),el('small',{className:'ap-card-note',text:time(v.effective_from)}))))] : null;
      if (!may || !on('set_item_settings')) return wrap(head,el('p',{className:'ap-note',text:t('ap.goods.readOnly')}),before,back);
      // The first word counts at once. Every later one starts after the one before it, which is why it names a moment just ahead.
      const start=()=>{
        const at=draft.from ? later('from') : new Date(clock()+(item.revision ? 2000 : -1000)).toISOString();
        return !at ? say('ap.desk.fromRule') : item.starts_after && Date.parse(at)<=Date.parse(item.starts_after) ? say('ap.goods.nextSet') : at;
      };
      const from=[item.next ? el('p',{className:'ap-note',text:t('ap.goods.nextSet')}) : null,
        item.revision ? field('from',t('ws.field.effective_from')+' · '+t('ap.dhaka'),el('input',{id:'from',type:'datetime-local',value:draft.from ?? '',oninput:e=>{ draft.from=e.target.value; }}),item.next ? null : t('ap.opt.fromHint')) : null];
      const put=(op,input)=>{
        const effective_from=start();
        if (effective_from) void work(async()=>{
          await send(op,once(op+JSON.stringify([input,draft.from]),()=>({business_id:r.business,item_id:item.item_id,expected_revision:Number(item.revision),effective_from,...input})),state.scope);
          state.draft={find:draft.find,saved:name};
          Object.assign(state,{one:null,once:{}});
          await goods.load();
        });
      };
      if (draft.stop) return wrap(head,el('p',{className:'ap-lead',text:t('ap.goods.stopWhy')}),from,submit('ap.goods.stopNow',()=>put('set_item_aside',{})),button('ap.back',()=>{ draft.stop=false; state.error=null; draw(); }));
      const {uses}=draft, stocked=draft.what==='INVENTORY', tool=draft.what==='ASSET' || draft.tool;
      const choose=(id,word,list,hint,after=()=>{})=>field(id,t(word),select(id,list.map(x=>[x,t('ap.goods.'+x)]),draft[id],x=>{ draft[id]=x; after(); }),hint && t(hint));
      const told=(word,value)=>facts([[word,t('ap.goods.'+value)]]);
      const tick=(id,held)=>el('label',{className:'ap-field'},el('input',{type:'checkbox',id:'use-'+id,checked:uses[id],disabled:held,onchange:e=>{ uses[id]=e.target.checked; units(); }}),t('ap.goods.'+id));
      const noMake=!makes && !uses.make, list=item.units.map(u=>[u.uom_id,unitName(u.unit)]), box=el('div');
      const units=()=>box.replaceChildren(...(list.length<2 ? [] : [uses.buy && field('bought',t('ap.goods.buyUnit'),select('bought',list,draft.bought,x=>{ draft.bought=x; })),
        uses.sell && field('sold',t('ap.goods.sellUnit'),select('sold',list,draft.sold,x=>{ draft.sold=x; }))].filter(Boolean)));
      units();
      return wrap(head,
        service ? told('ap.goods.what','service') : fixed('accounting_class') ? told('ap.goods.what',draft.what) : choose('what','ap.goods.what',['INVENTORY','ASSET','EXPENSE'],'ap.goods.whatOnce',draw),
        el('fieldset',{className:'ap-card'},el('legend',{text:t('ap.goods.does')}),['buy','sell'].map(x=>tick(x)),service ? null : tick('make',noMake),tick('used'),service ? null : tick('pack'),tool ? ['rent','maintain'].map(x=>tick(x)) : null,
          !service && noMake ? [el('small',{text:t('ap.goods.makeOff')}),ctx.open({level:'b',business:r.business,hub:'SETTINGS',screen:'B58'},t('ap.screen.B58'))] : null),
        !stocked ? null : fixed('tracking_mode') ? told('ap.goods.kept',draft.kept) : choose('kept','ap.goods.kept',['BULK','LOT','EXPIRY'],'ap.goods.movedOnce'),
        !stocked ? null : fixed('stock_cost_per_site') ? told('ap.goods.cost',draft.cost) : choose('cost','ap.goods.cost',['costAll','costSite'],'ap.goods.movedOnce'),
        box,
        from,submit(off ? 'ap.goods.again' : 'ap.desk.save',()=>{
          if (!draft.what || stocked && !draft.kept || !draft.bought || !draft.sold) return say('ap.goods.pickAll');
          const roles=[uses.used && 'RAW_MATERIAL',(uses.sell || draft.sellable) && 'SELLABLE',uses.pack && 'PACKAGING',tool && 'EQUIPMENT'].filter(Boolean);
          if (!roles.length || uses.make && !roles.some(x=>x==='SELLABLE' || x==='RAW_MATERIAL')) return say('ap.goods.pickUse');
          put('set_item_settings',{roles,can_buy:uses.buy,can_sell:uses.sell,can_stock:stocked,can_manufacture:uses.make,can_rent:tool && uses.rent,can_maintain:tool && uses.maintain,accounting_class:draft.what,
            tracking_mode:!stocked ? 'BULK' : draft.kept==='EXPIRY' ? 'LOT' : draft.kept,expiry_required:stocked && draft.kept==='EXPIRY',stock_cost_per_site:stocked && draft.cost==='costSite',
            stock_uom_id:item.base_uom_id,purchase_uom_id:draft.bought,sales_uom_id:draft.sold});
        }),was && !off && on('set_item_aside') ? button('ap.goods.stop',()=>{ draft.stop=true; state.error=null; draw(); }) : null,before,back);
    }};

  // ------------------------------------------------------------------ B08: the units a company counts and weighs in (C-330, K-201)
  // The usual ones are one choice. What is asked for another one is asked in the words of a shop; a unit is never changed, so the page says that before it is made.
  const unit={
    async load() {
      const body=await ask('units');
      if (!Array.isArray(body.rows)) throw Error();
      state.units=body.rows.filter(x=>x?.kind==='UNIT' && uuid.test(x.id) && typeof x.code==='string');
      state.may=on('publish_unit') && await mayDo([catalog.ops.publish_unit.action]);
      state.ready=true;
    },
    // How small a part of one may be written: 1, 1.5, 1.25 or 1.125.
    part:n=>({n:code('1.'+(['','5','25','125'][n] ?? '1'.padStart(n,'0')))}),
    fine:n=>Number(n) ? t('ap.newUnit.yes',unit.part(n)) : t('ap.newUnit.no'),
    tell:(kind,n)=>[KINDS.includes(kind) ? t('ap.newUnit.'+kind) : '',n ? t('ap.newUnit.partly',unit.part(n)) : t('ap.newUnit.whole')].filter(Boolean).join(' · '),
    view() {
      const {units,may}=state, same=x=>units.some(u=>u.code.toLowerCase()===x.toLowerCase()), saved=units.find(u=>u.id===draft.saved);
      const at=op=>({...r,op,record:undefined}), open=Object.entries(UNITS).filter(([x])=>!same(x)), own=draft.unit==='*';
      const [kind,parts]=own ? [draft.kind,draft.parts] : UNITS[draft.unit] ?? [];
      const list=units.length ? [el('h3',{className:'ap-h',text:t('ap.newUnit.have')}),el('ul',{className:'ap-rows'},units.map(u=>el('li',{className:'ap-report-row'},el('strong',{text:unitName(u.code)}),
        el('small',{className:'ap-card-note',text:unit.tell(u.dimension,u.unit_precision)}))))] : el('p',{className:'ap-note',text:t('ap.newUnit.none')});
      // The form for "how many of one are in the other" asks more than a shopkeeper can answer, so nobody is sent there from here.
      const next=saved && on('register_item',catalog.screens?.items) ? ctx.open({...at('register_item'),screen:r.level==='o' ? undefined : 'B06'},t('ap.newUnit.item')) : null;
      const told=saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.newUnit.saved',{name:unitName(saved.code)})}) : null;
      if (!may) return wrap(el('p',{className:'ap-note',text:t('ap.newUnit.readOnly')}),list,again());
      return wrap(told,next,el('p',{className:'ap-lead',text:t('ap.newUnit.lead')}),
        field('unit',t('ap.newUnit.which'),select('unit',[...open.map(([x])=>[x,unitName(x)]),['*',t('ap.newUnit.other')]],draft.unit,x=>{ state.draft={unit:x}; state.error=null; draw(); })),
        own ? [field('name',t('ap.newUnit.name'),el('input',{id:'name',type:'text',maxlength:24,autocomplete:'off',autocapitalize:'none',value:draft.name ?? '',oninput:e=>{ draft.name=e.target.value; }}),t('ap.newUnit.nameHint')),
          field('kind',t('ap.newUnit.kind'),select('kind',KINDS.map(x=>[x,t('ap.newUnit.'+x)]),draft.kind,x=>{ draft.kind=x; })),
          field('parts',t('ap.newUnit.parts'),select('parts',['0','1','2','3'].map(x=>[x,unit.fine(x)]),draft.parts,x=>{ draft.parts=x; }))]
          : kind ? facts([['ap.newUnit.kind',t('ap.newUnit.'+kind)],['ap.newUnit.parts',unit.fine(parts)]]) : null,
        draft.unit ? [el('p',{className:'ap-note',text:t('ap.newUnit.forGood')}),submit('ap.newUnit.add',()=>{
          const name=own ? latinDigits(draft.name ?? '').trim().replace(/\s+/g,'-') : draft.unit;
          if (!/^[A-Za-z][A-Za-z0-9_./-]{0,23}$/.test(name)) return say('ap.newUnit.nameRule');
          if (own && (!draft.kind || !draft.parts)) return say('ap.goods.pickAll');
          if (same(name)) return say('ap.no.unitTwice');
          void work(async()=>{
            const {unit_id}=await send('publish_unit',{unit_code:name,dimension:own ? draft.kind : kind,precision:Number(own ? draft.parts : parts)});
            state.draft={saved:unit_id};
            await unit.load();
          });
        })] : null,list,again());
    }};

  // ------------------------------------------------------------------ B17: orders, the approval of one, and giving it
  // What was asked and not yet used comes back from the server, so a closed page loses no approval.
  const openRequests=(rows,part)=>(rows ?? []).filter(x=>(openRequest(x) || lapsed(x)) && uuid.test(x.request_id) && x[part]);
  // Approved, and still of no use: the server does not take this approval.
  const useless=x=>lapsed(x) ? 'ap.desk.askAgain' : x?.payment_not_for_bill===true ? 'ap.no.payOther' : x?.vote_not_counted===true ? 'ap.cost.lost' : BACK_WHY[x?.why_not] ?? RECIPE_WHY[x?.stale] ?? null;
  // Who asked may open it, and once it is approved also who the server says can finish it: somebody with the right who did not approve it.
  const askedCards=(title,rows,line,open,dead=useless)=>rows.length ? el('div',{className:'ap-desk-asked'},el('h3',{className:'ap-h',text:t(title)}),
    el('ul',{className:'ap-cards'},rows.map(x=>{
      const text=[el('span',{className:'ap-row-name'},...line(x)),el('span',{className:'ap-chip',text:t('ap.desk.asked.'+x.state)})];
      const may=x.mine || x.state==='APPROVED' && x.can_finish===true;
      return el('li',{},may ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>open(x)},...text) : el('div',{className:'ap-row'},...text),
        dead(x) ? el('small',{className:'ap-card-note',text:t(dead(x))}) : x.mine ? null : el('small',{className:'ap-card-note',text:t(may ? 'ap.desk.youFinish' : 'ap.desk.askerFinishes')}));
    }))) : null;
  const askedOrders=open=>askedCards('ap.desk.askedOrders',state.requests ?? [],x=>[el('strong',{text:publicName(x.supplier_label)}),' · ',money(orderTotal(x.order.lines),x.order.currency),
    el('small',{className:'ap-card-note',text:[publicName(x.entity_label),stamp(x.asked_at)].join(' · ')})],open);
  const stateWord=x=>has('ap.desk.order.'+x) ? t('ap.desk.order.'+x) : '';
  const orderLine=(x,...extra)=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(x.item_label)}),
    el('small',{className:'ap-card-note',text:[t('ap.desk.ordered')+' '+digits(x.ordered)+' '+unitName(x.unit),t('ap.desk.received')+' '+digits(x.received),
      t('ap.desk.left')+' '+digits(x.remaining)].join(' · ')})),...extra);
  async function orderList(scope,after) {
    const body=await ask('purchase_orders',after?{after_po_id:after}:{},scope);
    if (!Array.isArray(body.rows) || !body.rows.every(x=>uuid.test(x?.po_id) && typeof x.order_code==='string')) throw Error();
    state.orders=[...(after?state.orders:[]),...body.rows];
    state.next=body.next_after ?? null;
    state.requests=openRequests(body.requests,'order');
  }
  const orderCards=(list,open)=>el('ul',{className:'ap-cards'},list.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>open(x)},
    el('span',{className:'ap-row-name'},el('strong',{text:code(x.order_code)}),' · ',displayName(x.supplier_label,'ap.desk.supplier'),
      el('small',{className:'ap-card-note',text:[x.direct ? t('ap.read.direct_purchases') : '',stamp(x.ordered_at),x.total===undefined?'':money(x.total,x.currency)].filter(Boolean).join(' · ')})),
    el('span',{className:'ap-chip',text:stateWord(x.state)})))));
  const moreOrders=scope=>state.next ? button('ap.desk.older',()=>void work(()=>orderList(scope,state.next))) : null;
  // Goods with a price, asked and checked in one way for an order and for a purchase at the market.
  const takeGoods=rows=>{ state.itemRows=rows; state.goods=ctx.requestGoods(rows).filter(x=>uuid.test(x.id) && uuid.test(x.base_uom_id)); };
  const unitsOf=g=>[{id:g.base_uom_id,label:g.base_unit,precision:g.precision},...ctx.itemConversions(g,state.itemRows).filter(c=>c.to_uom_id===g.base_uom_id && uuid.test(c.from_uom_id))
    .map(c=>({id:c.from_uom_id,label:c.from_unit,precision:state.itemRows.find(u=>u.kind==='UNIT' && u.id===c.from_uom_id)?.unit_precision ?? 12}))]
    .filter((u,i,all)=>all.findIndex(o=>o.id===u.id)===i);
  const cleaned=lines=>lines.map((x,i)=>({line_key:String(i+1),item_id:x.item,uom_id:x.unit,qty:x.qty,unit_price:x.price}));
  const linesTotal=lines=>lines.every(x=>validRequestQuantity(x.qty) && validPrice(x.price)) ? orderTotal(cleaned(lines)) : null;
  const linesFit=lines=>{
    for (const x of lines) {
      const g=state.goods.find(g=>g.id===x.item), u=g && unitsOf(g).find(u=>u.id===x.unit);
      if (!u) return say('ap.choose');
      if (!validRequestQuantity(x.qty)) return say('ap.qtyRule');
      if (!validRequestQuantity(x.qty,u.precision)) return say('ap.unitScale',{n:u.precision});
      if (!validPrice(x.price)) return say('ap.desk.priceRule');
    }
    return true;
  };
  // Goods kept by lot come in with the number on the pack, and with its date where the item asks for one. The server says which goods these are.
  const lotFields=(good,x,id)=>good?.by_lot!==true ? null : [field(id+'lot',t('ap.make.lot'),el('input',{id:id+'lot',type:'text',maxlength:160,autocomplete:'off',value:x.lot ?? '',oninput:e=>{ x.lot=latinDigits(e.target.value.trim()); }}),t('ap.make.lotHint')),
    field(id+'expiry',t('ap.make.expiry'),el('input',{id:id+'expiry',type:'date',value:x.expiry ?? '',oninput:e=>{ x.expiry=e.target.value; }}),good.expiry_required===true ? null : t('ap.lot.mayBlank'))];
  const lineSummary=(lines,currency,more=()=>'')=>lines.map((x,i)=>{
    const g=state.goods?.find(g=>g.id===x.item_id);
    return el('div',{className:'ap-buy-summary'},el('strong',{text:num(i+1)+' · '+displayName(g?.label)}),
      el('span',{text:digits(x.qty)+' '+unitName(g && unitsOf(g).find(u=>u.id===x.uom_id)?.label)+' × '+money(x.unit_price,currency)}),more(x) ? el('small',{text:more(x)}) : null);
  });
  const lineFields=(lines,currency,reckon,more=()=>null)=>[...lines.map((x,i)=>{
    const g=state.goods.find(g=>g.id===x.item), id='line-'+i+'-';
    const pick=select(id+'item',state.goods.map(g=>[g.id,displayName(g.label)]),x.item,value=>{ x.item=value; x.unit=state.goods.find(g=>g.id===value)?.base_uom_id; delete x.lot; delete x.expiry; draw(); });
    const qty=numeric(id+'qty',x.qty,value=>{ x.qty=value; reckon(); });
    return el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ws.field.item_id')+' '+num(i+1)}),
      field(id+'item',t('ws.field.item_id'),pick),g ? null : productFinder(ctx,pick,qty),
      g && unitsOf(g).length>1 ? field(id+'unit',t('ap.desk.unit'),select(id+'unit',unitsOf(g).map(u=>[u.id,unitName(u.label)]),x.unit,value=>{ x.unit=value; })) : null,
      field(id+'qty',t('ws.field.qty')+(g && unitsOf(g).length===1 ? ' · '+unitName(g.base_unit) : ''),qty),
      field(id+'price',t('ap.desk.price')+(currency ? ' · '+taka(currency) : ''),numeric(id+'price',x.price,value=>{ x.price=value; reckon(); })),more(x,id),
      lines.length>1 ? button('ap.removeItem',()=>{ lines.splice(i,1); draw(); }) : null);
  }),lines.length<1000 ? button('ap.addItem',()=>{ lines.push({}); draw(); }) : null];
  // What the server says now about the request this page waits for.
  // Another person's request is not in the reader's own list, and is not the reader's to change.
  const theirs=()=>state.request?.mine===false;
  const checkAsked=()=>theirs() ? null : button('ap.desk.checkApproval',()=>void work(async()=>{
    state.request=(await ask('my_requests')).rows.find(x=>x?.id===draft.request) ?? null;
  }));
  const writing=r.op!=='purchase_orders', billing=r.op==='b04_match_supplier_invoice';
  // The list of suppliers carries `name`; the reads of a page say `supplier_label`.
  const sellers=rows=>ctx.activeSuppliers(rows).map(x=>({id:x.id,label:x.name}));
  const orders={
    async load() {
      if (!writing) await orderList();
      else {
        const [parties,items]=[await ask('parties'),await ask('items')];
        takeGoods(items.rows);
        if (catalog.ops.purchase_orders?.outcome==='SUPPORTED') {
          // Who may not read orders has none of their own here. Any other failure is shown: an approval could be hidden behind it.
          try { await orderList(); } catch (error) { if (error?.failure?.failed!==403) throw error; }
        }
        state.suppliers=sellers(parties.rows);
        // Opened from a supplier's own page: that supplier is chosen already, and can be changed.
        if (state.suppliers.some(x=>x.id===r.record)) state.draft.supplier ??= r.record;
      }
      state.ready=true;
    },
    view() { return writing ? orders.form() : orders.list(); },
    list() {
      if (state.order) return wrap(button('ap.back',()=>{ state.order=null; draw(); }),el('h3',{className:'ap-h',text:code(state.order.order_code)}),
        state.order.direct ? el('p',{className:'ap-lead',text:t('ap.read.direct_purchases')}) : null,
        facts([['ap.desk.supplier',publicName(state.order.supplier_label)],['ap.desk.entity',publicName(state.order.entity_label)],['ap.desk.orderedAt',stamp(state.order.ordered_at)],
          ['ap.desk.state',stateWord(state.order.state)],['ap.desk.total',state.order.total===undefined?'':money(state.order.total,state.order.currency)],
          ['ap.desk.limit',state.order.approved_limit===undefined?'':money(state.order.approved_limit,state.order.currency)]]),
        el('ul',{className:'ap-rows'},state.order.rows.map(x=>orderLine(x,x.unit_price===undefined?null:el('strong',{text:money(x.unit_price,state.order.currency)})))));
      const writer={...r,op:'b04_authorize_purchase'};
      return wrap(on('b04_authorize_purchase') ? ctx.open(writer,t('ap.desk.newOrder')) : null,
        on('b04_authorize_purchase') ? askedOrders(()=>ctx.go(writer)) : null,
        state.orders.length ? orderCards(state.orders,x=>void work(async()=>{ state.order=await ask('purchase_orders',{po_id:x.po_id}); })) : t('ap.desk.noOrder'),
        moreOrders(),button('ap.again',()=>void work(()=>orderList())));
    },
    form() {
      const entity=ctx.entities.find(x=>x.id===(draft.asked?.entity_id ?? ctx.entity ?? draft.entity));
      if (state.done) return done('ap.desk.orderGiven',state.done,ctx.open({...r,op:'purchase_orders'},t('ap.screen.B17')),
        button('ap.desk.newOrder',()=>{ cache.delete(key); draw(); }));
      if (!on('b04_authorize_purchase')) return wrap(t('ap.denied'));
      const lines=draft.lines ??= [{}];
      const locked=!!draft.asked;
      const total=()=>linesTotal(lines);
      const order=()=>{
        if (!entity || !/^[A-Z]{3}$/.test(entity.currency ?? '')) return say('ap.desk.entityRule');
        if (!draft.supplier) return say('ap.desk.supplierRule');
        if (!linesFit(lines)) return null;
        const sum=total();
        if (!sum) return say('ap.no.rounding');
        const limit=draft.limit || approvalLimit(sum);
        if (!/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/.test(limit) || whole(limit)<whole(sum)) return say('ap.no.limit');
        return {entity_id:entity.id,supplier_id:draft.supplier,currency:entity.currency,approved_limit:limit,lines:cleaned(lines)};
      };
      const summary=input=>el('section',{className:'ap-card'},facts([['ap.desk.entity',displayName(entity.label)],
        ['ap.desk.supplier',displayName(state.suppliers.find(x=>x.id===input.supplier_id)?.label,'ap.desk.supplier')],
        ['ap.desk.total',money(orderTotal(input.lines),input.currency)],['ap.desk.limit',money(input.approved_limit,input.currency)]]),
        lineSummary(input.lines,input.currency));
      if (locked) return wrap(summary(draft.asked),waiting(state.request,[checkAsked(),
          submit('ap.desk.giveOrder',()=>void work(async()=>{
            state.done=await send('b04_authorize_purchase',draft.asked);
            state.draft={};
          }))]),
        theirs() ? button('ap.back',()=>{ state.draft={}; Object.assign(state,{request:null,error:null}); draw(); }) : button('ap.buy.change',()=>{
          const {supplier_id,entity_id,approved_limit,lines}=draft.asked;
          Object.assign(draft,{supplier:supplier_id,entity:entity_id,limit:approved_limit,lines:lines.map(x=>({item:x.item_id,unit:x.uom_id,qty:x.qty,price:x.unit_price}))});
          delete draft.asked;
          delete draft.request;
          state.request=null;
          state.error=null;
          draw();
        }),
        el('small',{text:t('ap.desk.sameOrder')}));
      if (!state.suppliers.length || !state.goods.length) return wrap(t(state.suppliers.length?'ap.desk.noGoods':'ap.desk.noSupplier'),
        ctx.open(state.suppliers.length?{...r,hub:'ITEMS',screen:'B06',op:undefined}:{...r,hub:'PARTIES',screen:'B11',op:undefined},t(state.suppliers.length?'ap.screen.B06':'ap.screen.B11')));
      const sumText=()=>{ const n=total(); return n && entity ? t('ap.desk.total')+' '+money(n,entity.currency) : ''; };
      const sum=el('strong',{className:'ap-desk-total','aria-live':'polite',text:sumText()});
      const reckon=()=>{ sum.textContent=sumText(); };
      return wrap(askedOrders(x=>{ Object.assign(draft,{asked:x.order,request:x.request_id}); state.request=x; state.error=null; draw(); }),
        ctx.entity ? null : field('entity',t('ap.desk.entity'),select('entity',ctx.entities.map(x=>[x.id,displayName(x.label)]),draft.entity,id=>{ draft.entity=id; draw(); })),
        field('supplier',t('ap.desk.supplier'),select('supplier',state.suppliers.map(x=>[x.id,displayName(x.label,'ap.desk.supplier')]),draft.supplier,id=>{ draft.supplier=id; })),
        lineFields(lines,entity?.currency,reckon),sum,
        field('limit',t('ap.desk.limit'),numeric('limit',draft.limit,value=>{ draft.limit=value; }),t('ap.desk.limitHint')),until(),
        submit('ap.desk.ask',()=>{
          const input=order();
          if (!input) return;
          if (!later('until')) return say('ap.desk.untilRule');
          const body=once('ask',()=>({...input,valid_until:later('until')}));
          // A changed order is another request, never a repeat of the last one.
          if (JSON.stringify({...input,valid_until:0})!==JSON.stringify({...body,valid_until:0})) { state.once={}; Object.assign(body,{...input,valid_until:later('until')}); }
          void work(async()=>{
            const receipt=await send('request_purchase_approval',body);
            Object.assign(draft,{asked:input,request:receipt.approval_request_id});
            state.once={};
          });
        }));
    }};

  // ------------------------------------------------------------------ B18, S07: goods arrive at one site
  const CONDITIONS=['ACCEPTED','DAMAGED','REJECTED','HOLD'];
  const receive={
    async load() {
      const site=r.site ?? state.draft.site ?? (ctx.sites.length===1 ? ctx.sites[0].id : null);
      Object.assign(state,{ready:true,site,scope:null,orders:[]});
      if (!site) return;
      state.scope=await scopeOf('SITE',site);
      if (!state.scope) return;
      await orderList(state.scope);
      if (state.draft.po) await receive.pick(state.draft.po);
    },
    async pick(po) {
      const body=await ask('purchase_orders',{po_id:po},state.scope);
      if (!Array.isArray(body.rows) || !Array.isArray(body.notes) || !Array.isArray(body.places)) throw Error();
      forGoods(body);
      if (state.draft.po!==po) Object.assign(state.draft,{po,lines:body.rows.map(x=>({line:x.po_line_id,condition:'ACCEPTED',place:body.places.length===1?body.places[0].location_id:''})),
        note:body.notes.length===1?body.notes[0].note_id:'',noteNo:'',above:false,counted:false,actual:undefined,actualSet:false});
      state.order=body;
    },
    view() {
      const siteField=r.site ? null : field('site',t('ap.site'),select('site',ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')]),state.site,
        id=>{ state.draft={site:id}; state.order=null; void work(()=>receive.load()); }));
      if (state.done) return done(state.doneWord,state.done,ctx.open({...r,op:undefined,record:undefined},t('ap.report.receipts')),
        button('ap.desk.another',()=>{ cache.delete(key); draw(); }));
      if (!state.site) return wrap(ctx.sites.length ? siteField : t('ap.sitesNone'));
      if (!state.scope) return wrap(siteField,el('p',{className:'ap-note',text:t('ap.desk.noPlace')}),button('ap.again',()=>void work(()=>receive.load())));
      if (!state.order) {
        const open=state.orders.filter(x=>['ORDERED','PART_RECEIVED'].includes(x.state));
        return wrap(siteField,el('p',{className:'ap-lead',text:t('ap.desk.pickOrder')}),
          open.length ? orderCards(open,x=>void work(()=>receive.pick(x.po_id))) : t('ap.desk.noOpenOrder'),moreOrders(state.scope),
          button('ap.again',()=>void work(()=>orderList(state.scope))));
      }
      const {rows,notes,places}=state.order;
      const byLine=id=>rows.find(x=>x.po_line_id===id);
      const back=button('ap.back',()=>{ state.order=null; state.error=null; state.draft={site:draft.site}; draw(); });
      const above=openRequests(state.order.requests,'receipt').filter(x=>x.receipt.po_id===state.order.po_id);
      const goods=x=>x.receipt.receipt_lines.map(z=>displayName(byLine(z.po_line_id)?.item_label)+' '+digits(z.qty_received)+' '+unitName(byLine(z.po_line_id)?.unit)).join(', ');
      const head=[siteField,el('h3',{className:'ap-h',text:code(state.order.order_code)+' · '+displayName(state.order.supplier_label,'ap.desk.supplier')})];
      if (!places.length) return wrap(...head,el('p',{className:'ap-note',text:t('ap.desk.noStore')}),back);
      const build=()=>{
        // The field has minutes only. Untouched it means now: a cut minute would lie before an order given seconds ago.
        const at=draft.actualSet ? instantOf('actual') : new Date(clock()-2000).toISOString();
        if (!at || Date.parse(at)>clock()) return say('ap.no.future');
        if (!draft.note && !validNoteNumber(draft.noteNo)) return say('ap.desk.noteRule');
        const used=draft.lines.filter(x=>x.qty);
        if (!used.length) return say('ap.desk.qtyNone');
        for (const x of used) {
          if (!validRequestQuantity(x.qty)) return say('ap.qtyRule');
          if (!x.place) return say('ap.desk.storeRule');
          // Goods kept by lot come in under the lot written on them. What is sent back at the door may go without.
          const line=byLine(x.line), good=line.by_lot===true && x.condition==='ACCEPTED';
          if (line.by_lot===true && (good || x.lot || x.expiry) && !LOT_CODE.test(x.lot ?? '')) return say('ap.make.lotRule');
          if (good && line.expiry_required===true && !x.expiry) return say('ap.make.expiryRule');
        }
        return {actual_at:at,receipt_lines:used.map(x=>({po_line_id:x.line,uom_id:byLine(x.line).uom_id,location_id:x.place,qty_received:x.qty,condition:x.condition,
          ...(byLine(x.line).by_lot===true && x.lot ? {lot_code:x.lot,...(x.expiry ? {expiry_date:x.expiry} : {})} : {})}))};
      };
      // The paper first: the note is opened and registered for this order at this site, then the receipt names it.
      const noteId=async()=>{
        if (draft.note) return draft.note;
        const note_no=draft.noteNo, stampNote=draft.paper?.no===note_no && draft.paper.po===draft.po ? draft.paper : draft.paper={no:note_no,po:draft.po};
        placeFor(stampNote);
        stampNote.intent ??= (await send('open_delivery_note',{po_id:draft.po,note_no,expires_at:stampNote.expires ??= new Date(clock()+3600000).toISOString()},state.scope)).intent_id;
        const {artifact_id}=await send('register_delivery_note',{intent_id:stampNote.intent,po_id:draft.po,note_no,captured_at:stampNote.at ??= new Date(clock()-5000).toISOString()},state.scope);
        return draft.note=artifact_id;
      };
      if (state.review) {
        const input=state.review;
        const save=()=>void work(async()=>{
          const receipt={po_id:draft.po,note_id:await noteId(),...input};
          try { state.done=await send('b04_record_receipt_evidence',receipt,state.scope); }
          catch (error) {
            const reason=error?.reply?.body?.reason;
            if (reason==='RECEIPT_ABOVE_ORDER_HELD') draft.above=true;
            // Counted since, or the one who agreed no longer may: the approval of before is of no use, another one is asked for.
            if (['RECEIPT_BEFORE_COUNT_HELD','approval_reviewer_no_longer_authorized'].includes(reason)) { Object.assign(draft,{above:true,asked:false}); state.request=null; }
            if (reason==='RECEIPT_BEFORE_COUNT_HELD') draft.counted=true;
            throw error;
          }
          // Only accepted goods stand as stock. The last sentence says what happened to these goods.
          const good=input.receipt_lines.filter(x=>x.condition==='ACCEPTED').length;
          state.doneWord='ap.desk.'+(good===input.receipt_lines.length ? 'receiptSaved' : good ? 'receiptPart' : 'receiptNone');
          state.draft={};
        });
        return wrap(...head,el('section',{className:'ap-card'},facts([['ap.desk.note',code(notes.find(x=>x.note_id===draft.note)?.note_no ?? draft.noteNo)],['ap.desk.arrived',stamp(input.actual_at)+' · '+t('ap.dhaka')]]),
          input.receipt_lines.map(x=>el('div',{className:'ap-buy-summary'},el('strong',{text:displayName(byLine(x.po_line_id).item_label)}),
            el('span',{text:digits(x.qty_received)+' '+unitName(byLine(x.po_line_id).unit)}),el('small',{text:[t('ap.desk.condition.'+x.condition),publicName(places.find(p=>p.location_id===x.location_id)?.location_code),lotText(x)].filter(Boolean).join(' · ')})))),
          draft.above ? el('section',{className:'ap-card'},el('strong',{text:t(draft.counted ? 'ap.desk.countedTitle' : 'ap.desk.aboveTitle')}),
            draft.counted ? el('p',{text:t('ap.desk.countedWhy')}) : null,
            on('request_receipt_approval') && !draft.asked ? [until(),submit('ap.desk.ask',()=>{
              if (!later('until')) return say('ap.desk.untilRule');
              const body=once('ask',()=>({po_id:draft.po,note_id:draft.note,...input,valid_until:later('until')}));
              void work(async()=>{
                try { await send('request_receipt_approval',body); }
                catch (error) {
                  if (error?.reply?.status===403) error.word='ap.desk.aboveWho';   // a grant for one site does not ask for the company
                  throw error;
                }
                state.once={};
                draft.asked=true;
              });
            })] : el('p',{text:t(state.request?.state==='APPROVED' ? 'ap.desk.approved' : 'ap.desk.waitingWhy')})) : null,
          draft.above && state.request?.state!=='APPROVED' ? button('ap.desk.saveReceipt',save,{disabled:offline()}) : submit('ap.desk.saveReceipt',save),
          draft.asked ? null : button('ap.buy.change',()=>{ state.review=null; state.error=null; Object.assign(draft,{above:false,counted:false}); draw(); }));
      }
      return wrap(...head,askedCards('ap.desk.receiptAsked',above,x=>[el('strong',{text:goods(x)}),el('small',{className:'ap-card-note',text:stamp(x.asked_at)})],x=>{
          // Exactly what was asked, to the second: another moment of arrival would be another receipt.
          const {receipt_lines,actual_at,note_id}=x.receipt;
          Object.assign(draft,{note:note_id,above:true,asked:true});
          state.review={actual_at,receipt_lines};
          state.request=x;
          state.error=null;
          draw();
        }),
        notes.length ? field('note',t('ap.desk.note'),el('select',{id:'note',onchange:e=>{ draft.note=e.target.value; draw(); }},el('option',{value:'',text:t('ap.desk.newNote'),selected:!draft.note}),
          notes.map(x=>el('option',{value:x.note_id,text:code(x.note_no)+' · '+stamp(x.registered_at),selected:draft.note===x.note_id})))) : null,
        draft.note ? null : field('noteNo',t('ap.desk.noteNo'),el('input',{id:'noteNo',type:'text',maxlength:160,autocomplete:'off',value:draft.noteNo ?? '',oninput:e=>{ draft.noteNo=latinDigits(e.target.value.trim()); }}),t('ap.desk.noteRule')),
        field('actual',t('ap.desk.arrived')+' · '+t('ap.dhaka'),moment('actual',0)),
        draft.lines.map((x,i)=>{
          const line=byLine(x.line), id='got-'+i+'-';
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:displayName(line.item_label)}),
            el('small',{className:'ap-card-note',text:[t('ap.desk.ordered')+' '+digits(line.ordered)+' '+unitName(line.unit),t('ap.desk.left')+' '+digits(line.remaining)].join(' · ')}),
            field(id+'qty',t('ap.desk.gotNow')+' · '+unitName(line.unit),numeric(id+'qty',x.qty,value=>{ x.qty=value; })),
            field(id+'condition',t('ap.desk.conditionTitle'),el('select',{id:id+'condition',onchange:e=>{ x.condition=e.target.value; }},CONDITIONS.map(c=>el('option',{value:c,text:t('ap.desk.condition.'+c),selected:x.condition===c})))),
            field(id+'place',t('ap.desk.store'),select(id+'place',places.map(p=>[p.location_id,publicName(p.location_code) || t('ap.desk.store')]),x.place,value=>{ x.place=value; })),
            lotFields(line,x,id),
            button(line.by_lot===true ? 'ap.lot.another' : 'ap.desk.split',()=>{ draft.lines.splice(i+1,0,{...x,qty:'',...(line.by_lot===true ? {lot:'',expiry:''} : {condition:'DAMAGED'})}); draw(); }));
        }),
        submit('ap.desk.reviewReceipt',()=>{ const input=build(); if (input) { state.review=input; state.error=null; draw(); } }),back);
    }};

  // ------------------------------------------------------------------ B30: one movement goes back whole, once
  const reverse={
    async load() {
      if (!r.record) { state.ready=true; return; }
      const input={business_id:r.business,...(r.site?{site_id:r.site}:{})};
      let body=await ask('stock_movements',input);
      for (let page=1;page<=20;page++) {
        state.row=body.rows.find(x=>x.movement_id===r.record) ?? null;
        if (state.row || body.next_page==null) break;
        body=await ask('stock_movements',{...input,page,as_of:body.as_of,snapshot:body.snapshot});
      }
      state.ready=true;
    },
    view() {
      const row=state.row;
      if (!row) return wrap(el('p',{className:'ap-lead',text:t('ap.desk.pickMovement')}),ctx.open({...r,op:undefined,record:undefined},t('ap.report.stock_movements')));
      // A delivery older than a settled count goes back beside its counted goods, and whoever approves reads which count that is (K-215). An approval that names
      // another count than the one that stands now is of no use any more, so it is asked for again.
      const seen=typeof row.counted_at==='string' ? row.counted_at : undefined, asked=row.request, other=!!asked && asked.counted_at!==undefined && (asked.counted_at ?? undefined)!==seen, live=openRequest(asked) && !other;
      const told=seen ? {counted_at:seen} : {};
      // A count that was settled while the page stood open: the page reads which one it is now, and asks with that.
      const sent=async(op,input)=>{
        try { await send(op,input); }
        catch (error) { if (error?.reply?.body?.reason==='STOCK_BEFORE_COUNT_HELD') { error.word='ap.desk.countedAnew'; await reverse.load(); } throw error; }
      };
      const card=el('section',{className:'ap-card'},el('strong',{text:displayName(row.item_label)}),facts([
        ['ws.field.qty',(row.direction==='IN'?'+':'−')+digits(row.quantity)+' '+unitName(row.unit)],['ap.site',publicName(row.site_label)],['ap.desk.store',publicName(row.location_code)],
        ['ap.desk.when',stamp(row.occurred_at)+' · '+t('ap.dhaka')],['ap.desk.countedAt',seen && stamp(seen)+' · '+t('ap.dhaka')],['ws.field.reason',asked?.reason]]),
        seen && !row.reversed_at ? el('div',{className:'ap-note',role:'note'},el('strong',{text:t('ap.desk.countedTitle')}),el('p',{text:t('ap.desk.countedBack')})) : null);
      const back=ctx.open({...r,op:undefined,record:undefined},t('ap.report.stock_movements'));
      if (row.reversed_at) return wrap(card,el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.desk.undone')}),back);
      if (!row.can_reverse && !seen) return wrap(card,el('p',{className:'ap-note',text:t(row.credited===true ? 'ap.no.goodsCredited' : row.returned===true ? 'ap.no.goodsSent' : row.billed===true ? 'ap.no.goodsBilled' : row.counted_after===true ? 'ap.no.beforeCount' : 'ap.no.source')}),back);
      if (live) return wrap(card,waiting(asked,asked.state==='APPROVED' && asked.review_id && on('b04_reverse_stock_movement') ? [submit('ap.desk.undoNow',()=>void work(async()=>{
        await sent('b04_reverse_stock_movement',{movement_id:row.movement_id,reason:asked.reason,evidence_id:asked.evidence_id,review_id:asked.review_id,...told});
        await reverse.load();
      }))] : []),button('ap.again',()=>void work(()=>reverse.load())),back);
      if (!on('request_stock_reversal') || !uuid.test(row.evidence_id)) return wrap(card,t('ap.denied'),back);
      return wrap(card,other ? el('p',{className:'ap-note',text:t('ap.desk.countedAnew')}) : asked ? waiting(asked) : null,el('p',{className:'ap-lead',text:t('ap.desk.undoWhy')}),
        field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:1000,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }})),until(),
        submit('ap.desk.ask',()=>{
          const reason=draft.reason?.trim();
          if (!reason) return say('ap.desk.reasonRule');
          if (!later('until')) return say('ap.desk.untilRule');
          const body=once('ask',()=>({movement_id:row.movement_id,reason,evidence_id:row.evidence_id,valid_until:later('until'),...told}));
          body.reason=reason;
          void work(async()=>{ await sent('request_stock_reversal',body); state.once={}; await reverse.load(); });
        }),back);
    }};
  // ------------------------------------------------------------------ B19, B41, B21: office work, done at one legal entity (K-144, K-145)
  const company={
    async find() {
      const entity=ctx.entity ?? state.draft.entity ?? (ctx.entities.length===1 ? ctx.entities[0].id : null);
      Object.assign(state,{ready:true,entity,scope:null,book:null,order:null});
      if (entity) state.scope=await scopeOf('ENTITY',entity) ?? ws.scope_id;
      return !!entity;
    },
    pick:()=>ctx.entity ? null : ctx.entities.length ? field('entity',t('ap.desk.entity'),select('entity',ctx.entities.map(x=>[x.id,displayName(x.label)]),state.entity,
      id=>{ state.draft={entity:id}; state.asked=null; void work(()=>PAGES[page].load()); })) : t('ap.empty')};
  const lists=(body,...names)=>{ if (!names.every(x=>Array.isArray(body?.[x]))) throw Error(); return forGoods(body); };
  const reasonField=()=>field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:500,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }}));
  const again=()=>button('ap.again',()=>void work(()=>PAGES[page].load()));
  const fresh=word=>button(word,()=>{ cache.delete(key); draw(); });

  // ------------------------------------------------------------------ B19: a supplier's bill, and the bills that wait for another person
  const billRead=input=>ask('supplier_invoices',{entity_id:state.entity,...input},state.scope);
  const bills={
    async load() {
      if (!await company.find()) return;
      await bills.more();
      if (billing && state.draft.po) await bills.pick(state.draft.po);
    },
    async more(after) {
      const body=lists(await billRead(after?{after_match_id:after}:{}),'rows','orders','answered');
      state.book=after ? {...body,rows:[...state.book.rows,...body.rows]} : body;
    },
    async pick(po) {
      const body=lists(await billRead({po_id:po}),'rows','receipt_lines');
      if (state.draft.po!==po) state.draft={entity:state.draft.entity,po,lines:{}};
      state.order=body;
    },
    // A posted bill and a held one get the same answer. Only the list of waiting bills tells them apart.
    async waits(id) {
      let after;
      for (let page=0;page<100;page++) {
        const body=lists(await billRead(after?{after_match_id:after}:{}),'rows'), row=body.rows.find(x=>x.match_id===id);
        if (row || !body.next_after) return row ?? null;
        after=body.next_after;
      }
      throw Error();
    },
    view() { return billing ? bills.form() : bills.list(); },
    why:row=>el('p',{className:'ap-note',text:t(refusalText(row.hold_reason,has))}),
    list() {
      const {rows,answered,next_after}=state.book ?? {};
      if (!state.entity) return wrap(company.pick());
      const row=state.bill;
      const name=x=>displayName(x.supplier_label,'ap.desk.supplier')+' · '+code(x.invoice_number);
      if (row) {
        const answer=(decision,more={})=>()=>{
          const reason=draft.reason?.trim();
          if (!reason) return say('ap.desk.billReason');
          void work(async()=>{
            await send('b04_resolve_invoice_match',{match_id:row.match_id,decision,reason,...more},state.scope);
            state.bill=null;
            delete draft.reason;
            await bills.load();
          });
        };
        const alike=row.similar ?? [], may=on('b04_resolve_invoice_match');
        return wrap(button('ap.back',()=>{ state.bill=null; state.error=null; draw(); }),el('h3',{className:'ap-h',text:name(row)}),bills.why(row),
          facts([['ap.desk.billDate',ctx.day(row.invoice_date)],['ap.desk.total',row.total ? money(row.total,row.currency) : ''],['ap.screen.B17',code(row.order_code)],['ap.desk.when',stamp(row.entered_at)]]),
          el('ul',{className:'ap-rows'},(row.lines ?? []).map(x=>el('li',{className:'ap-report-row'},el('strong',{text:displayName(x.item_label)}),
            facts([['ap.desk.bill',digits(x.qty)+' '+unitName(x.unit)+' × '+money(x.unit_price,row.currency)],['ap.desk.ordered',digits(x.ordered)+' '+unitName(x.unit)+' × '+money(x.order_price,row.currency)]])))),
          alike.length ? el('section',{className:'ap-card'},el('strong',{text:t('ap.desk.billAlike')}),alike.map(x=>el('p',{text:[code(x.invoice_number),ctx.day(x.invoice_date),
            x.total===undefined ? t('ap.desk.otherCompany') : money(x.total,row.currency)].filter(Boolean).join(' · ')}))) : null,
          row.mine ? el('p',{className:'ap-note',text:t('ap.desk.billMine')}) : !may || !row.can_withdraw ? el('p',{className:'ap-note',text:t('ap.denied')}) : [reasonField(),
            row.can_release ? submit('ap.desk.billOther',answer('RELEASE',{other_bill_ids:alike.map(x=>x.match_id)})) : null,
            button('ap.desk.billDrop',answer('WITHDRAW'),{disabled:offline()}),el('small',{text:t('ap.desk.billDropWhy')})]);
      }
      return wrap(company.pick(),on('b04_match_supplier_invoice') ? ctx.open({...r,op:'b04_match_supplier_invoice'},t('ap.desk.newBill')) : null,
        el('h3',{className:'ap-h',text:t('ap.read.supplier_invoices')}),
        rows.length ? el('ul',{className:'ap-cards'},rows.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ state.bill=x; delete draft.reason; draw(); }},
          el('span',{className:'ap-row-name'},el('strong',{text:name(x)}),el('small',{className:'ap-card-note',text:[ctx.day(x.invoice_date),x.total ? money(x.total,x.currency) : '',t(refusalText(x.hold_reason,has))].filter(Boolean).join(' · ')})),
          x.mine ? el('span',{className:'ap-chip',text:t('ap.desk.mine')}) : null)))) : t('ap.desk.noBillWaits'),
        next_after ? button('ap.desk.more',()=>void work(()=>bills.more(next_after))) : null,
        answered.length ? [el('h3',{className:'ap-h',text:t('ap.desk.billAnswered')}),el('ul',{className:'ap-rows'},answered.slice(0,20).map(x=>el('li',{className:'ap-report-row'},
          el('div',{},el('strong',{text:name(x)}),el('small',{className:'ap-card-note',text:[x.reason,stamp(x.answered_at)].filter(Boolean).join(' · ')})),
          el('span',{className:'ap-chip',text:t(x.decision==='RELEASE' ? 'ap.desk.billReleased' : 'ap.desk.billDropped')}))))] : null,
        again());
    },
    form() {
      if (state.done) return done(state.doneWord,state.done,state.held ? bills.why(state.held) : null,ctx.open({...r,op:'supplier_invoices'},t('ap.read.supplier_invoices')),fresh('ap.desk.newBill'));
      if (!on('b04_match_supplier_invoice')) return wrap(t('ap.denied'));
      if (!state.entity) return wrap(company.pick());
      const order=state.order;
      if (!order) return wrap(company.pick(),el('p',{className:'ap-lead',text:t('ap.desk.pickBillOrder')}),
        state.book.orders.length ? el('ul',{className:'ap-cards'},state.book.orders.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>void work(()=>bills.pick(x.po_id))},
          el('span',{className:'ap-row-name'},el('strong',{text:code(x.order_code)}),' · ',displayName(x.supplier_label,'ap.desk.supplier'),el('small',{className:'ap-card-note',text:stamp(x.ordered_at)})))))) : t('ap.desk.noBillOrder'),
        state.book.more_orders ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,again());
      const lines=order.rows.map(row=>({row,got:order.receipt_lines.filter(x=>x.po_line_id===row.po_line_id)})).filter(x=>x.got.length);
      const entry=id=>draft.lines[id] ??= {};
      const priced=()=>lines.map(({row})=>({row,...entry(row.po_line_id)})).filter(x=>x.qty || x.price);
      const total=()=>{ const list=priced(); return list.every(x=>validRequestQuantity(x.qty) && validPrice(x.price)) ? orderTotal(list.map(x=>({qty:x.qty,unit_price:x.price}))) : null; };
      const head=[el('h3',{className:'ap-h',text:code(order.order_code)+' · '+displayName(order.supplier_label,'ap.desk.supplier')})];
      const back=button('ap.back',()=>{ state.order=null; state.error=null; state.draft={entity:draft.entity}; void work(()=>bills.load()); });
      if (!lines.length) return wrap(...head,t('ap.desk.noBillOrder'),back);
      if (state.review) {
        const input=state.review;
        return wrap(...head,el('section',{className:'ap-card'},facts([['ap.desk.billNo',code(input.invoice_number)],['ap.desk.billDate',ctx.day(input.invoice_date)],['ap.desk.total',money(total(),input.currency)]]),
          input.invoice_lines.map(x=>{
            const {row}=lines.find(z=>z.row.po_line_id===x.po_line_id);
            return el('div',{className:'ap-buy-summary'},el('strong',{text:displayName(row.item_label)}),el('span',{text:digits(x.qty)+' '+unitName(row.unit)+' × '+money(x.unit_price,input.currency)}));
          })),
          submit('ap.desk.saveBill',()=>void work(async()=>{
            state.done=await send('b04_match_supplier_invoice',input,state.scope);
            state.draft={entity:draft.entity};
            state.doneWord='ap.desk.billSaved';
            try {
              state.held=await bills.waits(state.done.result_id);
              state.doneWord=state.held ? 'ap.desk.billHeld' : 'ap.desk.billPosted';
            } catch { /* the bill is stored; the list says later whether it waits */ }
          })),button('ap.buy.change',()=>{ state.review=null; state.error=null; draw(); }));
      }
      const sumText=()=>{ const n=total(); return n ? t('ap.desk.total')+' '+money(n,order.currency) : ''; };
      const sum=el('strong',{className:'ap-desk-total','aria-live':'polite',text:sumText()});
      const reckon=()=>{ sum.textContent=sumText(); };
      return wrap(...head,
        field('billNo',t('ap.desk.billNo'),el('input',{id:'billNo',type:'text',maxlength:160,autocomplete:'off',value:draft.number ?? '',oninput:e=>{ draft.number=e.target.value; }})),
        field('billDate',t('ap.desk.billDate'),el('input',{id:'billDate',type:'date',required:true,value:draft.date ?? '',oninput:e=>{ draft.date=e.target.value; }})),
        el('p',{className:'ap-lead',text:t('ap.desk.billPaper')}),
        lines.map(({row,got},i)=>{
          const x=entry(row.po_line_id), id='bill-'+i+'-';
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:displayName(row.item_label)}),
            el('small',{className:'ap-card-note',text:[t('ap.desk.notBilled')+' '+digits(decimalSum(got.map(z=>z.left)))+' '+unitName(got[0].base_unit),t('ap.desk.orderPrice')+' '+money(row.unit_price,order.currency)].join(' · ')}),
            field(id+'qty',t('ws.field.qty')+' · '+unitName(row.unit),numeric(id+'qty',x.qty,value=>{ x.qty=value; reckon(); })),
            field(id+'price',t('ap.desk.price')+' · '+taka(order.currency),numeric(id+'price',x.price,value=>{ x.price=value; reckon(); })));
        }),sum,el('small',{text:t('ap.desk.billTax')}),
        submit('ap.desk.reviewReceipt',()=>{
          const number=draft.number?.trim(), used=priced();
          if (!number) return say('ap.desk.billNoRule');
          if (!/^\d{4}-\d\d-\d\d$/.test(draft.date ?? '')) return say('ap.desk.billDateRule');
          if (!used.length) return say('ap.desk.qtyNone');
          for (const x of used) {
            if (!validRequestQuantity(x.qty)) return say('ap.qtyRule');
            if (!validPrice(x.price)) return say('ap.desk.priceRule');
          }
          if (!total()) return say('ap.no.rounding');
          const invoice_lines=used.map(x=>({po_line_id:x.row.po_line_id,qty:x.qty,unit_price:x.price,tax_amount:'0',receipt_allocations:billAllocations(x.row,order.receipt_lines,x.qty)}));
          const taken=new Set(invoice_lines.flatMap(x=>x.receipt_allocations.map(a=>a.receipt_line_id)));
          state.review={po_id:order.po_id,supplier_id:order.supplier_id,invoice_number:number,invoice_date:draft.date,currency:order.currency,
            receipt_ids:[...new Set(order.receipt_lines.filter(x=>taken.has(x.receipt_line_id)).map(x=>x.receipt_id))],invoice_lines};
          state.error=null;
          draw();
        }),back);
    }};

  // ------------------------------------------------------------------ B41: the bank accounts money is paid from. A new one needs other people.
  const bankName=x=>[code(x.account_alias),code(x.masked_reference)].filter(Boolean).join(' · ');
  // The bank's document, kept by the server once. The step remembers its place, so a second press after a lost answer names the same one.
  async function keepAdvice(step,known,scope,open='open_bank_advice',keep='register_bank_advice') {
    placeFor(step);
    step.intent ??= (await send(open,{...known,expires_at:step.expires ??= new Date(clock()+3600000).toISOString()},scope)).intent_id;
    return (await send(keep,{...known,intent_id:step.intent,captured_at:step.at ??= new Date(clock()-5000).toISOString()},scope)).artifact_id;
  }
  const bank={
    async load() {
      if (!await company.find()) return;
      state.book=lists(await ask('bank_accounts',{entity_id:state.entity},state.scope),'rows','requests','accounts');
    },
    view() {
      if (!state.entity) return wrap(company.pick());
      const {rows,requests,accounts,currency}=state.book;
      const open=requests.filter(x=>['SUBMITTED','APPROVED'].includes(x.state) || lapsed(x));
      const list=[company.pick(),rows.length ? el('ul',{className:'ap-rows'},rows.map(x=>el('li',{className:'ap-report-row'},el('strong',{text:bankName(x)}),
          el('small',{className:'ap-card-note',text:t('ap.desk.account')+' '+accountText(x)})))) : t('ap.desk.noBank'),
        open.map(x=>el('section',{className:'ap-card'},facts([['ap.desk.bankName',code(x.account_alias)],['ap.desk.bankLast',code(x.masked_reference)],['ap.desk.account',accountText(x)]]),
          waiting(x,x.state!=='APPROVED' || !x.review_id ? null : x.mine ? on('register_bank_account') ? submit('ap.desk.bankAdd',()=>void work(async()=>{
            await send('register_bank_account',{entity_id:state.entity,account_alias:x.account_alias,currency:x.currency,masked_reference:x.masked_reference,ledger_account_id:x.ledger_account_id,review_id:x.review_id},state.scope);
            state.once={};
            await bank.load();
          })) : null : el('p',{className:'ap-note',text:t('ap.desk.askerFinishes')}))))];
      if (!on('request_bank_account')) return wrap(...list,again());
      if (!draft.adding) return wrap(...list,button('ap.desk.bankNew',()=>{ draft.adding=true; draw(); }),again());
      return wrap(...list,el('h3',{className:'ap-h',text:t('ap.desk.bankNew')}),el('p',{className:'ap-lead',text:t('ap.desk.bankWhy')}),
        field('bankName',t('ap.desk.bankName'),el('input',{id:'bankName',type:'text',maxlength:60,autocomplete:'off',value:draft.name ?? '',oninput:e=>{ draft.name=e.target.value; }}),t('ap.desk.bankNameRule')),
        field('bankLast',t('ap.desk.bankLast'),el('input',{id:'bankLast',type:'text',inputmode:'numeric',maxlength:4,autocomplete:'off',value:code(draft.last ?? ''),oninput:e=>{ draft.last=latinDigits(e.target.value.trim()); }}),t('ap.desk.bankLastRule')),
        accounts.length ? field('account',t('ap.desk.account'),select('account',accounts.map(x=>[x.account_id,accountText(x)]),draft.account,id=>{ draft.account=id; }),t('ap.desk.bankAccountRule')) : el('p',{className:'ap-note',text:t('ap.desk.noBankAccount')}),
        reasonField(),until(),
        accounts.length ? submit('ap.desk.ask',()=>{
          const name=latinDigits(draft.name?.trim() ?? ''), reason=draft.reason?.trim();
          if (!validNoteNumber(name) || name.replace(/\D/g,'').length>4) return say('ap.desk.bankNameRule');
          if (!/^\d{4}$/.test(draft.last ?? '')) return say('ap.desk.bankLastRule');
          if (!draft.account) return say('ap.choose');
          if (!reason) return say('ap.desk.bankReason');
          if (!later('until')) return say('ap.desk.untilRule');
          const input={entity_id:state.entity,account_alias:name,currency,masked_reference:'**** '+draft.last,ledger_account_id:draft.account,reason};
          const body=once(JSON.stringify(input),()=>({...input,valid_until:later('until')}));
          void work(async()=>{ await send('request_bank_account',body); state.once={}; state.draft={entity:draft.entity}; await bank.load(); });
        }) : null,button('ap.back',()=>{ state.draft={entity:draft.entity}; state.error=null; draw(); }));
    }};

  // ------------------------------------------------------------------ B41, B21: what is owed, a bank payment, and the use of an advance
  const desk={
    async load() {
      if (!await company.find()) return;
      state.book=lists(await ask('supplier_payment_desk',{entity_id:state.entity,...(state.draft.supplier?{supplier_id:state.draft.supplier}:{})},state.scope),'rows','bills','advances','bank_accounts','documents');
    },
    suppliers:(word,amount,none)=>{
      const rows=state.book.rows.filter(x=>whole(x[amount]));
      return [el('p',{className:'ap-lead',text:t(word)}),rows.length ? el('ul',{className:'ap-cards'},rows.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ draft.supplier=x.supplier_id; void work(()=>desk.load()); }},
        el('span',{className:'ap-row-name'},el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),el('small',{className:'ap-card-note',text:[t('ap.desk.owed')+' '+money(x.owed,x.currency),
          whole(x.paid_ahead) ? t('ap.desk.unused')+' '+money(x.paid_ahead,x.currency) : ''].filter(Boolean).join(' · ')})))))) : t(none)];
    },
    supplier:()=>displayName([...state.book.rows,...state.book.suppliers ?? []].find(x=>x.supplier_id===draft.supplier)?.supplier_label,'ap.desk.supplier'),
    back:()=>button('ap.back',()=>{ state.draft={entity:draft.entity}; Object.assign(state,{review:null,request:null,error:null}); void work(()=>desk.load()); }),
    // A running cost still owed has no number. What its voucher says stands in its place.
    bill:x=>[code(x.bill_number) || publicName(x.description),publicName(x.site_label),ctx.day(x.bill_date)].filter(Boolean).join(' · '),
    // The approval covers exactly this request. Nothing in it can be changed any more, only asked again.
    async check() {
      await desk.load();
      state.request=(state.book.requests ?? []).find(x=>x.request_id===draft.request) ?? (await ask('my_requests')).rows.find(x=>x?.id===draft.request) ?? null;
    },
    locked:(summary,word,op,finished)=>wrap(summary,useless(state.request) ? el('p',{className:'ap-note',role:'note',text:t(useless(state.request))}) : waiting(state.request,[
      theirs() ? null : button('ap.desk.checkApproval',()=>void work(desk.check)),
      submit(word,()=>void work(async()=>{
        state.done=await send(op,draft.asked,state.scope);
        state.doneWord=finished;
        state.draft={entity:draft.entity};
      }))]),theirs() ? desk.back() : button('ap.desk.askNew',()=>{ delete draft.asked; delete draft.request; Object.assign(state,{review:null,request:null,error:null}); draw(); }),el('small',{text:t('ap.desk.sameRequest')})),
    // An open request comes back from the server with its content, when the server keeps it (K-156).
    asked:(part,party,line)=>askedCards('ap.desk.askedPayments',openRequests(state.book.requests,part),line,x=>{
      Object.assign(draft,{asked:x[part],request:x.request_id,supplier:party(x)});
      void work(async()=>{ await desk.load(); state.request=x; });
    })};
  const pay={
    load:desk.load,
    view() {
      if (state.done) return done(state.doneWord,state.done,ctx.open({...r,hub:'MONEY',screen:'B41',op:undefined,record:undefined},t('ap.report.supplier_payments')),fresh('ap.read.b04_record_manual_bank_tender'));
      if (!on('b04_record_manual_bank_tender')) return wrap(t('ap.denied'));
      if (!state.entity) return wrap(company.pick());
      const {bills:owed,bank_accounts:banks,documents}=state.book;
      const summary=x=>{
        const paid=decimalSum(x.allocations.map(a=>a.amount)), rest=decimalLess(x.amount,paid);
        return el('section',{className:'ap-card'},facts([['ap.desk.supplier',desk.supplier()],['ap.desk.bankFrom',bankName(banks.find(b=>b.bank_account_id===x.bank_account_id) ?? {})],['ap.desk.bankRef',code(x.external_ref)],
          ['ap.desk.paidAmount',money(x.amount,x.currency)],['ap.desk.paidAt',stamp(x.actual_at)+' · '+t('ap.dhaka')]]),
          x.allocations.map(a=>{
            const bill=owed.find(b=>b.open_item_id===a.open_item_id);
            return el('div',{className:'ap-buy-summary'},el('strong',{text:t('ap.desk.bill')+' '+(bill ? desk.bill(bill) : '')}),el('span',{text:money(a.amount,x.currency)}));
          }),x.site_id ? facts([['ap.desk.aheadFor',publicName(state.book.shops?.find(s=>s.site_id===x.site_id)?.site_label)]]) : null,rest && whole(rest) ? el('p',{className:'ap-note',text:t('ap.desk.willStay',{amount:money(rest,x.currency)})}) : null);
      };
      if (draft.asked) return desk.locked(summary(draft.asked),'ap.desk.payNow','b04_record_manual_bank_tender','ap.desk.paid');
      if (!draft.supplier) return wrap(company.pick(),desk.asked('payment',x=>x.payment.party_id,x=>[el('strong',{text:publicName(x.supplier_label)}),' · ',money(x.payment.amount,x.payment.currency),
          el('small',{className:'ap-card-note',text:[code(x.payment.external_ref),stamp(x.asked_at)].join(' · ')})]),
        // Money can go to a supplier before the bill comes: then it is for one shop, and names no bill (K-162).
        draft.ahead ? [field('supplier',t('ap.desk.supplier'),select('supplier',state.book.suppliers.map(x=>[x.supplier_id,displayName(x.supplier_label,'ap.desk.supplier')]),'',id=>{ draft.supplier=id; void work(()=>desk.load()); })),desk.back()]
          : [...desk.suppliers('ap.desk.payWhom','owed','ap.desk.nothingOwed'),
            deskReady(catalog,'supplier_cash') ? ctx.open({...r,hub:'MONEY',screen:r.site ? 'S13' : 'B41',op:'supplier_cash',record:undefined},t('ap.read.supplier_cash')) : null,
            state.book.suppliers?.length && state.book.shops?.length ? button('ap.desk.payAhead',()=>{ draft.ahead=true; draw(); }) : null,
            deskReady(catalog,'paid_bills') ? ctx.open({...r,hub:'MONEY',screen:'B41',op:'paid_bills',record:undefined},t('ap.read.paid_bills')) : null,
            deskReady(catalog,'payments_back') ? ctx.open({...r,hub:'MONEY',screen:'B41',op:'payments_back',record:undefined},t('ap.read.payments_back')) : null,again()]);
      // Money that is there already is said before new money goes out: nobody pays the same bill twice (C10-REVIEW-2 on #518).
      const held=state.book.advances, spare=[...new Set(held.map(a=>a.currency))].map(c=>[c,decimalSum(held.filter(a=>a.currency===c).map(a=>a.open))]).filter(([,open])=>whole(open));
      const fits=held.some(a=>owed.some(b=>b.site_id===a.site_id && b.currency===a.currency && !a.not_for?.includes(b.open_item_id)));
      const head=[el('h3',{className:'ap-h',text:desk.supplier()}),!spare.length ? null : el('p',{className:'ap-note'},t('ap.desk.hasAhead',{amount:spare.map(([c,open])=>money(open,c)).join(' + ')})+' ',
        fits && deskReady(catalog,'b04_allocate_open_item') && on('b04_allocate_open_item',catalog.screens?.b04_open_items) ? ctx.open({...r,hub:'BUYING',screen:'B21',op:'b04_allocate_open_item',record:undefined},t('ap.read.b04_allocate_open_item')) : null)];
      if (!banks.length) return wrap(head,t('ap.desk.noBank'),ctx.open({...r,hub:'MONEY',screen:'B41',op:'bank_accounts',record:undefined},t('ap.read.bank_accounts')),desk.back());
      // What the bank's document says. It is registered once; a payment names it and repeats its facts.
      const paper=documents.find(x=>x.evidence_id===draft.doc);
      const factsOf=x=>({bank_account_id:x.bank_account_id,external_ref:x.external_ref,amount:x.amount,currency:x.currency,actual_at:x.actual_at});
      if (state.review) {
        const {facts:known,allocations,...shop}=state.review;
        return wrap(summary({...known,allocations,...shop}),el('p',{className:'ap-lead',text:t('ap.desk.payWhy')}),until(),submit('ap.desk.ask',()=>{
          if (!on('request_supplier_payment_approval')) return say('ap.denied');
          if (!later('until')) return say('ap.desk.untilRule');
          void work(async()=>{
            if (!draft.doc) {
              const id=JSON.stringify(known);
              draft.doc=await keepAdvice(draft.paper?.id===id ? draft.paper : draft.paper={id},known,state.scope);
              documents.push({evidence_id:draft.doc,...known});
            }
            const input={...known,party_id:draft.supplier,evidence_id:draft.doc,allocations,...shop};
            const body=once(JSON.stringify(input),()=>({...input,valid_until:later('until')}));
            const receipt=await send('request_supplier_payment_approval',body);
            Object.assign(draft,{asked:input,request:receipt.approval_request_id});
            Object.assign(state,{once:{},review:null,request:null});
          });
        }),button('ap.buy.change',()=>{ state.review=null; state.error=null; draw(); }));
      }
      const split=draft.split ??= {};
      const currency=(paper ?? banks.find(x=>x.bank_account_id===draft.bank) ?? banks[0]).currency;
      const mine=draft.ahead ? [] : owed.filter(x=>x.currency===currency);
      const restText=()=>{
        const amount=paper?.amount ?? draft.amount, used=mine.map(x=>split[x.open_item_id]).filter(Boolean);
        const rest=validMoney(amount) && used.length && used.every(validMoney) ? decimalLess(amount,decimalSum(used)) : null;
        return rest && whole(rest) ? t('ap.desk.willStay',{amount:money(rest,currency)}) : '';
      };
      const rest=el('p',{className:'ap-desk-total','aria-live':'polite',text:restText()});
      const reckon=()=>{ rest.textContent=restText(); };
      return wrap(head,
        documents.length ? field('doc',t('ap.desk.bankPaper'),el('select',{id:'doc',onchange:e=>{ draft.doc=e.target.value; draw(); }},el('option',{value:'',text:t('ap.desk.newPaper'),selected:!draft.doc}),
          documents.map(x=>el('option',{value:x.evidence_id,text:[code(x.external_ref),money(x.amount,x.currency),stamp(x.actual_at)].join(' · '),selected:draft.doc===x.evidence_id})))) : null,
        paper ? facts([['ap.desk.bankFrom',bankName(banks.find(b=>b.bank_account_id===paper.bank_account_id) ?? {})],['ap.desk.bankRef',code(paper.external_ref)],['ap.desk.paidAmount',money(paper.amount,paper.currency)],
          ['ap.desk.paidAt',stamp(paper.actual_at)+' · '+t('ap.dhaka')]]) : [
          field('bank',t('ap.desk.bankFrom'),select('bank',banks.map(x=>[x.bank_account_id,bankName(x)]),draft.bank,id=>{ draft.bank=id; draw(); })),
          field('bankRef',t('ap.desk.bankRef'),el('input',{id:'bankRef',type:'text',maxlength:160,autocomplete:'off',value:draft.ref ?? '',oninput:e=>{ draft.ref=latinDigits(e.target.value.trim()); }}),t('ap.desk.refRule')),
          field('amount',t('ap.desk.paidAmount')+' · '+taka(currency),numeric('amount',draft.amount,value=>{ draft.amount=value; reckon(); })),
          field('paidAt',t('ap.desk.paidAt')+' · '+t('ap.dhaka'),el('input',{id:'paidAt',type:'datetime-local',required:true,value:draft.paidAt ?? '',oninput:e=>{ draft.paidAt=e.target.value; }}))],
        draft.ahead ? field('shop',t('ap.desk.aheadFor'),select('shop',state.book.shops.map(x=>[x.site_id,[publicName(x.site_label),publicName(x.business_label)].filter(Boolean).join(' · ')]),draft.shop,id=>{ draft.shop=id; }),t('ap.desk.aheadWhy'))
          : el('h3',{className:'ap-h',text:t('ap.desk.payBills')}),
        state.book.more_bills && !draft.ahead ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,
        mine.map((x,i)=>{
          const id='pay-'+i, input=numeric(id,split[x.open_item_id],value=>{ split[x.open_item_id]=value; reckon(); });
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:desk.bill(x)}),
            el('small',{className:'ap-card-note',text:[t('ap.desk.open')+' '+money(x.open,x.currency),x.due_date ? t('ap.desk.due')+' '+ctx.day(x.due_date) : ''].filter(Boolean).join(' · ')}),
            field(id,t('ap.desk.payThis')+' · '+taka(x.currency),input),button('ap.desk.payAll',()=>{ split[x.open_item_id]=x.open; draw(); }));
        }),rest,
        submit('ap.desk.reviewReceipt',()=>{
          const at=dhakaInstant(draft.paidAt ?? '');
          if (!paper) {
            if (!draft.bank) return say('ap.choose');
            if (!validNoteNumber(draft.ref)) return say('ap.desk.refRule');
            if (!validMoney(draft.amount)) return say('ap.desk.amountRule');
            if (!at) return say('ap.desk.paidAtRule');
            if (at.getTime()>clock()) return say('ap.no.future');
          }
          const known=paper ? factsOf(paper) : {bank_account_id:draft.bank,external_ref:draft.ref,amount:draft.amount,currency,actual_at:at.toISOString()};
          const used=mine.filter(x=>split[x.open_item_id]);
          if (draft.ahead && !draft.shop) return say('ap.desk.shopRule');
          if (!draft.ahead && !used.length) return say('ap.desk.payNone');
          if (!used.every(x=>validMoney(split[x.open_item_id]))) return say('ap.desk.amountRule');
          const allocations=used.map(x=>({open_item_id:x.open_item_id,amount:split[x.open_item_id]}));
          if (used.some(x=>whole(split[x.open_item_id])>whole(x.open)) || decimalLess(known.amount,decimalSum(allocations.map(a=>a.amount)))===null) return say('ap.no.payAbove');
          state.review={facts:known,allocations,...(draft.ahead ? {site_id:draft.shop} : {})};
          state.error=null;
          draw();
        }),desk.back());
    }};
  // ------------------------------------------------------------------ B41, S13: a supplier's bills paid by hand, out of a drawer of the shop (K-145 (4), K-155 (8), K-212)
  // First the voucher, then another person, then the money goes out of the drawer. All three say the same, so the page sends on what the server gave back.
  const handpay={
    async load() {
      const d=state.draft, site=r.site ?? d.site ?? (ctx.sites.length===1 ? ctx.sites[0].id : null);
      await companyOrSite('supplier_cash',{...(site ? {site_id:site} : {}),...(d.supplier ? {supplier_id:d.supplier} : {})});
      if (!state.book) return;
      lists(state.book,'shops','rows','bills','drawers','vouchers','requests','payments');
      state.siteScope=state.wide ? state.book.shops.find(x=>x.site_id===site)?.scope_id : state.scope;
      if (d.request) state.request=state.book.requests.find(x=>x.request_id===d.request) ?? {state:'CLOSED'};   // the server lists open ones only
    },
    // Why an approval is of no use any more: what the command itself would answer now.
    dead:q=>useless(q) ?? (q?.why_not ? refusalText(q.why_not,has) : null),
    till:x=>x ? [publicName(x.site_label),t('ap.cost.openedAt',{time:stamp(x.opened_at)})].filter(Boolean).join(' · ') : '',
    bill:id=>{ const x=state.book.bills.find(b=>b.open_item_id===id); return x ? desk.bill(x) : t('ap.desk.bill'); },
    leave(more={}) { state.draft={site:draft.site,...more}; Object.assign(state,{review:null,request:null,error:null,once:{}}); void work(()=>handpay.load()); },
    home:()=>button('ap.back',()=>handpay.leave()),
    // A payment keeps its shop and its supplier: only with them does the server name the bills it is for.
    open:(q,more)=>handpay.leave({site:q.payment.site_id,supplier:q.payment.party_id,...more}),
    about(q,x) {
      const rest=decimalLess(q.amount,decimalSum(q.allocations.map(a=>a.amount)));
      return el('section',{className:'ap-card'},facts([['ap.desk.supplier',displayName(x.supplier_label,'ap.desk.supplier')],['ap.hand.amount',money(q.amount,q.currency)],['ap.cost.drawerIs',handpay.till(x.drawer)],['ap.hand.at',stamp(q.actual_at)+' · '+t('ap.dhaka')]]),
        q.allocations.map(a=>el('div',{className:'ap-buy-summary'},el('strong',{text:handpay.bill(a.open_item_id)}),el('span',{text:money(a.amount,q.currency)}))),
        rest && whole(rest) ? el('p',{className:'ap-note',text:t('ap.desk.willStay',{amount:money(rest,q.currency)})}) : null);
    },
    line:x=>[el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),' · ',money(x.payment.amount,x.payment.currency),
      el('small',{className:'ap-card-note',text:[publicName(x.site_label),stamp(x.payment.actual_at)].filter(Boolean).join(' · ')})],
    // Who asks does so for the whole company; the money itself goes out at the shop.
    ask(payment) {
      if (!state.wide || state.book.may?.ask!==true || !on('request_supplier_cash_approval')) return [el('p',{className:'ap-note',text:t('ap.hand.askWho')})];
      return [el('p',{className:'ap-lead',text:t('ap.hand.askWhy')}),until(),submit('ap.desk.ask',()=>{
        if (!later('until')) return say('ap.desk.untilRule');
        const body=once(payment.voucher_id+later('until'),()=>({...payment,valid_until:later('until')}));
        void work(async()=>{
          const {approval_request_id:request}=await send('request_supplier_cash_approval',body);
          state.draft={site:draft.site,supplier:draft.supplier,request};
          state.once={};
          await handpay.load();
        });
      })];
    },
    asked(x) {
      const dead=handpay.dead(x), again=lapsed(x) || x.vote_not_counted===true || x.why_not==='DRAWER_CHANGED', mayPay=state.book.may?.pay===true && !!state.siteScope;
      return wrap(handpay.about(x.payment,x),
        dead ? el('p',{className:'ap-note',role:'note',text:t(dead)}) : waiting(x,[x.mine ? button('ap.desk.checkApproval',()=>void work(()=>handpay.load())) : null,
          mayPay ? submit('ap.desk.payNow',()=>void work(async()=>{
            state.done=await send('pay_supplier_in_cash',x.payment,state.siteScope);
            state.draft={site:draft.site};
          })) : null].filter(Boolean)),
        !dead && !mayPay ? el('p',{className:'ap-note',text:t('ap.hand.payWho')}) : null,
        again ? handpay.ask(x.payment) : null,handpay.home(),el('small',{text:t('ap.desk.sameRequest')}));
    },
    // Untouched, the time is now: after the drawer was opened, and before the server's own time.
    when(drawer) {
      if (!draft.gaveSet) return new Date(Math.max(clock()-5000,(Date.parse(drawer.opened_at) || 0)+1)).toISOString();
      const at=momentOf('gave');
      return !at ? say('ap.no.future') : Date.parse(at)<Date.parse(drawer.opened_at) ? say('ap.hand.beforeOpen') : at;
    },
    write() {
      const {bills,drawers,currency}=state.book, back=handpay.home(), head=el('h3',{className:'ap-h',text:desk.supplier()});
      if (state.book.may?.register!==true || !on('register_supplier_voucher')) return wrap(head,el('p',{className:'ap-note',text:t('ap.hand.writeWho')}),back);
      if (!bills.length) return wrap(head,el('p',{className:'ap-note',text:t('ap.desk.nothingOwed')}),back);
      if (!drawers.length) return wrap(head,el('p',{className:'ap-note'},t('ap.cost.noDrawer'),' ',deskReady(catalog,'b04_manage_cash_shift')
        ? ctx.open({level:'s',business:r.business,site:state.site,hub:'MONEY',screen:'S13',op:'b04_manage_cash_shift'},t('ap.read.b04_manage_cash_shift')) : null),back);
      const split=draft.split ??= {}, whose=x=>t(x.mine ? 'ap.cost.myDrawer' : 'ap.cost.aDrawer')+' · '+t('ap.cost.openedAt',{time:stamp(x.opened_at)});
      if (drawers.length===1) draft.drawer=drawers[0].custodian_id;
      if (state.review) return wrap(handpay.about(state.review,{supplier_label:desk.supplier(),drawer:{opened_at:drawers.find(x=>x.custodian_id===state.review.custodian_id)?.opened_at}}),
        el('p',{className:'ap-lead',text:t('ap.hand.voucherWhy')}),submit('ap.cost.saveVoucher',()=>void work(async()=>{
          const step=draft.paper?.of===state.review ? draft.paper : draft.paper={of:state.review};
          step.at ??= new Date(Math.max(clock()-2000,Date.parse(state.review.actual_at))).toISOString();
          const voucher=await keepAdvice(step,state.review,state.siteScope,'open_supplier_voucher','register_supplier_voucher');
          state.draft={site:draft.site,supplier:draft.supplier,voucher,kept:true};
          Object.assign(state,{review:null,once:{}});
          await handpay.load();
        })),button('ap.buy.change',()=>{ Object.assign(state,{review:null,error:null}); draw(); }));
      // Without a sum of its own the payment is what the bills say. More than that stays with the supplier.
      const used=()=>bills.filter(x=>![undefined,'','0'].includes(split[x.open_item_id]));
      const sum=()=>used().length && used().every(x=>validMoney(split[x.open_item_id])) ? decimalSum(used().map(x=>split[x.open_item_id])) : null;
      const total=()=>draft.amount || sum();
      const totalText=()=>{ const all=total(), rest=sum() && validMoney(all) ? decimalLess(all,sum()) : null;
        return [validMoney(all) ? t('ap.hand.total',{amount:money(all,currency)}) : '',rest && whole(rest) ? t('ap.desk.willStay',{amount:money(rest,currency)}) : ''].filter(Boolean).join(' '); };
      const line=el('p',{className:'ap-desk-total','aria-live':'polite',text:totalText()}), reckon=()=>{ line.textContent=totalText(); };
      return wrap(head,drawers.length>1 ? field('drawer',t('ap.cost.whose'),select('drawer',drawers.map(x=>[x.custodian_id,whose(x)]),draft.drawer,id=>{ draft.drawer=id; })) : facts([['ap.cost.drawerIs',whose(drawers[0])]]),
        el('h3',{className:'ap-h',text:t('ap.desk.payBills')}),state.book.more_bills ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,
        bills.map((x,i)=>{
          const id='pay-'+i;
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:desk.bill(x)}),
            el('small',{className:'ap-card-note',text:[t('ap.desk.open')+' '+money(x.open,currency),x.due_date ? t('ap.desk.due')+' '+ctx.day(x.due_date) : ''].filter(Boolean).join(' · ')}),
            field(id,t('ap.desk.payThis')+' · '+currency,numeric(id,split[x.open_item_id],value=>{ split[x.open_item_id]=value; reckon(); })),button('ap.desk.payAll',()=>{ split[x.open_item_id]=x.open; draw(); }));
        }),field('amount',t('ap.hand.amount')+' · '+currency,numeric('amount',draft.amount,value=>{ draft.amount=value; reckon(); }),t('ap.hand.amountHint')),
        field('gave',t('ap.hand.at')+' · '+t('ap.dhaka'),moment('gave',0)),line,
        submit('ap.desk.reviewReceipt',()=>{
          const drawer=drawers.find(x=>x.custodian_id===draft.drawer), chosen=used();
          if (!drawer) return say('ap.cost.drawerRule');
          if (!chosen.length) return say('ap.desk.payNone');
          if (!sum() || !validMoney(total())) return say('ap.desk.amountRule');
          const rest=decimalLess(total(),sum());
          if (rest===null || chosen.some(x=>whole(split[x.open_item_id])>whole(x.open))) return say('ap.no.payAbove');
          if (whole(rest) && state.book.advance_ready===false) return say('ap.no.noAdvance');
          const actual_at=handpay.when(drawer);
          if (!actual_at) return;
          // The server takes no payment from before its bill. Said here, before a voucher is written that nobody could use.
          const newest=chosen.reduce((last,x)=>Date.parse(x.posted_at)>last ? Date.parse(x.posted_at) : last,0);
          if (Date.parse(actual_at)<newest) return say('ap.hand.beforeBill',{time:stamp(new Date(newest).toISOString())});
          Object.assign(state,{error:null,review:{site_id:state.site,custodian_id:drawer.custodian_id,party_id:draft.supplier,amount:total(),currency,actual_at,
            allocations:chosen.map(x=>({open_item_id:x.open_item_id,amount:split[x.open_item_id]}))}});
          draw();
        }),back);
    },
    view() {
      const siteField=()=>r.site || ctx.sites.length<2 ? null : field('site',t('ap.site'),select('site',ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')]),state.site,id=>handpay.leave({site:id})));
      if (state.done) return done('ap.desk.paid',state.done,fresh('ap.read.supplier_cash'));
      if (!state.book) return wrap(ctx.sites.length ? siteField() : t('ap.sitesNone'),state.site ? el('p',{className:'ap-note',text:t('ap.desk.noPlace')}) : null,again());
      const request=draft.request && state.request;
      if (request?.payment) return handpay.asked(request);
      if (request) return wrap(waiting(request),handpay.home());
      const voucher=draft.voucher && state.book.vouchers.find(x=>x.voucher_id===draft.voucher);
      if (voucher) return wrap(draft.kept ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.cost.voucherSaved')}) : null,handpay.about(voucher.payment,voucher),...handpay.ask(voucher.payment),handpay.home());
      if (draft.supplier) return handpay.write();
      const here=x=>r.site ? x===r.site : state.site ? x===state.site : ctx.sites.some(s=>s.id===x);
      const all=openRequests(state.book.requests,'payment').filter(x=>here(x.payment.site_id)), taken=new Set(all.filter(x=>!handpay.dead(x)).map(x=>x.payment.voucher_id));
      const asked=all.filter(x=>!handpay.dead(x) || !taken.has(x.payment.voucher_id)), named=new Set(asked.map(x=>x.payment.voucher_id));
      const papers=state.book.vouchers.filter(x=>here(x.payment.site_id) && !named.has(x.voucher_id));
      const paid=state.book.payments.filter(x=>state.book.site_id || ctx.sites.some(s=>s.name===x.site_label));
      return wrap(siteField(),el('p',{className:'ap-lead',text:t('ap.hand.lead')}),
        askedCards('ap.desk.askedPayments',asked,handpay.line,x=>handpay.open(x,{request:x.request_id}),handpay.dead),
        papers.length ? [el('h3',{className:'ap-h',text:t('ap.cost.vouchers')}),el('ul',{className:'ap-cards'},papers.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>handpay.open(x,{voucher:x.voucher_id})},
          el('span',{className:'ap-row-name'},handpay.line(x))))))] : null,
        state.book.more_vouchers===true ? el('p',{className:'ap-note',text:t('ap.desk.newestOnly')}) : null,
        !state.book.site_id ? el('p',{className:'ap-note',text:t('ap.hand.chooseShop')})
          : [el('h3',{className:'ap-h',text:t('ap.hand.owed')}),state.book.rows.length ? el('ul',{className:'ap-cards'},state.book.rows.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>handpay.leave({supplier:x.supplier_id})},
            el('span',{className:'ap-row-name'},el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),el('small',{className:'ap-card-note',text:[t('ap.desk.owed')+' '+money(x.owed,state.book.currency),
              t('ap.home.bills',{n:x.bills}),x.first_due ? t('ap.desk.due')+' '+ctx.day(x.first_due) : ''].filter(Boolean).join(' · ')})))))) : el('p',{text:t('ap.desk.nothingOwed')})],
        paid.length ? [el('h3',{className:'ap-h',text:t('ap.hand.past')}),el('ul',{className:'ap-rows'},paid.map(x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),
          el('small',{className:'ap-card-note',text:[state.book.site_id ? '' : publicName(x.site_label),stamp(x.paid_at),x.bills.map(b=>code(b.bill_number) || publicName(b.description)).filter(Boolean).join(', ')].filter(Boolean).join(' · ')}),
          whole(x.left_over) ? el('small',{className:'ap-card-note',text:t('ap.desk.willStay',{amount:money(x.left_over,x.currency)})}) : null),el('strong',{text:money(x.amount,x.currency)}))))] : null,
        state.book.more_payments===true ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,again());
    }};
  const advance={
    load:desk.load,
    view() {
      if (state.done) return done(state.doneWord,state.done,ctx.open({...r,hub:'BUYING',screen:'B21',op:undefined,record:undefined},t('ap.report.supplier_payables')),fresh('ap.read.b04_allocate_open_item'));
      if (!on('b04_allocate_open_item')) return wrap(t('ap.denied'));
      if (!state.entity) return wrap(company.pick());
      const {bills:owed,advances}=state.book;
      const ahead=x=>[x.supplier_credit_id ? t('ap.read.supplier_credits')+' '+code(x.credit_number) : x.in_cash===true ? t('ap.cost.from.CASH') : code(x.bank_reference),publicName(x.site_label),x.supplier_credit_id ? ctx.day(dhakaDay(x.credited_at)) : stamp(x.paid_at)].filter(Boolean).join(' · ');
      const summary=x=>{
        const from=advances.find(a=>x.supplier_credit_id ? a.supplier_credit_id===x.supplier_credit_id : a.tender_id===x.tender_id), bill=owed.find(b=>b.open_item_id===x.open_item_id);
        return el('section',{className:'ap-card'},facts([['ap.desk.supplier',desk.supplier()],['ap.desk.kind.ADVANCE',from ? ahead(from) : ''],['ap.desk.bill',bill ? desk.bill(bill) : ''],['ap.desk.useAmount',money(x.amount,x.currency)]]));
      };
      if (draft.asked) return desk.locked(summary(draft.asked),'ap.desk.useNow','b04_allocate_open_item','ap.desk.used');
      if (!draft.supplier) return wrap(company.pick(),desk.asked('use',x=>x.supplier_id,x=>[el('strong',{text:publicName(x.supplier_label)}),' · ',money(x.use.amount,x.use.currency),el('small',{className:'ap-card-note',text:stamp(x.asked_at)})]),
        desk.suppliers('ap.desk.useWhom','paid_ahead','ap.desk.noAdvance'),again());
      const idOf=x=>(x.supplier_credit_id ?? x.tender_id)+'/'+x.site_id, from=advances.find(x=>idOf(x)===draft.from);
      // An advance belongs to one shop. It pays a bill of that shop only.
      const all=from ? owed.filter(x=>x.site_id===from.site_id && x.currency===from.currency) : [];
      // Who entered a bill may not have agreed to the money that pays it. The server names those bills (K-162 (3)).
      const choices=all.filter(x=>!from.not_for?.includes(x.open_item_id));
      const bill=choices.find(x=>x.open_item_id===draft.bill);
      return wrap(el('h3',{className:'ap-h',text:desk.supplier()}),el('p',{className:'ap-lead',text:t('ap.desk.useWhy')}),
        field('from',t('ap.desk.kind.ADVANCE'),select('from',advances.map(x=>[idOf(x),ahead(x)+' · '+t('ap.desk.left')+' '+money(x.open,x.currency)]),draft.from,id=>{ Object.assign(draft,{from:id,bill:''}); draw(); })),
        !from ? null : !choices.length ? el('p',{className:'ap-note',text:t(all.length ? 'ap.no.payOther' : 'ap.desk.noShopBill')}) : [
          all.length>choices.length ? el('p',{className:'ap-card-note',text:t('ap.desk.someNotFor')}) : null,
          field('bill',t('ap.desk.bill'),select('bill',choices.map(x=>[x.open_item_id,desk.bill(x)+' · '+t('ap.desk.left')+' '+money(x.open,x.currency)]),draft.bill,id=>{ draft.bill=id; draw(); })),
          field('amount',t('ap.desk.useAmount')+' · '+taka(from.currency),numeric('amount',draft.amount,value=>{ draft.amount=value; })),until(),
          submit('ap.desk.ask',()=>{
            if (!bill) return say('ap.choose');
            if (!validMoney(draft.amount)) return say('ap.desk.amountRule');
            if (whole(draft.amount)>whole(bill.open) || whole(draft.amount)>whole(from.open)) return say('ap.no.payAbove');
            if (!later('until')) return say('ap.desk.untilRule');
            const input={open_item_id:bill.open_item_id,...(from.supplier_credit_id ? {supplier_credit_id:from.supplier_credit_id} : {tender_id:from.tender_id}),amount:draft.amount,currency:from.currency};
            const body=once(JSON.stringify(input),()=>({...input,valid_until:later('until')}));
            void work(async()=>{
              const receipt=await send('request_advance_use_approval',body);
              Object.assign(draft,{asked:input,request:receipt.approval_request_id});
              Object.assign(state,{once:{},request:null});
            });
          })],desk.back());
    }};

  // ------------------------------------------------------------------ B41, B21: a payment that is on the wrong bill comes off it (C-263, K-145 (1))
  // The server names every payment that stands on a bill, with the whole request. A person writes only what was wrong, another person agrees, and no money moves.
  const offbill={
    async load() {
      if (!await company.find()) return;
      const d=state.draft;
      state.book=lists(await ask('paid_bills',{entity_id:state.entity,...(d.supplier ? {supplier_id:d.supplier} : {})},state.scope),'rows','requests','taken_back');
      // The choice of suppliers comes from the list of all of them. It stays when the list is of one.
      if (!d.supplier) state.payees=new Map(state.book.rows.map(x=>[x.supplier_id,displayName(x.supplier_label,'ap.desk.supplier')]));
      if (d.request) state.request=state.book.requests.find(x=>x.request_id===d.request) ?? {state:'CLOSED'};   // the server lists open ones only
    },
    // Why an approval is of no use any more: what the command itself would answer now.
    dead:x=>useless(x) ?? (x?.why_not ? refusalText(x.why_not,has) : null),
    how:x=>x.in_cash ? t('ap.cost.from.CASH') : code(x.bank_reference),
    leave(more={}) { state.draft={entity:draft.entity,supplier:draft.supplier,...more}; Object.assign(state,{request:null,error:null,once:{}}); void work(()=>offbill.load()); },
    home:()=>button('ap.back',()=>offbill.leave()),
    about:(x,sum)=>el('section',{className:'ap-card'},facts([['ap.desk.supplier',displayName(x.supplier_label,'ap.desk.supplier')],['ap.desk.bill',desk.bill(x)],['ap.off.billAmount',x.bill_amount ? money(x.bill_amount,x.currency) : ''],
      ['ap.off.amount',sum],[x.in_cash ? 'ap.off.how' : 'ap.desk.bankRef',offbill.how(x)],['ap.off.paidAt',stamp(x.paid_at)+' · '+t('ap.dhaka')],['ws.field.reason',x.request?.reason]])),
    line:(x,amount,currency,...more)=>[el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),' · ',money(amount,currency),
      el('small',{className:'ap-card-note',text:[desk.bill(x),offbill.how(x),stamp(x.paid_at),...more].filter(Boolean).join(' · ')})],
    ask:row=>[el('p',{className:'ap-lead',text:t('ap.off.stays')}),el('p',{className:'ap-note',text:t('ap.off.askWhy')}),
      field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:500,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }}),t('ap.off.reasonHint')),until(),
      submit('ap.desk.ask',()=>{
        const reason=(draft.reason ?? '').trim();
        if (!reason) return say('ap.off.reasonHint');
        if (!later('until')) return say('ap.desk.untilRule');
        const input={...row.request,reason}, body=once(JSON.stringify(input),()=>({...input,valid_until:later('until')}));
        void work(async()=>{
          const {approval_request_id:request}=await send('request_payment_off_bill_approval',body);
          state.draft={entity:draft.entity,supplier:draft.supplier,request};
          state.once={};
          await offbill.load();
        });
      })],
    asked(x) {
      const dead=offbill.dead(x), row=state.book.rows.find(y=>y.allocation_id===x.request.allocation_id), may=state.book.may?.take_back===true && on('b04_reverse_tender_allocation');
      return wrap(offbill.about({...row,...x},money(x.request.reversal_amount,x.request.currency)),
        dead ? el('p',{className:'ap-note',role:'note',text:t(dead)}) : waiting(x,[x.mine ? button('ap.desk.checkApproval',()=>void work(()=>offbill.load())) : null,
          may ? submit('ap.read.b04_reverse_tender_allocation',()=>void work(async()=>{
            state.done=await send('b04_reverse_tender_allocation',x.request,state.scope);
            state.draft={entity:draft.entity};
          })) : null].filter(Boolean)),
        !dead && !may ? el('p',{className:'ap-note',text:t('ap.off.who')}) : null,
        // The same payment is asked for again, with the same words in it.
        dead && row?.request && state.book.may?.ask===true ? button('ap.desk.askNew',()=>offbill.leave({row:row.allocation_id,reason:x.request.reason})) : null,
        offbill.home(),el('small',{text:t('ap.desk.sameRequest')}));
    },
    view() {
      if (state.done) return done('ap.off.done',state.done,
        deskReady(catalog,'b04_allocate_open_item') && on('b04_allocate_open_item') ? ctx.open({...r,hub:'BUYING',screen:'B21',op:'b04_allocate_open_item',record:undefined},t('ap.off.next')) : null,fresh('ap.read.paid_bills'));
      if (!state.entity) return wrap(company.pick());
      const {rows,requests,taken_back:past,may={}}=state.book, mayAsk=may.ask===true && on('request_payment_off_bill_approval');
      const request=draft.request && state.request;
      if (request?.request) return offbill.asked(request);
      if (request) return wrap(waiting(request),offbill.home());
      const row=draft.row && rows.find(x=>x.allocation_id===draft.row);
      if (row) return wrap(offbill.about({...row,request:null},money(row.amount,row.currency)),...offbill.ask(row),offbill.home());
      const here=x=>r.site ? x.site_id===r.site : !r.business || x.business_id===r.business;
      const asked=openRequests(requests,'request'), busy=new Set(asked.filter(x=>!offbill.dead(x)).map(x=>x.request.allocation_id));
      // One payment that was asked for twice stands there once: with the request that still counts.
      const cards=asked.filter(x=>!offbill.dead(x) || !busy.has(x.request.allocation_id)), stand=rows.filter(x=>here(x) && !busy.has(x.allocation_id));
      const gone=past.filter(here), unset=stand.some(x=>x.why_not==='ACCOUNT_ROLE_UNASSIGNED');
      return wrap(company.pick(),el('p',{className:'ap-lead',text:t('ap.off.lead')}),
        state.payees?.size>1 ? field('supplier',t('ap.desk.supplier'),el('select',{id:'supplier',onchange:e=>offbill.leave({supplier:e.target.value || undefined})},el('option',{value:'',text:t('ap.off.all'),selected:!draft.supplier}),
          [...state.payees].map(([id,name])=>el('option',{value:id,text:name,selected:id===draft.supplier})))) : null,
        askedCards('ap.desk.askedPayments',cards,x=>offbill.line(x,x.request.reversal_amount,x.request.currency),x=>offbill.leave({request:x.request_id}),offbill.dead),
        el('h3',{className:'ap-h',text:t('ap.off.which')}),
        unset ? el('p',{className:'ap-note'},t('ap.no.account')+' ',deskReady(catalog,'account_roles') ? ctx.open({level:'o',hub:'MONEY',screen:'O23',op:'account_roles'},t('ap.role.SUPPLIER_ADVANCE')) : null) : null,
        !mayAsk ? el('p',{className:'ap-note',text:t('ap.off.who')}) : null,
        stand.length ? el('ul',{className:'ap-cards'},stand.map(x=>el('li',{},x.request && mayAsk
          ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>offbill.leave({row:x.allocation_id})},el('span',{className:'ap-row-name'},offbill.line(x,x.amount,x.currency)))
          : el('div',{className:'ap-row'},el('span',{className:'ap-row-name'},offbill.line(x,x.amount,x.currency))),
          x.why_not && x.why_not!=='ACCOUNT_ROLE_UNASSIGNED' ? el('small',{className:'ap-card-note',text:t(refusalText(x.why_not,has))}) : null))) : el('p',{text:t('ap.off.none')}),
        state.book.more_rows===true ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,
        gone.length ? [el('h3',{className:'ap-h',text:t('ap.off.past')}),el('ul',{className:'ap-rows'},gone.map(x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),
          el('small',{className:'ap-card-note',text:[desk.bill(x),offbill.how(x),stamp(x.taken_back_at)].filter(Boolean).join(' · ')}),x.reason ? el('small',{className:'ap-card-note',text:x.reason}) : null,
          x.still_ahead ? el('small',{className:'ap-card-note',text:whole(x.still_ahead) ? t('ap.off.ahead',{amount:money(x.still_ahead,x.currency)}) : t('ap.off.used')}) : null),el('strong',{text:money(x.amount,x.currency)}))))] : null,
        state.book.more_taken_back===true ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,again());
    }};

  // ------------------------------------------------------------------ B41: a payment to a supplier that is taken back whole (C-329)
  // Either the money came back, or it was never paid and only written here. The server gives each way as a whole request; a person adds the reason.
  const takeback={
    async load() {
      if (!await company.find()) return;
      const d=state.draft;
      state.book=lists(await ask('payments_back',{entity_id:state.entity,...(d.supplier ? {supplier_id:d.supplier} : {}),...(d.tender ? {tender_id:d.tender} : {})},state.scope),'rows','requests','taken_back');
      if (!d.supplier) state.payees=new Map(state.book.rows.map(x=>[x.supplier_id,displayName(x.supplier_label,'ap.desk.supplier')]));
      if (d.request) state.request=state.book.requests.find(x=>x.request_id===d.request) ?? {state:'CLOSED'};   // the server lists open ones only
    },
    dead:x=>useless(x) ?? (x?.why_not ? takeback.why(x.why_not) : null),
    why:x=>BACK_WHY[x] ?? refusalText(x,has),
    how:x=>x.paid_from==='CASH' || x.in_cash===true ? t('ap.cost.from.CASH') : code(x.bank_reference),
    leave(more={}) { state.draft={entity:draft.entity,supplier:draft.supplier,...more}; Object.assign(state,{request:null,error:null,once:{}}); void work(()=>takeback.load()); },
    home:()=>button('ap.back',()=>takeback.leave()),
    till:x=>x ? [publicName(x.site_label),t('ap.cost.openedAt',{time:stamp(x.opened_at)})].filter(Boolean).join(' · ') : '',
    paper:x=>x ? [code(x.bank_reference),stamp(x.came_back_at)].filter(Boolean).join(' · ') : '',
    about(x,request) {
      const q=request?.request, way=x.money_back?.choices.find(c=>c.drawer && c.drawer.custodian_id===q?.custodian_id), cash=x.paid_from==='CASH' || x.in_cash===true;
      return el('section',{className:'ap-card'},facts([['ap.desk.supplier',displayName(x.supplier_label,'ap.desk.supplier')],[cash ? 'ap.hand.amount' : 'ap.desk.paidAmount',money(x.amount,x.currency)],
        [cash ? 'ap.off.how' : 'ap.desk.bankRef',takeback.how(x)],['ap.off.paidAt',stamp(x.paid_at)+' · '+t('ap.dhaka')],
        ...(q ? [['ap.payback.case',t('ap.payback.case.'+q.case)],['ap.cost.returnPaper',takeback.paper(request.came_back)],['ap.cost.backTo',takeback.till(way?.drawer)],['ws.field.reason',q.reason]] : [])]));
    },
    line:x=>[el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),' · ',money(x.amount,x.currency),
      el('small',{className:'ap-card-note',text:[takeback.how(x),publicName(x.drawer?.site_label),stamp(x.paid_at)].filter(Boolean).join(' · ')})],
    // The bank says when the money came back. The account and the sum are those of the payment.
    cameBack(x) {
      return [el('p',{className:'ap-lead',text:t('ap.cost.returnLead')}),facts([['ap.cost.cameBack',money(x.amount,x.currency)],['ap.cost.returnTo',code(x.account_alias)]]),
        field('ref',t('ap.desk.bankRef'),el('input',{id:'ref',type:'text',maxlength:160,autocomplete:'off',value:draft.ref ?? '',oninput:e=>{ draft.ref=latinDigits(e.target.value.trim()); }}),t('ap.desk.refRule')),
        field('came',t('ap.cost.cameAt')+' · '+t('ap.dhaka'),moment('came',0)),
        submit('ap.cost.keepReturn',()=>{
          const at=instantOf('came'), {scope_id,...known}={...x.bank_paper,external_ref:draft.ref,actual_at:at};
          if (!validNoteNumber(draft.ref)) return say('ap.desk.refRule');
          if (!at || Date.parse(at)>clock()) return say('ap.no.future');
          if (Date.parse(at)<Date.parse(x.paid_at)) return say('ap.cost.cameEarly');
          void work(async()=>{
            try { draft.choice=await keepAdvice(once('return'+JSON.stringify(known),()=>({})),known,scope_id,'open_bank_return_advice','register_bank_return_advice'); }
            catch (error) { if (error?.reply?.status===403) error.word='ap.payback.paperWho'; throw error; }
            Object.assign(draft,{kept:true,other:false,ref:''});
            state.once={};
            await takeback.load();
          });
        })];
    },
    ask(x) {
      const back=x.money_back, wrong=x.written_wrong, fits=(back?.choices ?? []).filter(c=>c.request), idOf=c=>c.request.bank_evidence_id ?? c.request.custodian_id;
      if (x.why_not) return [el('p',{className:'ap-note',role:'note'},t(takeback.why(x.why_not)),' ',x.why_not==='NOT_FREE' && deskReady(catalog,'paid_bills')
        ? ctx.open({...r,hub:'MONEY',screen:'B41',op:'paid_bills',record:undefined},t('ap.read.paid_bills')) : null)];
      const way=field('way',t('ap.payback.case'),select('way',['MONEY_BACK','WRITTEN_WRONG'].map(c=>[c,t('ap.payback.case.'+c)]),draft.way,c=>{ draft.way=c; draw(); }));
      if (!draft.way) return [way];
      const again=draft.way==='MONEY_BACK', stop=again ? !fits.length && back?.why_not : wrong?.why_not;
      const mayKeep=x.bank_paper && on('register_bank_return_advice',catalog.screens?.b04_tenders);
      const why=stop && stop!=='BANK_DOCUMENT' ? el('p',{className:'ap-note',role:'note'},t(takeback.why(stop)),' ',stop==='NO_DRAWER' && deskReady(catalog,'cash_drawers')
        ? ctx.open({...r,hub:'MONEY',screen:'S13',op:'cash_drawers',record:undefined},t('ap.read.cash_drawers')) : null) : null;
      if (again && x.bank_paper && (draft.other || !fits.length)) return [way,why,...(mayKeep ? takeback.cameBack(x) : [el('p',{className:'ap-note',text:t('ap.payback.paperWho')})]),
        draft.other ? button('ap.payback.keptPapers',()=>{ draft.other=false; draw(); }) : null];
      if (stop) return [way,why];
      if (again && fits.length===1) draft.choice=idOf(fits[0]);
      const nameOf=c=>c.drawer ? takeback.till(c.drawer) : takeback.paper(c), word=x.bank_paper ? 'ap.cost.returnPaper' : 'ap.cost.backTo';
      return [way,draft.kept ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.cost.returnKept')}) : null,
        !again ? null : fits.length===1 ? facts([[word,nameOf(fits[0])]]) : field('choice',t(word),select('choice',fits.map(c=>[idOf(c),nameOf(c)]),draft.choice,c=>{ draft.choice=c; })),
        again && mayKeep ? button('ap.payback.otherPaper',()=>{ Object.assign(draft,{other:true,kept:false}); draw(); }) : null,
        el('p',{className:'ap-lead',text:t('ap.payback.stays.'+draft.way)}),el('p',{className:'ap-note',text:t('ap.payback.askWhy')}),
        field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:500,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }}),t('ap.payback.reasonHint.'+draft.way)),until(),
        submit('ap.desk.ask',()=>{
          const reason=(draft.reason ?? '').trim(), chosen=again ? fits.find(c=>idOf(c)===draft.choice) : wrong;
          if (!chosen?.request) return say(x.bank_paper ? 'ap.cost.paperRule' : 'ap.payback.drawerRule');
          if (!reason) return say('ap.payback.reasonHint.'+draft.way);
          if (!later('until')) return say('ap.desk.untilRule');
          const input={...chosen.request,reason}, body=once(JSON.stringify(input),()=>({...input,valid_until:later('until')}));
          void work(async()=>{
            const {approval_request_id:request}=await send('request_payment_back_approval',body);
            state.draft={entity:draft.entity,supplier:draft.supplier,tender:x.tender_id,request};
            state.once={};
            await takeback.load();
          });
        })];
    },
    asked(x) {
      const dead=takeback.dead(x), may=state.book.may?.take_back===true && on('reverse_supplier_payment'), one=state.book.payment;
      return wrap(takeback.about({...one,...x},x),
        dead ? el('p',{className:'ap-note',role:'note',text:t(dead)}) : waiting(x,[x.mine ? button('ap.desk.checkApproval',()=>void work(()=>takeback.load())) : null,
          may ? submit('ap.read.reverse_supplier_payment',()=>void work(async()=>{
            state.done=await send('reverse_supplier_payment',x.request,state.scope);
            state.draft={entity:draft.entity};
          })) : null].filter(Boolean)),
        !dead && !may ? el('p',{className:'ap-note',text:t('ap.off.who')}) : null,
        dead && one && state.book.may?.ask===true ? button('ap.desk.askNew',()=>takeback.leave({tender:one.tender_id,way:x.request.case,reason:x.request.reason})) : null,
        takeback.home(),el('small',{text:t('ap.desk.sameRequest')}));
    },
    view() {
      if (state.done) return done('ap.payback.done',state.done,ctx.open({...r,hub:'MONEY',screen:'B41',op:undefined,record:undefined},t('ap.report.supplier_payments')),fresh('ap.read.payments_back'));
      if (!state.entity) return wrap(company.pick());
      const {rows,requests,taken_back:past,may={},payment}=state.book, mayAsk=may.ask===true && on('request_payment_back_approval');
      const request=draft.request && state.request;
      if (request?.request) return takeback.asked(request);
      if (request) return wrap(waiting(request),takeback.home());
      if (draft.tender && payment && mayAsk) return wrap(takeback.about(payment),...takeback.ask(payment),takeback.home());
      const asked=openRequests(requests,'request'), busy=new Set(asked.filter(x=>!takeback.dead(x)).map(x=>x.request.tender_id));
      const cards=asked.filter(x=>!takeback.dead(x) || !busy.has(x.request.tender_id)), stand=rows.filter(x=>!busy.has(x.tender_id));
      return wrap(company.pick(),el('p',{className:'ap-lead',text:t('ap.payback.lead')}),
        state.payees?.size>1 ? field('supplier',t('ap.desk.supplier'),el('select',{id:'supplier',onchange:e=>takeback.leave({supplier:e.target.value || undefined})},el('option',{value:'',text:t('ap.off.all'),selected:!draft.supplier}),
          [...state.payees].map(([id,name])=>el('option',{value:id,text:name,selected:id===draft.supplier})))) : null,
        askedCards('ap.desk.askedPayments',cards,takeback.line,x=>takeback.leave({request:x.request_id,tender:x.request.tender_id}),takeback.dead),
        el('h3',{className:'ap-h',text:t('ap.payback.which')}),
        !mayAsk ? el('p',{className:'ap-note',text:t('ap.off.who')}) : null,
        stand.length ? el('ul',{className:'ap-cards'},stand.map(x=>el('li',{},mayAsk
          ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>takeback.leave({tender:x.tender_id})},el('span',{className:'ap-row-name'},takeback.line(x)))
          : el('div',{className:'ap-row'},el('span',{className:'ap-row-name'},takeback.line(x))),
          x.why_not ? el('small',{className:'ap-card-note',text:t(takeback.why(x.why_not))}) : null))) : el('p',{text:t('ap.payback.none')}),
        state.book.more_rows===true ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,
        past.length ? [el('h3',{className:'ap-h',text:t('ap.payback.past')}),el('ul',{className:'ap-rows'},past.map(x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),
          el('small',{className:'ap-card-note',text:[t('ap.payback.case.'+x.case),takeback.how(x),x.back_reference ? t('ap.cost.returnPaper')+' '+code(x.back_reference) : takeback.till(x.back_drawer),stamp(x.taken_back_at)].filter(Boolean).join(' · ')}),
          x.reason ? el('small',{className:'ap-card-note',text:x.reason}) : null),el('strong',{text:money(x.amount,x.currency)}))))] : null,
        state.book.more_taken_back===true ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,again());
    }};

  // Who works for the whole company reads all of it, who works at one site reads that site. Only "no right" leads to the shorter list; any other failure is said.
  async function companyOrSite(op,input={}) {
    const site=r.site ?? state.draft.site ?? (ctx.sites.length===1 ? ctx.sites[0].id : null);
    Object.assign(state,{ready:true,site,wide:true,scope:ws.scope_id,book:null});
    try { state.book=await ask(op,input); }
    catch (error) {
      if (error?.failure?.failed!==403) throw error;
      state.wide=false;
      state.scope=site && await scopeOf('SITE',site);
      if (state.scope) state.book=await ask(op,input,state.scope);
    }
  }

  // ------------------------------------------------------------------ B17, S07: goods bought at the market, from the seller's slip and without an order (K-138)
  const market={
    async load() {
      // Who buys reads every slip with its sum. Who only takes in the paper at one site reads the slips of that site, without a sum.
      await companyOrSite('direct_purchases');
      state.buyer=state.wide;
      if (!state.book) return;
      state.book.withdrawn ??= [];
      if (!['slips','places','requests','withdrawn'].every(x=>Array.isArray(state.book[x])) || !state.book.slips.every(x=>uuid.test(x?.slip_id))) throw Error();
      forGoods(state.book);
      const stores=new Set(state.book.places.map(x=>x.site_id));
      if (!state.site && stores.size===1) [state.site]=stores;
      if (!state.buyer && !Array.isArray(state.book.suppliers)) throw Error();
      const atSite=async()=>{ const scope=state.site && await scopeOf('SITE',state.site); return scope ? ask('direct_purchases',{},scope) : null; };
      const list=async op=>{ try { return (await ask(op)).rows; } catch (error) { if (error?.failure?.failed===403) return null; throw error; } };
      // A slip is written at a site, and that site's list says who may be named on it. Who may open the company's list has it already.
      const parties=state.buyer ? await list('parties') : null, named=parties ? null : state.buyer ? (await atSite())?.suppliers : state.book.suppliers;
      state.suppliers=parties ? sellers(parties) : named?.map(x=>({id:x.supplier_id,label:x.supplier_label})) ?? null;
      if (state.buyer) takeGoods(await list('items') ?? []);
    },
    view() {
      const siteField=pickFrom=>r.site ? null : field('site',t('ap.site'),select('site',pickFrom,draft.site ?? state.site,id=>{ draft.site=id; delete draft.supplier; void work(()=>market.load()); }));
      if (state.done) return done('ap.desk.purchaseSaved',state.done,ctx.open({...r,op:'purchase_orders',hub:'BUYING',screen:'B17'},t('ap.screen.B17')),
        button('ap.read.direct_purchases',()=>{ cache.delete(key); draw(); }));
      const again=button('ap.again',()=>void work(()=>market.load()));
      if (!state.book) return wrap(ctx.sites.length ? siteField(ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')])) : t('ap.sitesNone'),
        state.site ? el('p',{className:'ap-note',text:t('ap.desk.noPlace')}) : null,again);
      const here=x=>r.site ? x.site_id===r.site : !r.business || ctx.sites.some(s=>s.id===x.site_id);
      const slips=state.book.slips.filter(here), places=state.book.places.filter(here);
      const slipFacts=x=>[['ap.desk.supplier',publicName(x.supplier_label)],['ap.desk.slipNo',code(x.slip_no)],['ap.site',publicName(x.site_label)],
        ['ap.desk.slipTotal',x.total===undefined ? '' : money(x.total,x.currency)]];
      const placeName=id=>publicName(state.book.places.find(p=>p.location_id===id)?.location_code);
      const back=button('ap.back',()=>{ state.draft={}; state.error=null; state.request=null; draw(); });

      // Asked for: exactly this purchase, to the second, is recorded once another person has agreed.
      if (draft.asked) return wrap(el('div',{className:'ap-card'},facts([...slipFacts(draft.about),['ap.desk.boughtAt',stamp(draft.asked.bought_at)+' · '+t('ap.dhaka')]]),
          lineSummary(draft.asked.lines,draft.about.currency,x=>[lotText(x),placeName(x.location_id)].filter(Boolean).join(' · '))),
        waiting(state.request,[checkAsked(),submit('ap.desk.savePurchase',()=>void work(async()=>{
          // The purchase also puts the goods into the store of that site, so it needs the right to receive goods there. The approval stays.
          try { state.done=await send('b04_record_direct_purchase',draft.asked); }
          catch (error) { if (error?.reply?.status===403) error.word='ap.desk.marketWho'; throw error; }
          state.draft={};
        }))]),
        theirs() ? null : button('ap.buy.change',()=>{
          const {slip_id,bought_at,lines}=draft.asked;
          state.draft={slip:slip_id,bought:wall(Date.parse(bought_at)),boughtSet:true,lines:lines.map(x=>({item:x.item_id,unit:x.uom_id,qty:x.qty,price:x.unit_price,place:x.location_id,lot:x.lot_code,expiry:x.expiry_date}))};
          Object.assign(state,{request:null,error:null});
          draw();
        }),back,el('small',{text:t('ap.desk.sameOrder')}));

      // A slip typed wrongly, before it bought anything. Nothing moves, so nobody else is asked; the reason stays readable and the number is free again.
      const wrong=draft.out ? state.book.slips.find(x=>x.slip_id===draft.out && x.can_withdraw===true) : null;
      if (wrong && on('withdraw_purchase_slip')) return wrap(el('div',{className:'ap-card'},facts(slipFacts(wrong))),el('p',{className:'ap-lead',text:t('ap.slip.why')}),
        openRequests(state.book.requests,'purchase').some(x=>!lapsed(x) && x.purchase.slip_id===wrong.slip_id) ? el('p',{className:'ap-note',text:t('ap.slip.asked')}) : null,
        field('reason',t('ws.field.reason'),el('input',{id:'reason',required:true,maxlength:500,autocomplete:'off',value:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }})),
        submit('ap.slip.do',()=>{
          const reason=draft.reason?.trim();
          if (!reason) return say('ap.desk.reasonRule');
          void work(async()=>{
            const scope=await scopeOf('SITE',wrong.site_id);
            if (!scope) throw {sent:true,word:'ap.desk.noPlace'};
            await send('withdraw_purchase_slip',{slip_id:wrong.slip_id,reason},scope);
            state.draft={left:true,site:draft.site};
            await market.load();
          });
        }),back);

      const slip=state.buyer && draft.slip ? slips.find(x=>x.slip_id===draft.slip) : null;
      if (slip) {
        const stores=places.filter(x=>x.site_id===slip.site_id), lines=draft.lines ??= [{}], lotted=(state.book.lot_goods ?? []).filter(g=>g.business_id===slip.business_id).map(g=>({...g,by_lot:true})), byItem=x=>lotted.find(g=>g.item_id===x.item);
        const head=el('div',{className:'ap-card'},facts(slipFacts(slip)));
        if (!stores.length) return wrap(head,el('p',{className:'ap-note',text:t('ap.desk.noStore')}),back);
        if (!state.goods.length) return wrap(head,t('ap.desk.noGoods'),ctx.open({...r,hub:'ITEMS',screen:'B06',op:undefined},t('ap.screen.B06')),back);
        if (stores.length===1) for (const x of lines) x.place=stores[0].location_id;
        // The paper says what was paid. What is typed has to come to the same sum, so a wrong price or a forgotten line shows here.
        const sumText=()=>{
          const sum=linesTotal(lines);
          if (!sum) return '';
          const rest=decimalLess(slip.total,sum), over=decimalLess(sum,slip.total);
          return t('ap.desk.total')+' '+money(sum,slip.currency)+(rest==='0' ? '' : ' · '+t(rest ? 'ap.desk.slipRest' : 'ap.desk.slipOver',{amount:money(rest ?? over,slip.currency)}));
        };
        const sum=el('strong',{className:'ap-desk-total','aria-live':'polite',text:sumText()});
        // Said before others are asked: what they agree to can only be recorded by somebody who may also receive goods there.
        return wrap(head,stores.some(x=>x.can_receive===false) ? el('p',{className:'ap-note',text:t('ap.desk.marketWho')}) : null,field('bought',t('ap.desk.boughtAt')+' · '+t('ap.dhaka'),moment('bought',0)),
          lineFields(lines,slip.currency,()=>{ sum.textContent=sumText(); },(x,id)=>[lotFields(byItem(x),x,id),stores.length===1 ? null
            : field(id+'place',t('ap.desk.store'),select(id+'place',stores.map(p=>[p.location_id,publicName(p.location_code) || t('ap.desk.store')]),x.place,value=>{ x.place=value; }))].flat()),
          sum,until(),
          submit('ap.desk.ask',()=>{
            if (!linesFit(lines)) return;
            if (lines.some(x=>byItem(x) && !LOT_CODE.test(x.lot ?? ''))) return say('ap.make.lotRule');
            if (lines.some(x=>byItem(x)?.expiry_required===true && !x.expiry)) return say('ap.make.expiryRule');
            if (lines.some(x=>!x.place)) return say('ap.desk.storeRule');
            const total=linesTotal(lines);
            if (!total) return say('ap.no.rounding');
            if (whole(total)!==whole(slip.total)) return say('ap.no.slipTotal');
            // The field has minutes only. Untouched it means now.
            const at=draft.boughtSet ? instantOf('bought') : new Date(clock()-2000).toISOString();
            if (!at || Date.parse(at)>clock()) return say('ap.no.future');
            if (!later('until')) return say('ap.desk.untilRule');
            const goods=cleaned(lines).map((x,i)=>({...x,location_id:lines[i].place,...(byItem(lines[i]) ? {lot_code:lines[i].lot,...(lines[i].expiry ? {expiry_date:lines[i].expiry} : {})} : {})}));
            const body=once(JSON.stringify([slip.slip_id,goods,draft.boughtSet && at,later('until')]),()=>({supplier_id:slip.supplier_id,slip_id:slip.slip_id,bought_at:at,lines:goods,valid_until:later('until')}));
            void work(async()=>{
              const receipt=await send('request_direct_purchase_approval',body), {valid_until,...asked}=body;
              state.draft={asked,about:slip,request:receipt.approval_request_id};
              Object.assign(state,{once:{},request:null});
            });
          }),back);
      }

      if (draft.fresh) {
        const sites=[...new Map(places.map(x=>[x.site_id,publicName(x.site_label) || t('ap.site')]))];
        const site=r.site ?? (sites.length===1 ? sites[0][0] : draft.site ?? state.site);
        if (!sites.length) return wrap(el('p',{className:'ap-note',text:t('ap.desk.noStore')}),back);
        if (!state.suppliers) return wrap(sites.length>1 && state.buyer ? siteField(sites) : null,site ? el('p',{className:'ap-note',text:t('ap.desk.noSellers')}) : null,back);
        if (!state.suppliers.length) return wrap(t('ap.desk.noSupplier'),ctx.open({...r,hub:'PARTIES',screen:'B11',op:undefined},t('ap.screen.B11')),back);
        const currency=ctx.entities.find(x=>x.id===ctx.entity)?.currency;
        return wrap(el('h3',{className:'ap-h',text:t('ap.desk.newSlip')}),sites.length>1 && state.buyer ? siteField(sites) : null,
          field('supplier',t('ap.desk.supplier'),select('supplier',state.suppliers.map(x=>[x.id,displayName(x.label,'ap.desk.supplier')]),draft.supplier,id=>{ draft.supplier=id; })),
          field('slipNo',t('ap.desk.slipNo'),el('input',{id:'slipNo',type:'text',maxlength:160,autocomplete:'off',value:draft.slipNo ?? '',oninput:e=>{ draft.slipNo=latinDigits(e.target.value.trim()); }}),t('ap.desk.slipRule')),
          field('slipTotal',t('ap.desk.slipTotal')+(currency ? ' · '+taka(currency) : ''),numeric('slipTotal',draft.total,value=>{ draft.total=value; })),
          submit('ap.desk.saveSlip',()=>{
            if (!sites.some(([id])=>id===site)) return say('ap.choose');
            if (!draft.supplier) return say('ap.desk.supplierRule');
            if (!validNoteNumber(draft.slipNo)) return say('ap.desk.slipRule');
            if (!validMoney(draft.total)) return say('ap.desk.amountRule');
            const said={supplier_id:draft.supplier,slip_no:draft.slipNo,total:draft.total}, id=JSON.stringify([site,said]);
            void work(async()=>{
              const scope=await scopeOf('SITE',site);
              if (!scope) throw {sent:true,word:'ap.desk.noPlace'};
              const step=placeFor(draft.paper?.id===id ? draft.paper : draft.paper={id});
              step.intent ??= (await send('open_purchase_slip',{...said,expires_at:step.expires ??= new Date(clock()+3600000).toISOString()},scope)).intent_id;
              const {artifact_id}=await send('register_purchase_slip',{intent_id:step.intent,...said,captured_at:step.at ??= new Date(clock()-5000).toISOString()},scope);
              // Who buys goes on with this slip. Who only took it in is told that it is saved.
              state.draft=state.buyer ? {slip:artifact_id} : {saved:true,site};
              state.once={};
              await market.load();
            });
          }),back);
      }

      const asked=openRequests(state.book.requests,'purchase').filter(here), taken=new Set(asked.filter(x=>!lapsed(x)).map(x=>x.purchase.slip_id));
      const out=x=>x.can_withdraw===true && on('withdraw_purchase_slip');
      // One that is asked for already stands above. It stays here only for who may take it out.
      const waitingSlips=slips.filter(x=>!taken.has(x.slip_id) || out(x)), gone=state.book.withdrawn.filter(here), buys=state.buyer && on('b04_record_direct_purchase');
      const card=x=>[el('span',{className:'ap-row-name'},el('strong',{text:publicName(x.supplier_label)}),' · ',code(x.slip_no),
        el('small',{className:'ap-card-note',text:[publicName(x.site_label),stamp(x.registered_at)].filter(Boolean).join(' · ')})),x.total===undefined ? null : el('span',{text:money(x.total,x.currency)})];
      return wrap(state.buyer ? null : siteField(ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')])),
        draft.saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.desk.slipSaved')}) : null,
        draft.left ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.slip.done')}) : null,
        el('p',{className:'ap-lead',text:t('ap.desk.marketLead')}),
        askedCards('ap.desk.askedMarket',asked,x=>[el('strong',{text:publicName(x.supplier_label)}),' · ',money(x.total,x.currency),
          el('small',{className:'ap-card-note',text:[code(x.slip_no),publicName(x.site_label),stamp(x.asked_at)].filter(Boolean).join(' · ')})],x=>{
            state.draft={asked:x.purchase,about:x,request:x.request_id};
            Object.assign(state,{request:x,error:null});
            draw();
          }),
        el('h3',{className:'ap-h',text:t('ap.desk.slips')}),
        waitingSlips.length ? el('ul',{className:'ap-cards'},waitingSlips.map(x=>el('li',{},buys && !taken.has(x.slip_id)
          ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ state.draft={slip:x.slip_id}; draw(); }},card(x)) : el('div',{className:'ap-row'},card(x)),
          out(x) ? button('ap.slip.out',()=>{ state.draft={out:x.slip_id,site:draft.site}; state.error=null; draw(); },{'aria-label':t('ap.slip.out')+' · '+[publicName(x.supplier_label),code(x.slip_no)].filter(Boolean).join(' · ')}) : null))) : el('p',{text:t('ap.desk.noSlip')}),
        state.book.more_slips===true ? el('p',{className:'ap-note',text:t('ap.desk.newestOnly')}) : null,
        on('register_purchase_slip') ? button('ap.desk.newSlip',()=>{ state.draft={fresh:true,site:draft.site}; draw(); }) : null,
        gone.length ? el('details',{className:'ap-more'},el('summary',{text:t('ap.slip.gone')}),el('ul',{className:'ap-rows'},gone.map(x=>el('li',{className:'ap-report-row'},el('div',{},
          el('strong',{text:[publicName(x.supplier_label),code(x.slip_no)].filter(Boolean).join(' · ')}),el('small',{className:'ap-card-note',text:[publicName(x.site_label),stamp(x.withdrawn_at),x.reason].filter(Boolean).join(' · ')})),
          x.total===undefined ? null : el('s',{text:money(x.total,x.currency)}))))) : null,again);
    }};
  // ------------------------------------------------------------------ S10, B27, S11, B24: goods used, waste, a count and its differences (K-152)
  // Each piece of work stands on one paper sheet. The page keeps its number, and the server lets one sheet serve once.
  const paper={
    older:()=>state.book.more_sheets===true ? el('p',{className:'ap-note',text:t('ap.desk.newestOnly')}) : null,
    open:(kind,site)=>state.book.sheets.filter(x=>x.sheet_kind===kind && x.site_id===site),
    fields(kind,site) {
      const open=paper.open(kind,site), chosen=open.some(x=>x.sheet_id===draft.sheet);
      return [open.length ? field('sheet',t('ap.desk.sheet'),el('select',{id:'sheet',onchange:e=>{ draft.sheet=e.target.value; draw(); }},el('option',{value:'',text:t('ap.desk.newPaper'),selected:!chosen}),
          open.map(x=>el('option',{value:x.sheet_id,text:code(x.sheet_no)+' · '+stamp(x.registered_at),selected:draft.sheet===x.sheet_id})))) : null,paper.older(),
        chosen ? null : field('sheetNo',t('ap.desk.sheetNo'),el('input',{id:'sheetNo',type:'text',maxlength:160,autocomplete:'off',value:draft.sheetNo ?? '',oninput:e=>{ draft.sheetNo=latinDigits(e.target.value.trim()); }}),t('ap.desk.sheetRule'))];
    },
    ready:(kind,site)=>paper.open(kind,site).some(x=>x.sheet_id===draft.sheet) || validNoteNumber(draft.sheetNo) || !!say('ap.desk.sheetRule'),
    number:(kind,site)=>paper.open(kind,site).find(x=>x.sheet_id===draft.sheet)?.sheet_no ?? draft.sheetNo,
    // Kept by the server once. A second press after a lost answer names the same place and the same sheet.
    async keep(kind,site,scope) {
      const known=paper.open(kind,site).find(x=>x.sheet_id===draft.sheet);
      if (known) return known.sheet_id;
      const said={sheet_kind:kind,sheet_no:draft.sheetNo}, id=JSON.stringify([site,said]);
      const step=placeFor(draft.paper?.id===id ? draft.paper : draft.paper={id});
      step.intent ??= (await send('open_stock_sheet',{...said,expires_at:step.expires ??= new Date(clock()+3600000).toISOString()},scope)).intent_id;
      const {artifact_id}=await send('register_stock_sheet',{intent_id:step.intent,...said,captured_at:step.at ??= new Date(clock()-5000).toISOString()},scope);
      state.book.sheets.push({sheet_id:artifact_id,sheet_no:said.sheet_no,sheet_kind:kind,site_id:site,registered_at:new Date(clock()).toISOString()});
      return draft.sheet=artifact_id;
    }};
  // Goods kept by lot stand on the shelf once for each lot. Who takes goods out names the goods: the server lets the lot go first that ends first.
  const kinds=shelf=>shelf.filter((x,i)=>shelf.findIndex(y=>y.item_id===x.item_id)===i);
  const lotOf=x=>[displayName(x.item_label),lotText(x)].filter(Boolean).join(' · ');
  // The goods the server knows at one place, all pages of it.
  async function readShelf(scope) {
    const rows=[];
    let after;
    for (let page=0;page<50;page++) {
      const body=lists(await ask('stock_places',{location_id:state.draft.place,...(after ? {after_account_id:after} : {})},scope),'rows');
      rows.push(...body.rows);
      after=body.next_after;
      if (!after) return rows;
    }
    throw Error();
  }
  const placeText=x=>publicName(x.location_code) || t('ap.desk.store');
  const shelfUnits=x=>x.units.map(u=>[u.uom_id,unitName(u.unit)]);
  const amountOf=(qty,unit)=>digits(qty)+' '+unitName(unit);
  const momentOf=(id,from)=>{
    // The field has minutes only. Untouched it means now, or the moment the page gives.
    const at=draft[id+'Set'] ? instantOf(id) : new Date(from ?? clock()-2000).toISOString();
    return at && Date.parse(at)<=clock() ? at : null;
  };
  // Work at one site, asked and read at that site: who counts there must not be told what the books hold, whatever else they may do.
  const floor={
    async load() {
      const site=r.site ?? state.draft.site ?? (ctx.sites.length===1 ? ctx.sites[0].id : null);
      Object.assign(state,{ready:true,site,book:null,shelf:null,scope:site && await scopeOf('SITE',site)});
      if (!state.scope) return;
      state.book=lists(await ask('stock_places',{},state.scope),'sheets','places');
      if (state.book.places.length===1) state.draft.place=state.book.places[0].location_id;
      if (!state.book.places.some(x=>x.location_id===state.draft.place)) delete state.draft.place;
      if (state.draft.place) state.shelf=await readShelf(state.scope);
    },
    place:()=>state.book.places.find(x=>x.location_id===draft.place),
    head() {
      const move=change=>{ change(); for (const x of ['lines','seen','shown','from']) delete draft[x]; if (!draft.countedSet) delete draft.counted; void work(()=>PAGES[page].load()); };
      const site=r.site ? null : field('site',t('ap.site'),select('site',ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')]),state.site,id=>move(()=>{ draft.site=id; delete draft.place; delete draft.sheet; })));
      if (!ctx.sites.length) return t('ap.sitesNone');
      if (!state.site) return site;
      if (!state.scope) return [site,el('p',{className:'ap-note',text:t('ap.desk.noPlace')})];
      if (!state.book.places.length) return [site,el('p',{className:'ap-note',text:t('ap.desk.noStore')})];
      return [site,state.book.places.length>1 ? field('place',t('ap.desk.store'),select('place',state.book.places.map(x=>[x.location_id,placeText(x)]),draft.place,id=>move(()=>{ draft.place=id; }))) : null,
        state.shelf && !state.shelf.length ? el('p',{className:'ap-note',text:t('ap.desk.shelfEmpty')}) : null];
    },
    facts:(kind,time,at)=>facts([['ap.site',publicName(floor.place().site_label)],['ap.desk.store',placeText(floor.place())],['ap.desk.sheetNo',code(paper.number(kind,state.site))],[time,stamp(at)+' · '+t('ap.dhaka')]]),
    change:()=>button('ap.buy.change',()=>{ state.review=null; state.error=null; draw(); })};

  const use={
    load:floor.load,
    view() {
      if (state.done) return done('ap.desk.useSaved',state.done,ctx.open({...r,hub:'STOCK',screen:r.site ? 'S06' : 'B22',op:undefined,record:undefined},t(r.site ? 'ap.screen.S06' : 'ap.screen.B22')),fresh('ap.read.b04_issue_stock'));
      if (!on('b04_issue_stock')) return wrap(t('ap.denied'));
      if (!state.shelf?.length) return wrap(floor.head(),again());
      const lines=draft.lines ??= [{}], goods=id=>state.shelf.find(x=>x.item_id===id);
      if (state.review) return wrap(el('section',{className:'ap-card'},floor.facts('ISSUE','ap.desk.usedAt',state.review.actual_at),
          state.review.lines.map((x,i)=>el('div',{className:'ap-buy-summary'},el('strong',{text:num(i+1)+' · '+displayName(goods(x.item_id)?.item_label)}),
            el('span',{text:amountOf(x.qty,goods(x.item_id)?.units.find(u=>u.uom_id===x.uom_id)?.unit)})))),
        submit('ap.desk.saveUse',()=>void work(async()=>{
          const sheet_id=await paper.keep('ISSUE',state.site,state.scope);
          state.done=await send('b04_issue_stock',{...state.review,sheet_id},state.scope);
          state.review=null;
          state.draft={site:draft.site};
        })),floor.change());
      return wrap(el('p',{className:'ap-lead',text:t('ap.desk.useLead')}),floor.head(),paper.fields('ISSUE',state.site),
        field('used',t('ap.desk.usedAt')+' · '+t('ap.dhaka'),moment('used',0)),
        lines.map((x,i)=>{
          const id='use-'+i+'-', g=goods(x.item);
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ws.field.item_id')+' '+num(i+1)}),
            field(id+'item',t('ws.field.item_id'),select(id+'item',kinds(state.shelf).map(g=>[g.item_id,displayName(g.item_label)]),x.item,value=>{ x.item=value; x.unit=goods(value)?.base_uom_id; draw(); })),
            g && g.units.length>1 ? field(id+'unit',t('ap.desk.unit'),select(id+'unit',shelfUnits(g),x.unit,value=>{ x.unit=value; })) : null,
            field(id+'qty',t('ws.field.qty')+(g?.units.length===1 ? ' · '+unitName(g.base_unit) : ''),numeric(id+'qty',x.qty,value=>{ x.qty=value; })),
            lines.length>1 ? button('ap.removeItem',()=>{ lines.splice(i,1); draw(); }) : null);
        }),lines.length<1000 ? button('ap.addItem',()=>{ lines.push({}); draw(); }) : null,
        submit('ap.desk.reviewReceipt',()=>{
          if (!paper.ready('ISSUE',state.site)) return;
          if (lines.some(x=>!goods(x.item)?.units.some(u=>u.uom_id===x.unit))) return say('ap.choose');
          if (!lines.every(x=>validRequestQuantity(x.qty))) return say('ap.qtyRule');
          const actual_at=momentOf('used');
          if (!actual_at) return say('ap.no.future');
          Object.assign(state,{error:null,review:{location_id:draft.place,purpose_ref:state.site,actual_at,lines:lines.map((x,i)=>({line_key:String(i+1),item_id:x.item,uom_id:x.unit,qty:x.qty}))}});
          draw();
        }),again());
    }};

  // Counted blind: the page says which goods stand at the place, never how many the books have.
  const count={
    load:floor.load,
    view() {
      const list=ctx.open({...r,op:'stock_counts',record:undefined},t('ap.read.stock_counts'));
      if (state.done) return done('ap.desk.countSaved',state.done,list,fresh('ap.read.b04_record_count'));
      if (!on('b04_record_count')) return wrap(t('ap.denied'));
      if (!state.shelf?.length) return wrap(floor.head(),again());
      // The count begins when the goods are shown. Whatever moves from then on makes the server ask for a new one.
      draft.from ??= clock()-2000;
      const seen=draft.seen ??= {}, entry=x=>seen[x.account_id] ??= {unit:x.base_uom_id};
      const filled=state.shelf.filter(x=>seen[x.account_id]?.qty), blank=state.shelf.length-filled.length;
      const unitOf=x=>x.units.find(u=>u.uom_id===entry(x).unit)?.unit;
      if (state.review) return wrap(el('section',{className:'ap-card'},floor.facts('COUNT','ap.desk.countedAt',state.review.snapshot_at),
          filled.map(x=>el('div',{className:'ap-buy-summary'},el('strong',{text:lotOf(x)}),el('span',{text:amountOf(entry(x).qty,unitOf(x))}))),
          blank ? el('p',{className:'ap-note',text:t('ap.desk.notCounted',{n:num(blank)})}) : null),
        submit('ap.desk.saveCount',()=>void work(async()=>{
          const sheet_id=await paper.keep('COUNT',state.site,state.scope);
          try { state.done=await send('b04_record_count',{...state.review,sheet_id},state.scope); }
          catch (error) {
            // Goods moved since: what was counted no longer holds, so nothing of it is kept.
            if (/COUNT_STOCK_MOVED/.test(error?.reply?.body?.reason)) {
              state.review=null;
              for (const x of ['seen','counted','countedSet']) delete draft[x];
              draft.from=clock();
            }
            throw error;
          }
          state.review=null;
          state.draft={site:draft.site};
        })),floor.change());
      const shown=draft.shown ?? 50;
      return wrap(el('p',{className:'ap-lead',text:t('ap.desk.countLead')}),floor.head(),paper.fields('COUNT',state.site),
        field('counted',t('ap.desk.countedAt')+' · '+t('ap.dhaka'),moment('counted',0)),
        state.shelf.slice(0,shown).map((x,i)=>{
          const id='count-'+i+'-', y=entry(x);
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:lotOf(x)}),
            x.units.length>1 ? field(id+'unit',t('ap.desk.unit'),select(id+'unit',shelfUnits(x),y.unit,value=>{ y.unit=value; })) : null,
            field(id+'qty',t('ap.desk.counted')+(x.units.length===1 ? ' · '+unitName(x.base_unit) : ''),numeric(id+'qty',y.qty,value=>{ y.qty=value; })));
        }),shown<state.shelf.length ? button('ap.moreRows',()=>{ draft.shown=shown+50; draw(); },{text:t('ap.moreRows',{n:state.shelf.length-shown})}) : null,
        submit('ap.desk.reviewReceipt',()=>{
          if (!paper.ready('COUNT',state.site)) return;
          const got=state.shelf.filter(x=>seen[x.account_id]?.qty);
          if (!got.length) return say('ap.desk.qtyNone');
          // Nothing left is a count too.
          if (got.length>1000) return say('ap.desk.countMany');
          if (!got.every(x=>entry(x).qty==='0' || validRequestQuantity(entry(x).qty))) return say('ap.desk.countRule');
          if (!got.every(unitOf)) return say('ap.choose');
          const snapshot_at=momentOf('counted',draft.from);
          if (!snapshot_at) return say('ap.no.future');
          Object.assign(state,{error:null,review:{location_id:draft.place,snapshot_at,observations:got.map(x=>({account_id:x.account_id,observed_qty:entry(x).qty,uom_id:entry(x).unit}))}});
          draw();
        }),again());
    }};

  const ofHere=x=>r.site ? x.site_id===r.site : !r.business || ctx.sites.some(s=>s.id===x.site_id);
  const siteChoice=()=>r.site ? null : field('site',t('ap.site'),select('site',ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')]),state.site,id=>{ state.draft={site:id}; void work(()=>PAGES[page].load()); }));
  // Nothing of the company and no place of one's own at the site: say that, and let the person choose another site.
  const nowhere=()=>wrap(ctx.sites.length ? siteChoice() : t('ap.sitesNone'),state.site ? el('p',{className:'ap-note',text:t('ap.desk.noPlace')}) : null,again());
  // The highest worth an approval covers. Left empty it is the worth of today, up to the next hundredth, when the page can tell it.
  const ceiling=(worth,currency)=>field('limit',t('ap.desk.worth')+(currency ? ' · '+taka(currency) : ''),numeric('limit',draft.limit,value=>{ draft.limit=value; }),
    [worth ? t('ap.desk.worthNow',{amount:money(worth,currency)}) : '',t('ap.desk.worthRule')].filter(Boolean).join(' '));
  const currencyHere=()=>ctx.entities.find(x=>x.id===ctx.entity)?.currency;
  // The approval covers exactly what was asked. It is sent again unchanged once others have agreed.
  const settle=(summary,word,op,finished,after)=>wrap(summary,waiting(state.request,[checkAsked(),submit(word,()=>void work(async()=>{
      state.done=await send(op,draft.asked);
      state.doneWord=finished;
      state.draft={};
    }))]),theirs() ? null : button('ap.desk.askNew',()=>{ state.draft=after(draft); Object.assign(state,{request:null,error:null}); void work(()=>PAGES[page].load()); }),
    button('ap.back',()=>{ state.draft={}; Object.assign(state,{request:null,error:null}); void work(()=>PAGES[page].load()); }),el('small',{text:t('ap.desk.sameRequest')}));

  const waste={
    async load() {
      await companyOrSite('stock_places');
      state.shelf=null;
      if (!state.book) return;
      lists(state.book,'sheets','places','requests');
      if (!state.wide || !state.draft.fresh) return;
      const places=state.book.places.filter(ofHere);
      if (places.length===1) state.draft.place=places[0].location_id;
      if (!places.some(x=>x.location_id===state.draft.place)) delete state.draft.place;
      if (state.draft.place) state.shelf=await readShelf(ws.scope_id);
    },
    summary:(x,about)=>el('section',{className:'ap-card'},facts([['ws.field.item_id',lotOf(about)],['ws.field.qty',amountOf(x.qty,about.unit)],
      ['ap.desk.conditionTitle',t('ap.desk.condition.'+x.disposition_kind)],['ap.site',publicName(about.site_label)],['ap.desk.store',placeText(about)],['ap.desk.sheetNo',code(about.sheet_no)],
      ['ws.field.reason',x.reason],['ap.desk.worth',money(about.approved_limit,about.currency)]])),
    view() {
      if (state.done) return done(state.doneWord,state.done,ctx.open({...r,hub:'STOCK',screen:r.site ? 'S06' : 'B22',op:undefined,record:undefined},t(r.site ? 'ap.screen.S06' : 'ap.screen.B22')),fresh('ap.read.b04_record_disposition'));
      if (!state.book) return nowhere();
      if (draft.asked) return settle(waste.summary(draft.asked,draft.about),'ap.desk.saveWaste','b04_record_disposition','ap.desk.wasteSaved',({asked:x,about})=>({fresh:true,place:x.location_id,
        item:x.item_id,lot:x.lot_id,unit:x.uom_id,qty:x.qty,kind:x.disposition_kind,reason:x.reason,sheet:x.sheet_id,limit:about.approved_limit}));
      const places=state.book.places.filter(ofHere), back=button('ap.back',()=>{ state.draft={site:draft.site}; Object.assign(state,{error:null,shelf:null}); draw(); });
      if (draft.fresh) {
        if (!places.length) return wrap(el('p',{className:'ap-note',text:t('ap.desk.noStore')}),back);
        const place=places.find(x=>x.location_id===draft.place), sites=new Set(places.map(x=>x.site_id));
        const where=places.length>1 ? field('place',t('ap.desk.store'),select('place',places.map(x=>[x.location_id,[sites.size>1 ? publicName(x.site_label) : '',placeText(x)].filter(Boolean).join(' · ')]),draft.place,
          id=>{ for (const x of ['item','lot','unit','sheet']) delete draft[x]; draft.place=id; void work(waste.load); })) : null;
        if (!place || !state.shelf) return wrap(where,back);
        if (!state.shelf.length) return wrap(where,el('p',{className:'ap-note',text:t('ap.desk.shelfEmpty')}),back);
        // Waste names the lot itself: no order of dates decides here. A server that takes no lot yet would refuse these goods, and the page says so before anything is written.
        const byLots=state.book.waste_by_lot===true, loose=state.shelf.filter(x=>byLots || !x.lot_code), byLot=byLots ? [] : kinds(state.shelf.filter(x=>x.lot_code));
        const noLots=byLot.length ? el('p',{className:'ap-note',text:t('ap.lot.noWaste',{names:byLot.map(x=>displayName(x.item_label)).join(', ')})}) : null;
        if (!loose.length) return wrap(where,noLots,back);
        const keyOf=x=>x.lot_id ?? x.item_id, g=loose.find(x=>keyOf(x)===(draft.lot ?? draft.item)), currency=currencyHere();
        // The average cost is per base unit. In another unit the page does not guess.
        const worth=()=>g && draft.unit===g.base_uom_id && g.average_cost && validRequestQuantity(draft.qty) ? approvalLimit(orderTotal([{qty:draft.qty,unit_price:g.average_cost}]),2) : null;
        const limit=ceiling(worth(),currency), hint=limit.querySelector('small');
        const reckon=()=>{ const n=worth(); hint.textContent=[n ? t('ap.desk.worthNow',{amount:money(n,currency)}) : '',t('ap.desk.worthRule')].filter(Boolean).join(' '); };
        return wrap(el('p',{className:'ap-lead',text:t('ap.desk.wasteLead')}),where,noLots,
          field('item',t('ws.field.item_id'),select('item',loose.map(x=>[keyOf(x),lotOf(x)]),draft.lot ?? draft.item,id=>{
            const x=loose.find(x=>keyOf(x)===id);
            Object.assign(draft,{item:x?.item_id,lot:x?.lot_id ?? undefined,unit:x?.base_uom_id});
            draw();
          }),loose.some(x=>x.lot_code) ? t('ap.lot.wasteWhich') : undefined),
          g && g.units.length>1 ? field('unit',t('ap.desk.unit'),select('unit',shelfUnits(g),draft.unit,id=>{ draft.unit=id; reckon(); })) : null,
          field('qty',t('ws.field.qty')+(g?.units.length===1 ? ' · '+unitName(g.base_unit) : ''),numeric('qty',draft.qty,value=>{ draft.qty=value; reckon(); })),
          field('kind',t('ap.desk.conditionTitle'),select('kind',['DAMAGED','EXPIRED','SPOILED'].map(x=>[x,t('ap.desk.condition.'+x)]),draft.kind,x=>{ draft.kind=x; })),
          reasonField(),paper.fields('WASTE',place.site_id),limit,until(),
          submit('ap.desk.ask',()=>{
            const reason=draft.reason?.trim(), unit=g?.units.find(u=>u.uom_id===draft.unit), approved_limit=draft.limit || worth();
            if (!unit || !draft.kind) return say('ap.choose');
            if (!validRequestQuantity(draft.qty)) return say('ap.qtyRule');
            if (!reason) return say('ap.desk.wasteReason');
            if (!paper.ready('WASTE',place.site_id)) return;
            if (!validMoney(approved_limit)) return say('ap.desk.amountRule');
            if (!later('until')) return say('ap.desk.untilRule');
            void work(async()=>{
              const sheet_no=paper.number('WASTE',place.site_id), scope=await scopeOf('SITE',place.site_id);
              if (!scope) throw {sent:true,word:'ap.desk.noPlace'};
              const sheet_id=await paper.keep('WASTE',place.site_id,scope);
              const input={item_id:g.item_id,...(g.lot_id ? {lot_id:g.lot_id} : {}),uom_id:unit.uom_id,location_id:place.location_id,qty:draft.qty,disposition_kind:draft.kind,reason,sheet_id};
              const body=once(JSON.stringify([input,approved_limit,later('until')]),()=>({...input,approved_limit,valid_until:later('until')}));
              const receipt=await send('request_waste_approval',body);
              state.draft={asked:input,request:receipt.approval_request_id,about:{...place,item_label:g.item_label,lot_code:g.lot_code,expiry_date:g.expiry_date,unit:unit.unit,sheet_no,approved_limit,currency:receipt.currency ?? currency}};
              Object.assign(state,{once:{},request:null});
            });
          }),back);
      }
      const asked=openRequests(state.book.requests,'waste').filter(ofHere), taken=new Set(asked.filter(x=>!lapsed(x)).map(x=>x.waste.sheet_id));
      const open=state.book.sheets.filter(x=>x.sheet_kind==='WASTE' && ofHere(x) && !taken.has(x.sheet_id));
      // At a site the paper can be handed in. What is on it is entered by who answers for waste.
      const hand=state.wide || !on('b04_record_disposition') ? null : [el('h3',{className:'ap-h',text:t('ap.desk.sheetHand')}),field('sheetNo',t('ap.desk.sheetNo'),
        el('input',{id:'sheetNo',type:'text',maxlength:160,autocomplete:'off',value:draft.sheetNo ?? '',oninput:e=>{ draft.sheetNo=latinDigits(e.target.value.trim()); }}),t('ap.desk.sheetRule')),
        submit('ap.desk.saveSheet',()=>{
          delete draft.sheet;
          if (!validNoteNumber(draft.sheetNo)) return say('ap.desk.sheetRule');
          void work(async()=>{ await paper.keep('WASTE',state.site,state.scope); state.draft={site:draft.site,saved:true}; await waste.load(); });
        })];
      return wrap(state.wide ? null : siteChoice(),draft.saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.desk.sheetSaved')}) : null,
        el('p',{className:'ap-lead',text:t('ap.desk.wasteLead')}),
        askedCards('ap.desk.askedWaste',asked,x=>[el('strong',{text:lotOf(x)}),' · ',amountOf(x.waste.qty,x.unit),
          el('small',{className:'ap-card-note',text:[t('ap.desk.condition.'+x.waste.disposition_kind),publicName(x.site_label),stamp(x.asked_at)].filter(Boolean).join(' · ')})],x=>{
            state.draft={asked:x.waste,about:x,request:x.request_id};
            Object.assign(state,{request:x,error:null});
            draw();
          }),
        open.length ? [el('h3',{className:'ap-h',text:t('ap.desk.sheetsOpen')}),el('ul',{className:'ap-cards'},open.map(x=>{
          const text=el('span',{className:'ap-row-name'},el('strong',{text:code(x.sheet_no)}),el('small',{className:'ap-card-note',text:[publicName(x.site_label),stamp(x.registered_at)].filter(Boolean).join(' · ')}));
          return el('li',{},state.wide && on('b04_record_disposition') ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{
            const own=places.filter(p=>p.site_id===x.site_id);
            state.draft={fresh:true,sheet:x.sheet_id,...(own.length===1 ? {place:own[0].location_id} : {})};
            void work(waste.load);
          }},text) : el('div',{className:'ap-row'},text));
        }))] : null,paper.older(),
        state.wide && on('b04_record_disposition') ? button('ap.desk.newWaste',()=>{ state.draft={fresh:true}; void work(waste.load); }) : hand,again());
    }};

  // ------------------------------------------------------------------ B20: goods go back to the supplier (C-205, K-220)
  // The person says which goods of which delivery, how much and why. What they are worth and what the supplier then owes the server works out.
  const BACK_CONDITIONS=['DAMAGED','EXPIRED','SPOILED','WRONG_GOODS','GOOD'];
  const conditionWord=x=>t((['GOOD','WRONG_GOODS'].includes(x) ? 'ap.sentback.condition.' : 'ap.desk.condition.')+x);
  const sentback={
    read:(more={})=>ask('supplier_returns',{business_id:r.business,...(r.site ? {site_id:r.site} : {}),...more}),
    async load() {
      const d=state.draft, body=lists(await sentback.read(d.receipt ? {receipt_id:d.receipt} : {}),'rows','sheets','requests','returned');
      heard(body.as_of);
      state.ready=true;
      // A paper that stands in a request which can still be carried out is not offered a second time.
      const held=new Set(body.requests.filter(x=>openRequest(x) && !useless(x) && !x.why_not).map(x=>x.request?.evidence_id));
      state.book={...body,sheets:body.sheets.filter(x=>!held.has(x.sheet_id)).map(x=>({...x,sheet_kind:'SUPPLIER_RETURN'}))};
      if (d.request) state.request=body.requests.find(x=>x.request_id===d.request) ?? {state:'CLOSED'};   // the server lists open ones only
    },
    async more() {
      const body=lists(await sentback.read({after_receipt_id:state.book.next_after}),'rows');
      state.book={...state.book,rows:[...state.book.rows,...body.rows],next_after:body.next_after};
    },
    dead:x=>useless(x) ?? (x?.why_not ? refusalText(x.why_not,has) : null),
    why:x=>({ALL_BACK:'ap.sentback.allBack',NOTHING_HERE:'ap.sentback.noneHere',SITE_NOT_ACTIVE:'ap.no.place'})[x] ?? 'ap.no.other',
    leave(more={}) { state.draft=more; Object.assign(state,{request:null,error:null,once:{}}); void work(()=>sentback.load()); },
    home:()=>button('ap.back',()=>sentback.leave()),
    number:x=>t(x.from_market ? 'ap.desk.slipNo' : 'ap.desk.note')+' '+code(x.note_no),
    name:x=>[el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),' · ',sentback.number(x)],
    where:x=>[x.from_market ? t('ap.read.direct_purchases') : code(x.order_code),r.site ? '' : publicName(x.site_label),stamp(x.received_at)].filter(Boolean).join(' · '),
    goods:rows=>(rows ?? []).map(l=>[lotOf(l),amountOf(l.qty,l.unit)].join(' ')).join(', '),
    // What the server keeps of a request, as it is sent again to carry it out.
    said:q=>({receipt_id:q.receipt_id,lines:q.return_lines.map(l=>({receipt_line_id:l.original_line_id,qty:l.qty,uom_id:l.uom_id,condition:l.condition,...(l.lot_id ? {lot_id:l.lot_id} : {})})),reason:q.reason,sheet_id:q.evidence_id}),
    about:(x,more=[])=>el('section',{className:'ap-card'},facts([['ap.desk.supplier',displayName(x.supplier_label,'ap.desk.supplier')],[x.from_market ? 'ap.desk.slipNo' : 'ap.desk.note',code(x.note_no)],
      ['ap.home.step.order',x.from_market ? '' : code(x.order_code)],['ap.site',publicName(x.site_label)],['ap.desk.arrived',stamp(x.received_at)+' · '+t('ap.dhaka')],...more])),
    // The most that can go back, in the unit that is written, and all of it in the unit of the shelf: a person sees kilos and writes bags.
    most:(l,id)=>{ const u=l.units.find(u=>u.uom_id===id) ?? l.units[0]; return t('ap.sentback.most',{n:amountOf(u.most,u.unit)})+(u.unit===l.unit ? '' : ' '+t('ap.sentback.mostAll',{n:amountOf(l.can_return,l.unit)})); },
    line(l,x,only) {
      const d=(draft.lines ??= {})[l.receipt_line_id] ??= {}, id='l'+l.line_no, parts=[['came',l.received],['back',l.returned],['billed',l.billed],['here',l.here]];
      const asked=state.book.requests.filter(q=>openRequest(q) && !sentback.dead(q) && q.request?.receipt_id===x.receipt_id)
        .flatMap(q=>q.request.return_lines.map((y,i)=>y.original_line_id===l.receipt_line_id ? amountOf(q.lines[i].qty,q.lines[i].unit) : null)).filter(Boolean);
      const head=el('div',{},el('strong',{text:lotOf(l)}),el('p',{className:'ap-card-note',text:parts.filter(([k,n])=>['came','here'].includes(k) || /[1-9]/.test(n)).map(([k,n])=>t('ap.sentback.'+k)+' '+amountOf(n,l.unit)).join(' · ')}),
        asked.length ? el('p',{className:'ap-card-note',text:t('ap.sentback.askedHere')+' '+asked.join(', ')}) : null);
      if (l.why_not || !l.units.length) return el('section',{className:'ap-card'},head,el('p',{className:'ap-note',text:t(sentback.why(l.why_not ?? 'NOTHING_HERE'))}));
      const unit=l.units.find(u=>u.uom_id===d.unit) ?? l.units[0];
      d.unit=unit.uom_id;
      const named=(k,text)=>only ? text : lotOf(l)+' · '+text;       // several goods stand on one page: each field says whose it is
      const box=(k,text,control,hint)=>{ control.setAttribute('aria-label',named(k,text)); return field(id+k,text,control,hint); };
      const much=box('qty',t('ap.sentback.howMuch')+(l.units.length===1 ? ' · '+unitName(unit.unit) : ''),numeric(id+'qty',d.qty,v=>{ d.qty=v; }),sentback.most(l,d.unit));
      return el('section',{className:'ap-card'},head,much,
        l.units.length>1 ? box('unit',t('ap.desk.unit'),select(id+'unit',shelfUnits(l),d.unit,v=>{ d.unit=v; much.querySelector('small').textContent=sentback.most(l,v); })) : null,
        box('condition',t('ap.desk.conditionTitle'),select(id+'condition',BACK_CONDITIONS.map(c=>[c,conditionWord(c)]),d.condition,v=>{ d.condition=v; })));
    },
    ask(x) {
      const head=sentback.about(x);
      if (x.why_not) return wrap(head,el('p',{className:'ap-note',role:'note',text:t(sentback.why(x.why_not))}),sentback.home());
      const free=x.lines.filter(l=>!l.why_not && l.units.length), rows=x.lines.map(l=>sentback.line(l,x,x.lines.length===1));
      if (!free.length) return wrap(head,...rows,sentback.home());
      return wrap(head,el('p',{className:'ap-lead',text:t('ap.sentback.fill')}),...rows,
        field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:500,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }}),t('ap.sentback.reasonHint')),
        paper.fields('SUPPLIER_RETURN',x.site_id),until(),el('p',{className:'ap-note',text:t('ap.sentback.askWhy')}),
        submit('ap.desk.ask',()=>{
          const chosen=free.map(l=>[l,draft.lines[l.receipt_line_id]]).filter(([,d])=>d.qty), reason=(draft.reason ?? '').trim();
          if (!chosen.length) return say('ap.sentback.nothing');
          for (const [l,d] of chosen) {
            const most=l.units.find(u=>u.uom_id===d.unit).most, of=(...what)=>say('ap.sentback.of',{goods:lotOf(l),what:what.join(' ')});       // many goods stand on one page: what is wrong is said of the one it is about
            if (!validRequestQuantity(d.qty)) return of(t('ap.qtyRule'));
            if (decimalLess(most,d.qty)===null) return of(sentback.most(l,d.unit),t(decimalLess(l.here,decimalLess(l.received,l.returned))===null ? 'ap.no.short' : 'ap.no.sentMuch'));
            if (!d.condition) return of(t('ap.sentback.conditionRule'));
          }
          if (!reason) return say('ap.sentback.reasonHint');
          if (!paper.ready('SUPPLIER_RETURN',x.site_id)) return;
          if (!later('until')) return say('ap.desk.untilRule');
          void work(async()=>{
            let sheet_id;
            try { sheet_id=await paper.keep('SUPPLIER_RETURN',x.site_id,x.scope_id); }
            catch (error) { if (error?.reply?.status===403) error.word='ap.sentback.paperWho'; throw error; }
            const input={receipt_id:x.receipt_id,lines:chosen.map(([l,d])=>({receipt_line_id:l.receipt_line_id,qty:d.qty,uom_id:d.unit,condition:d.condition,...(l.lot_id ? {lot_id:l.lot_id} : {})})),reason,sheet_id};
            const {approval_request_id:request}=await send('request_supplier_return_approval',once(JSON.stringify([input,later('until')]),()=>({...input,valid_until:later('until')})));
            state.draft={receipt:x.receipt_id,request};
            state.once={};
            await sentback.load();
          });
        }),sentback.home());
    },
    asked(x) {
      const dead=sentback.dead(x), may=state.book.may?.send_back===true && on('b04_return_supplier_goods',catalog.screens?.b04_purchase), q=x.request;
      return wrap(sentback.about(x,[['ws.field.reason',x.reason],['ap.sentback.worth',money(x.amount,x.currency)],['ap.sentback.owes',/[1-9]/.test(x.supplier_owes ?? '') ? money(x.supplier_owes,x.currency) : '']]),
        el('ul',{className:'ap-rows'},x.lines.map(l=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:lotOf(l)}),el('small',{className:'ap-card-note',text:conditionWord(l.condition)})),el('strong',{text:amountOf(l.qty,l.unit)})))),
        dead ? el('p',{className:'ap-note',role:'note',text:t(dead)}) : waiting(x,[x.mine ? button('ap.desk.checkApproval',()=>void work(()=>sentback.load())) : null,
          may && (x.mine || x.can_finish) ? submit('ap.read.b04_return_supplier_goods',()=>void work(async()=>{
            state.done=await send('b04_return_supplier_goods',sentback.said(q));
            state.draft={};
          })) : null].filter(Boolean)),
        !dead && !may ? el('p',{className:'ap-note',text:t('ap.sentback.askWho')}) : null,
        dead && state.book.may?.ask===true ? button('ap.desk.askNew',()=>sentback.leave({receipt:q.receipt_id,reason:q.reason,sheet:q.evidence_id,
          lines:Object.fromEntries(q.return_lines.map(l=>[l.original_line_id,{qty:l.qty,unit:l.uom_id,condition:l.condition}]))})) : null,
        sentback.home(),el('small',{text:t('ap.desk.sameRequest')}));
    },
    view() {
      const moves=()=>ctx.open({...r,hub:'STOCK',screen:'B22',op:undefined,record:undefined},t('ap.report.stock_movements'));
      const toCredit=()=>deskReady(catalog,'supplier_credits') ? ctx.open({...r,hub:'BUYING',screen:'B20',op:'supplier_credits',record:undefined},t('ap.read.supplier_credits')) : null;
      if (state.done) return done('ap.sentback.done',state.done,toCredit(),moves(),fresh('ap.read.supplier_returns'));
      const {rows,requests,returned,delivery,may={}}=state.book, mayAsk=may.ask===true && on('request_supplier_return_approval'), request=draft.request && state.request;
      if (request?.request) return sentback.asked(request);
      if (request) return wrap(waiting(request),sentback.home());
      if (draft.receipt && delivery && mayAsk) return sentback.ask(delivery);
      const asked=openRequests(requests,'request');
      const card=x=>el('span',{className:'ap-row-name'},...sentback.name(x),el('small',{className:'ap-card-note',text:sentback.where(x)}),
        el('small',{className:'ap-card-note',text:x.lines.filter(l=>l.why_not!=='ALL_BACK').map(l=>lotOf(l)+' '+amountOf(l.can_return,l.unit)).join(', ')}));
      return wrap(el('p',{className:'ap-lead',text:t('ap.sentback.lead')}),
        askedCards('ap.sentback.asked',asked,x=>[...sentback.name(x),' · ',money(x.amount,x.currency),el('small',{className:'ap-card-note',text:sentback.goods(x.lines)})],x=>sentback.leave({request:x.request_id,receipt:x.receipt_id}),sentback.dead),
        el('h3',{className:'ap-h',text:t('ap.sentback.which')}),!mayAsk ? el('p',{className:'ap-note',text:t('ap.sentback.askWho')}) : null,
        rows.length ? el('ul',{className:'ap-cards'},rows.map(x=>el('li',{},mayAsk && !x.why_not ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>sentback.leave({receipt:x.receipt_id})},card(x)) : el('div',{className:'ap-row'},card(x)),
          x.why_not ? el('small',{className:'ap-card-note',text:t(sentback.why(x.why_not))}) : null))) : el('p',{text:t('ap.sentback.none')}),
        state.book.next_after ? button('ap.sentback.older',()=>void work(()=>sentback.more())) : null,
        returned.length ? [el('h3',{className:'ap-h',text:t('ap.sentback.past')}),el('ul',{className:'ap-rows'},returned.map(x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),
          el('small',{className:'ap-card-note',text:x.lines.map(l=>[lotOf(l)+' '+amountOf(l.qty,l.unit),conditionWord(l.condition),l.taken_back_at && !x.taken_back ? t('ap.sentback.undone') : ''].filter(Boolean).join(' · ')).join(', ')}),
          el('small',{className:'ap-card-note',text:[sentback.number(x),t('ap.desk.sheetNo')+' '+code(x.sheet_no),publicName(x.site_label),stamp(x.returned_at)].filter(Boolean).join(' · ')}),
          el('small',{className:'ap-card-note',text:x.reason}),
          x.taken_back ? el('span',{className:'ap-chip',text:t('ap.sentback.undone')}) : /[1-9]/.test(x.supplier_owes ?? '') ? el('small',{className:'ap-card-note',text:[t('ap.sentback.owed')+' '+money(x.supplier_owes,x.currency),/[1-9]/.test(x.credited ?? '') ? t('ap.credit.came')+' '+money(x.credited,x.currency) : ''].filter(Boolean).join(' · ')}) : null),
          el(x.taken_back ? 's' : 'strong',{text:money(x.total,x.currency)})))),el('p',{className:'ap-note'},t('ap.sentback.fix'),' ',moves()),returned.some(x=>!x.taken_back && /[1-9]/.test(x.supplier_owes ?? '')) ? toCredit() : null] : null,
        state.book.more_returned===true ? el('p',{className:'ap-note',text:t('ap.desk.newestOnly')}) : null,again());
    }};

  // ------------------------------------------------------------------ B20, B21: the supplier's credit note for billed goods that went back (C-298, K-221)
  // The person picks the return and compares the sum with the supplier's paper. The sum is the server's; the number and the day are on the paper.
  const same=(a,b)=>decimalLess(a,b)!==null && decimalLess(b,a)!==null;
  const creditnote={
    async load() {
      if (!await company.find()) return;
      const d=state.draft;
      state.book=lists(await ask('supplier_credits',{entity_id:state.entity,...(d.pair ?? {}),...(d.pair && d.said ? {credit_lines:d.said} : {})},state.scope),'rows','papers','requests','credited');
      if (d.request) state.request=state.book.requests.find(x=>x.request_id===d.request) ?? {state:'CLOSED'};   // the server lists open ones only
    },
    dead:x=>useless(x) ?? (x?.why_not ? refusalText(x.why_not,has) : null),
    leave(more={}) { state.draft={entity:draft.entity,...more}; Object.assign(state,{request:null,error:null,once:{}}); void work(()=>creditnote.load()); },
    home:()=>button('ap.back',()=>creditnote.leave()),
    bill:x=>[t('ap.desk.bill')+' '+code(x.bill_number),ctx.day(x.bill_date)].filter(Boolean).join(' · '),
    from:x=>[t('ap.desk.sheetNo')+' '+code(x.sheet_no),publicName(x.site_label),stamp(x.returned_at)].filter(Boolean).join(' · '),
    goods:(rows,qty)=>(rows ?? []).map(l=>lotOf(l)+' '+amountOf(l[qty],l.unit)).join(', '),
    key:l=>l.return_line_id+'/'+l.original_invoice_line_id,
    before:x=>[code(x.credit_number),ctx.day(dhakaDay(x.credited_at)),x.amount ? money(x.amount,x.currency) : '',x.reason].filter(Boolean).join(' · '),
    line:x=>[el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),' · ',money(x.amount,x.currency),el('small',{className:'ap-card-note',text:creditnote.bill(x)})],
    about:(x,more=[])=>el('section',{className:'ap-card'},facts([['ap.desk.supplier',displayName(x.supplier_label,'ap.desk.supplier')],['ap.credit.goodsBack',creditnote.from(x)],['ws.field.reason',x.reason],['ap.desk.bill',[code(x.bill_number),ctx.day(x.bill_date)].filter(Boolean).join(' · ')],...more])),
    // Whether the bill goes down by it, and what stays with the supplier for a later bill.
    effect:x=>[['ap.credit.billDown',/[1-9]/.test(x.bill_takes ?? '') ? money(x.bill_takes,x.currency) : ''],['ap.credit.stays',/[1-9]/.test(x.supplier_owes ?? '') ? money(x.supplier_owes,x.currency) : '']],
    // Fewer goods than went back: the quantities are said, and the server counts the sum again.
    fewer(x) {
      const all=draft.all, said=draft.qty ??= Object.fromEntries(all.map(l=>[creditnote.key(l),x.lines.find(y=>creditnote.key(y)===creditnote.key(l))?.qty ?? '']));
      return wrap(creditnote.about(x),el('p',{className:'ap-lead',text:t('ap.credit.fewerLead')}),all.map((l,i)=>{
        const control=numeric('q'+i,said[creditnote.key(l)],v=>{ said[creditnote.key(l)]=v; }), text=t('ap.credit.onPaper')+' · '+unitName(l.unit);
        control.setAttribute('aria-label',all.length>1 ? lotOf(l)+' · '+text : text);
        return el('section',{className:'ap-card'},el('strong',{text:lotOf(l)}),el('p',{className:'ap-card-note',text:t('ap.credit.most')+' '+amountOf(l.most,l.unit)}),field('q'+i,text,control));
      }),submit('ap.credit.count',()=>{
        const chosen=all.map(l=>[l,said[creditnote.key(l)]]).filter(([,qty])=>qty && !/^0*\.?0*$/.test(qty));
        if (!chosen.length) return say('ap.credit.nothing');
        for (const [l,qty] of chosen) {
          if (!validRequestQuantity(qty)) return say('ap.qtyRule');
          if (decimalLess(l.most,qty)===null) return say('ap.no.creditMuch');
        }
        draft.said=chosen.map(([l,qty])=>({return_line_id:l.return_line_id,original_invoice_line_id:l.original_invoice_line_id,qty}));
        draft.fewer=false;
        void work(()=>creditnote.load());
      }),button('ap.back',()=>{ draft.fewer=false; delete draft.qty; state.error=null; draw(); }));
    },
    // The day on the paper. For today it is this moment, for the server takes no time that is still to come.
    dated() {
      const today=wall(clock()).slice(0,10), day=draft.day ?? '';
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || day>today) return null;
      return once('day'+day,()=>day===today ? new Date(clock()-5000).toISOString() : dhakaInstant(day+'T12:00').toISOString());
    },
    ask(x) {
      if (!x) return wrap(el('p',{className:'ap-note',role:'note',text:t('ap.credit.gone')}),creditnote.home());
      if (draft.fewer) return creditnote.fewer(x);
      const {papers,requests,may={}}=state.book, held=new Set(requests.filter(q=>openRequest(q) && !creditnote.dead(q)).map(q=>q.request?.evidence_id));
      const fits=papers.filter(p=>p.supplier_id===x.supplier_id && p.currency===x.currency && same(p.amount,x.amount) && !p.why_not && !held.has(p.paper_id));
      const paper=fits.find(p=>p.paper_id===draft.paper), alike=paper?.similar ?? [];
      const head=[creditnote.about(x,[['ap.desk.open',money(x.open,x.currency)]]),
        el('ul',{className:'ap-rows'},x.lines.map(l=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:lotOf(l)}),el('small',{className:'ap-card-note',text:amountOf(l.qty,l.unit)})),el('strong',{text:money(l.amount,x.currency)})))),
        el('p',{className:'ap-desk-total',text:t('ap.credit.sum')+' '+money(x.amount,x.currency)}),
        el('p',{className:'ap-lead',text:t('ap.credit.compare')}),button('ap.credit.fewer',()=>{ draft.all ??= x.lines; draft.fewer=true; state.error=null; draw(); })];
      if (x.why_not) return wrap(...head,el('p',{className:'ap-note',role:'note'},t(refusalText(x.why_not,has)),' ',/^ACCOUNT_ROLE/.test(x.why_not) && deskReady(catalog,'account_roles')
        ? ctx.open({level:'o',hub:'MONEY',screen:'O23',op:'account_roles'},t('ap.read.account_roles')) : null),creditnote.home());
      const mayWrite=may.register===true && on('register_supplier_credit_paper');
      return wrap(...head,facts(creditnote.effect({...x})),
        fits.length ? field('paper',t('ap.credit.paper'),el('select',{id:'paper',onchange:e=>{ draft.paper=e.target.value; draw(); }},el('option',{value:'',text:t(mayWrite ? 'ap.desk.newPaper' : 'ap.choose'),selected:!paper}),
          fits.map(p=>el('option',{value:p.paper_id,text:[code(p.credit_number),ctx.day(dhakaDay(p.actual_at)),money(p.amount,p.currency)].join(' · '),selected:p===paper})))) : null,
        paper ? null : mayWrite ? [field('creditNo',t('ap.credit.number'),el('input',{id:'creditNo',type:'text',maxlength:160,autocomplete:'off',value:draft.number ?? '',oninput:e=>{ draft.number=e.target.value; }}),t('ap.credit.numberRule')),
          field('creditDay',t('ap.credit.date'),el('input',{id:'creditDay',type:'date',required:true,max:wall(clock()).slice(0,10),value:draft.day ?? '',oninput:e=>{ draft.day=e.target.value; }}))]
          : fits.length ? null : el('p',{className:'ap-note',text:t('ap.credit.paperWho')}),
        paper?.takes_place_of ? el('p',{className:'ap-note',role:'note',text:t('ap.creditback.inPlace')+' '+creditnote.before(paper.takes_place_of)}) : null,
        alike.length ? el('section',{className:'ap-card',role:'note'},el('strong',{text:t('ap.credit.alike')}),alike.map(p=>el('p',{text:[code(p.credit_number),ctx.day(dhakaDay(p.credited_at)),money(p.amount,p.currency)].join(' · ')})),el('p',{className:'ap-card-note',text:t('ap.credit.alikeWhy')})) : null,
        !paper && !mayWrite && !fits.length ? null : [until(),el('p',{className:'ap-note',text:t('ap.credit.askWhy')}),
          submit(alike.length ? 'ap.credit.askOther' : 'ap.desk.ask',()=>{
            const number=latinDigits(draft.number ?? '').trim(), actual_at=paper ? null : creditnote.dated();
            if (!paper && !mayWrite) return say('ap.choose');
            if (!paper && !/[A-Za-z0-9\u0980-\u09ff]/.test(number)) return say('ap.credit.numberRule');
            if (!paper && !actual_at) return say('ap.credit.dateRule');
            if (!paper && draft.day<x.bill_date) return say('ap.no.creditDate');
            if (!later('until')) return say('ap.desk.untilRule');
            void work(async()=>{
              let use=paper;
              if (!use) {
                const known={supplier_id:x.supplier_id,supplier_credit_number:number,amount:x.amount,currency:x.currency,actual_at};
                let id;
                try { id=await keepAdvice(once('paper'+JSON.stringify(known),()=>({})),known,state.scope,'open_supplier_credit_paper','register_supplier_credit_paper'); }
                catch (error) { if (error?.reply?.status===403) error.word='ap.credit.paperWho'; throw error; }
                draft.paper=id;
                await creditnote.load();
                use=state.book.papers.find(p=>p.paper_id===id);
                // The very same number was credited before: the paper is kept, and nobody is asked. A number much like another one: the person looks at both first.
                if (!use) throw {failure:{failed:200,reason:'REPORT_CHANGED'}};
                if (use.why_not) { draft.paper=''; state.error={word:refusalText(use.why_not,has)}; return; }
                if (use.similar.length) return;
              }
              const input={...x.request,supplier_credit_number:use.credit_number,actual_at:use.actual_at,evidence_id:use.paper_id,...(use.similar.length ? {other_credit_notes:use.similar.map(p=>p.supplier_credit_id)} : {})};
              const {approval_request_id:request}=await send('request_supplier_credit_approval',once(JSON.stringify([input,later('until')]),()=>({...input,valid_until:later('until')})));
              state.draft={entity:draft.entity,pair:draft.pair,said:x.request.credit_lines,request};
              state.once={};
              await creditnote.load();
            });
          })],creditnote.home());
    },
    // The server keeps beside the request what kind of credit note it is; the command takes only what was asked for.
    asked(x) {
      const dead=creditnote.dead(x), may=state.book.may?.record===true && on('recognize_supplier_credit_note'), {basis_kind,...q}=x.request, names=new Map((state.book.credit?.lines ?? []).map(l=>[creditnote.key(l),l]));
      return wrap(creditnote.about(x,[['ap.credit.number',code(x.credit_number)],['ap.credit.date',ctx.day(dhakaDay(q.actual_at))],['ap.credit.sum',money(x.amount,x.currency)],...(x.takes_place_of ? [['ap.creditback.inPlace',creditnote.before(x.takes_place_of)]] : []),...(dead ? [] : creditnote.effect(x))]),
        q.credit_lines.every(l=>names.has(creditnote.key(l))) ? el('ul',{className:'ap-rows'},q.credit_lines.map(l=>el('li',{className:'ap-report-row'},el('strong',{text:lotOf(names.get(creditnote.key(l)))}),el('strong',{text:amountOf(l.qty,names.get(creditnote.key(l)).unit)})))) : null,
        dead ? el('p',{className:'ap-note',role:'note',text:t(dead)}) : waiting(x,[x.mine ? button('ap.desk.checkApproval',()=>void work(()=>creditnote.load())) : null,
          may && (x.mine || x.can_finish) ? submit('ap.read.recognize_supplier_credit_note',()=>void work(async()=>{
            state.done=await send('recognize_supplier_credit_note',q,state.scope);
            state.draft={entity:draft.entity};
          })) : null].filter(Boolean)),
        !dead && !may ? el('p',{className:'ap-note',text:t('ap.credit.askWho')}) : null,
        dead && state.book.may?.ask===true ? button('ap.desk.askNew',()=>creditnote.leave({pair:{supplier_return_id:q.supplier_return_id,original_supplier_document_id:q.original_supplier_document_id},paper:q.evidence_id})) : null,
        creditnote.home(),el('small',{text:t('ap.desk.sameRequest')}));
    },
    view() {
      const toBills=()=>ctx.open({...r,hub:'BUYING',screen:'B21',op:undefined,record:undefined},t('ap.report.supplier_payables'));
      if (state.done) return done('ap.credit.done',state.done,toBills(),fresh('ap.read.supplier_credits'));
      if (!state.entity) return wrap(company.pick());
      const {rows,requests,credited,credit,may={}}=state.book, mayAsk=may.ask===true && on('request_supplier_credit_approval'), request=draft.request && state.request;
      if (request?.request) return creditnote.asked(request);
      if (request) return wrap(waiting(request),creditnote.home());
      if (draft.pair && mayAsk) return creditnote.ask(credit);
      // One credit note is for one return and one bill, so goods that are on two bills stand here twice.
      const pairs=rows.flatMap(x=>x.bills.map(b=>({...x,...b}))), asked=openRequests(requests,'request');
      const card=x=>el('span',{className:'ap-row-name'},...creditnote.line(x),el('small',{className:'ap-card-note',text:creditnote.goods(x.lines,'most')}),el('small',{className:'ap-card-note',text:creditnote.from(x)}));
      return wrap(company.pick(),el('p',{className:'ap-lead',text:t('ap.credit.lead')}),
        askedCards('ap.credit.asked',asked,x=>[...creditnote.line(x),el('small',{className:'ap-card-note',text:t('ap.credit.number')+' '+code(x.credit_number)})],
          x=>creditnote.leave({request:x.request_id,pair:{supplier_return_id:x.request.supplier_return_id,original_supplier_document_id:x.request.original_supplier_document_id},said:x.request.credit_lines}),creditnote.dead),
        el('h3',{className:'ap-h',text:t('ap.credit.which')}),!mayAsk ? el('p',{className:'ap-note',text:t('ap.credit.askWho')}) : null,
        pairs.length ? el('ul',{className:'ap-cards'},pairs.map(x=>el('li',{},mayAsk ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>creditnote.leave({pair:{supplier_return_id:x.supplier_return_id,original_supplier_document_id:x.bill_id}})},card(x)) : el('div',{className:'ap-row'},card(x)),
          x.why_not ? el('small',{className:'ap-card-note',text:t(refusalText(x.why_not,has))}) : null))) : el('p',{text:t('ap.credit.none')}),
        state.book.more_rows===true ? el('p',{className:'ap-note',text:t('ap.credit.oldestOnly')}) : null,
        credited.length ? [el('h3',{className:'ap-h',text:t('ap.credit.past')}),el('ul',{className:'ap-rows'},credited.map(x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),
          el('small',{className:'ap-card-note',text:[t('ap.credit.number')+' '+code(x.credit_number),ctx.day(dhakaDay(x.credited_at)),creditnote.bill(x)].join(' · ')}),el('small',{className:'ap-card-note',text:creditnote.goods(x.lines,'qty')}),
          x.taken_back ? null : el('small',{className:'ap-card-note',text:[/[1-9]/.test(x.bill_took ?? '') ? t('ap.credit.took')+' '+money(x.bill_took,x.currency) : '',/[1-9]/.test(x.still_owed ?? '') ? t('ap.credit.stillOwed')+' '+money(x.still_owed,x.currency) : ''].filter(Boolean).join(' · ')}),
          x.taken_back ? [el('span',{className:'ap-chip',text:t('ap.desk.undone')}),el('small',{className:'ap-card-note',text:[stamp(x.taken_back.at),x.taken_back.reason].filter(Boolean).join(' · ')})] : null),
          el(x.taken_back ? 's' : 'strong',{text:money(x.amount,x.currency)})))),credited.some(x=>!x.taken_back) ? creditback.link('ap.creditback.wrong') : null] : null,
        state.book.more_credited===true ? el('p',{className:'ap-note',text:t('ap.desk.newestOnly')}) : null,again());
    }};

  // ------------------------------------------------------------------ B20, B21: a supplier's credit note that was written wrong is taken back (K-223)
  // The whole note, with one reason and another person. Its goods wait for a credit note again, and the right one may carry the same number.
  const creditback={
    async load() {
      if (!await company.find()) return;
      const d=state.draft;
      state.book=lists(await ask('supplier_credits_back',{entity_id:state.entity,...(d.supplier ? {supplier_id:d.supplier} : {}),...(d.note ? {supplier_credit_note_id:d.note} : {})},state.scope),'rows','requests','taken_back');
      if (!d.supplier) state.payees=new Map(state.book.rows.map(x=>[x.supplier_id,displayName(x.supplier_label,'ap.desk.supplier')]));
      if (d.request) state.request=state.book.requests.find(x=>x.request_id===d.request) ?? {state:'CLOSED'};   // the server lists open ones only
    },
    link:word=>deskReady(catalog,'supplier_credits_back') ? ctx.open({...r,hub:'BUYING',screen:'B21',op:'supplier_credits_back',record:undefined},t(word)) : null,
    dead:x=>useless(x) ?? (x?.why_not ? refusalText(x.why_not,has) : null),
    leave(more={}) { state.draft={entity:draft.entity,supplier:draft.supplier,...more}; Object.assign(state,{request:null,error:null,once:{}}); void work(()=>creditback.load()); },
    home:()=>button('ap.back',()=>creditback.leave()),
    line:x=>[el('strong',{text:displayName(x.supplier_label,'ap.desk.supplier')}),' · ',money(x.amount,x.currency),
      el('small',{className:'ap-card-note',text:[t('ap.credit.number')+' '+code(x.credit_number),ctx.day(dhakaDay(x.credited_at)),creditnote.bill(x)].join(' · ')})],
    about:(x,more=[])=>el('section',{className:'ap-card'},facts([['ap.desk.supplier',displayName(x.supplier_label,'ap.desk.supplier')],['ap.credit.number',code(x.credit_number)],['ap.credit.date',ctx.day(dhakaDay(x.credited_at))],['ap.credit.sum',money(x.amount,x.currency)],
      ['ap.desk.bill',[code(x.bill_number),ctx.day(x.bill_date)].filter(Boolean).join(' · ')],['ap.credit.goodsBack',creditnote.from(x)],...more])),
    // What changes by it: the bill asks for more, and what the supplier owed by the note is gone.
    effect:x=>[['ap.creditback.billUp',/[1-9]/.test(x.bill_took ?? '') ? money(x.bill_took,x.currency) : ''],['ap.creditback.openAfter',x.bill_open_after ? money(x.bill_open_after,x.currency) : ''],
      ['ap.creditback.owedLess',/[1-9]/.test(x.supplier_owed ?? '') ? money(x.supplier_owed,x.currency) : '']],
    used:x=>el('p',{className:'ap-note',role:'note',text:[t(refusalText(x.why_not,has)),/[1-9]/.test(x.used ?? '') ? t('ap.creditback.used',{amount:money(x.used,x.currency)}) : ''].filter(Boolean).join(' ')}),
    goods:x=>x?.lines?.length ? el('ul',{className:'ap-rows'},x.lines.map(l=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:lotOf(l)}),el('small',{className:'ap-card-note',text:amountOf(l.qty,l.unit)})),el('strong',{text:money(l.amount,x.currency)})))) : null,
    ask(x) {
      if (x.why_not || !x.request) return wrap(creditback.about(x),creditback.goods(x),creditback.used(x),creditback.home());
      return wrap(creditback.about(x,creditback.effect(x)),creditback.goods(x),el('p',{className:'ap-lead',text:t('ap.creditback.whole')}),
        field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:200,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }}),t('ap.creditback.reasonHint')),
        until(),el('p',{className:'ap-note',text:t('ap.creditback.askWhy')}),
        submit('ap.desk.ask',()=>{
          const reason=(draft.reason ?? '').trim();
          if (!reason) return say('ap.creditback.reasonHint');
          if (!later('until')) return say('ap.desk.untilRule');
          const input={...x.request,reason}, body=once(JSON.stringify([input,later('until')]),()=>({...input,valid_until:later('until')}));
          void work(async()=>{
            const {approval_request_id:request}=await send('request_supplier_credit_back_approval',body);
            state.draft={entity:draft.entity,supplier:draft.supplier,note:x.supplier_credit_id,request};
            state.once={};
            await creditback.load();
          });
        }),creditback.home());
    },
    asked(x) {
      const dead=creditback.dead(x), may=state.book.may?.take_back===true && on('reverse_supplier_credit_note');
      return wrap(creditback.about(x,[...(dead ? [] : creditback.effect(x)),['ws.field.reason',x.reason]]),creditback.goods(state.book.credit),
        dead ? el('p',{className:'ap-note',role:'note',text:t(dead)}) : waiting(x,[x.mine ? button('ap.desk.checkApproval',()=>void work(()=>creditback.load())) : null,
          may && (x.mine || x.can_finish) ? submit('ap.read.reverse_supplier_credit_note',()=>void work(async()=>{
            state.done=await send('reverse_supplier_credit_note',x.request,state.scope);
            state.draft={entity:draft.entity};
          })) : null].filter(Boolean)),
        !dead && !may ? el('p',{className:'ap-note',text:t('ap.off.who')}) : null,
        dead && state.book.may?.ask===true ? button('ap.desk.askNew',()=>creditback.leave({note:x.supplier_credit_id,reason:x.reason})) : null,
        creditback.home(),el('small',{text:t('ap.desk.sameRequest')}));
    },
    view() {
      const toCredit=()=>deskReady(catalog,'supplier_credits') ? ctx.open({...r,hub:'BUYING',screen:'B21',op:'supplier_credits',record:undefined},t('ap.creditback.writeRight')) : null;
      if (state.done) return done('ap.creditback.done',state.done,toCredit(),fresh('ap.read.supplier_credits_back'));
      if (!state.entity) return wrap(company.pick());
      const {rows,requests,taken_back:past,credit,may={}}=state.book, mayAsk=may.ask===true && on('request_supplier_credit_back_approval'), request=draft.request && state.request;
      if (request?.request) return creditback.asked(request);
      if (request) return wrap(waiting(request),creditback.home());
      if (draft.note && mayAsk) return credit ? creditback.ask(credit) : wrap(el('p',{className:'ap-note',role:'note',text:t('ap.creditback.gone')}),toCredit(),creditback.home());
      const asked=openRequests(requests,'request'), busy=new Set(asked.filter(x=>!creditback.dead(x)).map(x=>x.supplier_credit_id));
      const cards=asked.filter(x=>!creditback.dead(x) || !busy.has(x.supplier_credit_id)), stand=rows.filter(x=>!busy.has(x.supplier_credit_id));
      return wrap(company.pick(),el('p',{className:'ap-lead',text:t('ap.creditback.lead')}),
        state.payees?.size>1 ? field('supplier',t('ap.desk.supplier'),el('select',{id:'supplier',onchange:e=>creditback.leave({supplier:e.target.value || undefined})},el('option',{value:'',text:t('ap.off.all'),selected:!draft.supplier}),
          [...state.payees].map(([id,name])=>el('option',{value:id,text:name,selected:id===draft.supplier})))) : null,
        askedCards('ap.creditback.asked',cards,creditback.line,x=>creditback.leave({request:x.request_id,note:x.supplier_credit_id}),creditback.dead),
        el('h3',{className:'ap-h',text:t('ap.creditback.which')}),!mayAsk ? el('p',{className:'ap-note',text:t('ap.off.who')}) : null,
        stand.length ? el('ul',{className:'ap-cards'},stand.map(x=>el('li',{},mayAsk && !x.why_not
          ? el('button',{type:'button',className:'ap-row ap-order',onclick:()=>creditback.leave({note:x.supplier_credit_id})},el('span',{className:'ap-row-name'},creditback.line(x)))
          : el('div',{className:'ap-row'},el('span',{className:'ap-row-name'},creditback.line(x))),
          x.why_not ? creditback.used(x) : null))) : el('p',{text:t('ap.creditback.none')}),
        state.book.more_rows===true ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,
        past.length ? [el('h3',{className:'ap-h',text:t('ap.creditback.past')}),el('ul',{className:'ap-rows'},past.map(x=>el('li',{className:'ap-report-row'},el('div',{},creditback.line(x).slice(0,1),creditback.line(x)[3],
          el('small',{className:'ap-card-note',text:[stamp(x.taken_back_at),x.reason].filter(Boolean).join(' · ')}),
          x.replaced_by ? el('small',{className:'ap-card-note',text:t('ap.creditback.replaced')+' '+[code(x.replaced_by.credit_number),money(x.replaced_by.amount,x.currency)].join(' · ')}) : null),el('s',{text:money(x.amount,x.currency)}))))] : null,
        state.book.more_taken_back===true ? el('p',{className:'ap-note',text:t('ap.list.bound')}) : null,again());
    }};

  // ------------------------------------------------------------------ B23, S08, S07: goods from one place of the business to another (W-03)
  // Sent, on the way, arrived. What did not arrive stays on the way until a second person agrees what became of it.
  const transfer={
    async load() {
      const d=state.draft;
      await companyOrSite('stock_transfers');
      state.shelf=null;
      if (!state.book) return;
      lists(state.book,'transfers','places','targets','sheets',...(state.wide ? ['requests'] : []));
      if (!d.mode && r.op==='b04_dispatch_stock') d.mode='send';
      if (d.mode!=='send') return;
      const from=transfer.from();
      if (from.length===1) d.place=from[0].location_id;
      if (!from.some(x=>x.location_id===d.place)) delete d.place;
      if (!d.place) return;
      // At the company the goods come with what the books hold. Who sends at one site only is told which goods there are.
      if (state.wide) {
        try { state.shelf=await readShelf(ws.scope_id); return; }
        catch (error) { if (error?.failure?.failed!==403) throw error; }
      }
      state.shelf=await readShelf(await transfer.scope(from.find(x=>x.location_id===d.place)));
    },
    async more() {
      const body=lists(await ask('stock_transfers',{after_transfer_id:state.book.next_after},state.scope),'transfers');
      state.book={...state.book,transfers:[...state.book.transfers,...body.transfers],next_after:body.next_after};
    },
    // A safe holds money, never goods.
    from:()=>state.book.places.filter(x=>x.can_send===true && x.location_kind!=='SAFE' && ofHere(x)),
    // A use without an account stops the act, not the page.
    lacks:role=>(state.book.missing_roles ?? []).some(x=>x.role_key===role && (!r.business || x.business_id===r.business)),
    // What was asked comes back with names for the reader. The same thing goes out again without them.
    said:({lines,...x})=>({...x,lines:lines.map(({source_line_id,item_id,uom_id,qty})=>({source_line_id,item_id,uom_id,qty}))}),
    async scope(x) {
      const id=x.scope_id ?? await scopeOf('SITE',x.site_id);
      if (!id) throw {sent:true,word:'ap.desk.noPlace'};
      return id;
    },
    spot:x=>[publicName(x.site_label),publicName(x.location_code)].filter(Boolean).join(' · '),
    way:x=>transfer.spot(x.from)+' → '+transfer.spot(x.to),
    left:x=>x.lines.filter(l=>/[1-9]/.test(l.on_the_way)),
    name:l=>[displayName(l.item_label),l.lot_code ? t('ap.move.lot')+' '+code(l.lot_code) : ''].filter(Boolean).join(' · '),
    reset(more={}) { state.draft={site:draft.site,...more}; Object.assign(state,{review:null,request:null,error:null}); },
    leave(more) { transfer.reset(more); void work(transfer.load); },
    // What was sent, and what became of each part. Zero is not said.
    row(l) {
      const part=(word,qty)=>/[1-9]/.test(qty ?? '') ? t(word)+' '+amountOf(qty,l.base_unit) : '';
      return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:transfer.name(l)}),
        el('small',{className:'ap-card-note',text:[part('ap.move.sent',l.sent),part('ap.move.got',l.received),part('ap.move.back',l.returned),part('ap.move.lost',l.lost)].filter(Boolean).join(' · ')})),
        /[1-9]/.test(l.on_the_way) ? el('span',{className:'ap-chip',text:part('ap.move.onWay',l.on_the_way)}) : null);
    },
    // The paper, the time and what the page asks about each line, for goods that arrive and for goods that are settled.
    parts(x,rows,label) {
      return rows.map((l,i)=>{
        const id='part-'+i+'-', got=draft.qty ??= {};
        return el('fieldset',{className:'ap-buy-line'},el('legend',{text:transfer.name(l)}),
          el('small',{className:'ap-card-note',text:t('ap.move.onWay')+' '+amountOf(l.on_the_way,l.base_unit)}),
          field(id+'qty',t(label)+' · '+unitName(l.base_unit),numeric(id+'qty',got[l.source_line_id],value=>{ got[l.source_line_id]=value; })));
      });
    },
    all:(rows)=>button('ap.move.all',()=>{ draft.qty=Object.fromEntries(rows.map(l=>[l.source_line_id,l.on_the_way])); draw(); }),
    // Every line gets an answer: a line left empty would say nothing about goods that are still somewhere. Nothing is written as 0.
    read(rows) {
      const said=l=>draft.qty?.[l.source_line_id];
      if (!rows.every(l=>said(l)==='0' || validRequestQuantity(said(l)))) return say('ap.move.everyLine');
      const over=rows.find(l=>decimalLess(l.on_the_way,said(l))===null);
      if (over) return say('ap.move.tooMany',{item:transfer.name(over),n:amountOf(over.on_the_way,over.base_unit)});
      const used=rows.filter(l=>said(l)!=='0');
      return used.length ? used.map(l=>({source_line_id:l.source_line_id,item_id:l.item_id,uom_id:l.base_uom_id,qty:said(l)})) : say('ap.move.nothing');
    },
    lines:(rows,all)=>rows.map(z=>{ const l=all.find(x=>x.source_line_id===z.source_line_id); return el('div',{className:'ap-buy-summary'},el('strong',{text:l ? transfer.name(l) : t('ws.field.item_id')}),el('span',{text:amountOf(z.qty,l?.base_unit)})); }),
    change:()=>button('ap.buy.change',()=>{ state.review=null; state.error=null; draw(); }),

    send() {
      const from=transfer.from(), place=from.find(x=>x.location_id===draft.place), back=button('ap.back',()=>transfer.leave({mode:'list'}));
      const lines=draft.lines ??= [{}], goods=id=>state.shelf?.find(x=>x.item_id===id), to=()=>state.book.targets.find(x=>x.location_id===draft.to);
      if (transfer.lacks('GOODS_IN_TRANSIT')) return wrap(el('p',{className:'ap-note',text:t('ap.move.noAccount')}),back);
      if (!from.length) return wrap(state.wide ? null : siteChoice(),el('p',{className:'ap-note',text:t('ap.move.noFrom')}),back);
      if (state.review) return wrap(el('section',{className:'ap-card'},facts([['ap.move.from',transfer.spot(place)],['ap.move.to',transfer.spot(to())],['ap.desk.sheetNo',code(paper.number('TRANSFER_OUT',place.site_id))],
          ['ap.move.sentAt',stamp(state.review.dispatched_at)+' · '+t('ap.dhaka')]]),
          state.review.lines.map(x=>el('div',{className:'ap-buy-summary'},el('strong',{text:displayName(goods(x.item_id)?.item_label)}),el('span',{text:amountOf(x.qty,goods(x.item_id)?.units.find(u=>u.uom_id===x.uom_id)?.unit)})))),
        el('p',{className:'ap-note',text:t('ap.move.staysOnWay')}),
        submit('ap.move.saveSend',()=>void work(async()=>{
          const scope=await transfer.scope(place), sheet_id=await paper.keep('TRANSFER_OUT',place.site_id,scope);
          // A paper used before means goods that left before. To be told to take another paper here would send them twice.
          try { state.done=await send('b04_dispatch_stock',{...state.review,sheet_id},scope); }
          catch (error) { if (/^stock_sheet_(already_used|no_already_recorded)$/.test(error?.reply?.body?.reason)) error.word='ap.move.sentAlready'; throw error; }
          state.doneWord='ap.move.sendSaved';
          transfer.reset({mode:'list'});
        })),transfer.change());
      const targets=state.book.targets.filter(x=>x.location_id!==draft.place && x.location_kind!=='SAFE');
      return wrap(el('p',{className:'ap-lead',text:t('ap.move.sendLead')}),
        from.length>1 ? field('place',t('ap.move.from'),select('place',from.map(x=>[x.location_id,transfer.spot(x)]),draft.place,id=>{ draft.place=id; for (const x of ['lines','sheet']) delete draft[x]; void work(transfer.load); }))
          : facts([['ap.move.from',transfer.spot(from[0])]]),
        !targets.length ? el('p',{className:'ap-note',text:t('ap.move.noTo')}) : field('to',t('ap.move.to'),select('to',targets.map(x=>[x.location_id,transfer.spot(x)]),draft.to,id=>{ draft.to=id; })),
        !place ? null : !state.shelf?.length ? el('p',{className:'ap-note',text:t('ap.desk.shelfEmpty')}) : [paper.fields('TRANSFER_OUT',place.site_id),
          field('left',t('ap.move.sentAt')+' · '+t('ap.dhaka'),moment('left',0)),
          lines.map((x,i)=>{
            const id='send-'+i+'-', g=goods(x.item);
            return el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ws.field.item_id')+' '+num(i+1)}),
              field(id+'item',t('ws.field.item_id'),select(id+'item',kinds(state.shelf).map(g=>[g.item_id,displayName(g.item_label)]),x.item,value=>{ x.item=value; x.unit=goods(value)?.base_uom_id; draw(); })),
              g && g.units.length>1 ? field(id+'unit',t('ap.desk.unit'),select(id+'unit',shelfUnits(g),x.unit,value=>{ x.unit=value; })) : null,
              field(id+'qty',t('ws.field.qty')+(g?.units.length===1 ? ' · '+unitName(g.base_unit) : ''),numeric(id+'qty',x.qty,value=>{ x.qty=value; }),
                g?.quantity===undefined ? null : t('ap.move.here',{n:amountOf(g.quantity,g.base_unit)})),
              lines.length>1 ? button('ap.removeItem',()=>{ lines.splice(i,1); draw(); }) : null);
          }),lines.length<1000 ? button('ap.addItem',()=>{ lines.push({}); draw(); }) : null,
          submit('ap.desk.reviewReceipt',()=>{
            if (!to() || draft.to===draft.place) return say('ap.move.chooseTo');
            if (!paper.ready('TRANSFER_OUT',place.site_id)) return;
            if (lines.some(x=>!goods(x.item)?.units.some(u=>u.uom_id===x.unit))) return say('ap.choose');
            if (!lines.every(x=>validRequestQuantity(x.qty))) return say('ap.qtyRule');
            const dispatched_at=momentOf('left');
            if (!dispatched_at) return say('ap.no.future');
            // Its paper is what keeps it from leaving twice: the server takes one shipment for one paper, also when an answer was lost and something was changed.
            Object.assign(state,{error:null,review:{from_location_id:draft.place,to_location_id:draft.to,dispatched_at,
              lines:lines.map(x=>({item_id:x.item,uom_id:x.unit,qty:x.qty}))}});
            draw();
          })].flat(),back,again());
    },

    take(x) {
      const rows=transfer.left(x), site=x.to.site_id, back=button('ap.back',()=>{ transfer.reset({mode:'list',open:x.transfer_id}); draw(); });
      const about=el('strong',{text:transfer.way(x)});
      if (state.review) {
        const short=rows.map(l=>[l,decimalLess(l.on_the_way,state.review.lines.find(z=>z.source_line_id===l.source_line_id)?.qty ?? '0')]).filter(([,n])=>/[1-9]/.test(n));
        return wrap(el('section',{className:'ap-card'},about,facts([['ap.desk.sheetNo',code(paper.number('TRANSFER_IN',site))],['ap.desk.arrived',stamp(state.review.received_at)+' · '+t('ap.dhaka')]]),transfer.lines(state.review.lines,rows)),
          short.length ? el('section',{className:'ap-card'},el('strong',{text:t('ap.move.shortTitle')}),short.map(([l,n])=>el('div',{className:'ap-buy-summary'},el('span',{text:transfer.name(l)}),el('strong',{text:amountOf(n,l.base_unit)}))),
            el('p',{className:'ap-note',text:t('ap.move.shortWhy')})) : null,
          submit('ap.move.saveTake',()=>void work(async()=>{
            const scope=await transfer.scope(x.to), sheet_id=await paper.keep('TRANSFER_IN',site,scope);
            state.done=await send('b04_confirm_receipt',{...state.review,sheet_id},scope);
            state.doneWord=short.length ? 'ap.move.takePart' : 'ap.move.takeSaved';
            transfer.reset({mode:'list',open:short.length ? x.transfer_id : undefined});
          })),transfer.change());
      }
      return wrap(about,el('p',{className:'ap-lead',text:t('ap.move.takeLead')}),paper.fields('TRANSFER_IN',site),field('came',t('ap.desk.arrived')+' · '+t('ap.dhaka'),moment('came',0)),
        transfer.all(rows),transfer.parts(x,rows,'ap.desk.gotNow'),
        submit('ap.desk.reviewReceipt',()=>{
          if (!paper.ready('TRANSFER_IN',site)) return;
          const got=transfer.read(rows), received_at=got && momentOf('came');
          if (!got) return;
          if (!received_at) return say('ap.no.future');
          if (Date.parse(received_at)<Date.parse(x.dispatched_at)) return say('ap.no.beforeSent');
          Object.assign(state,{error:null,review:{transfer_id:x.transfer_id,lines:got,received_at}});
          draw();
        }),back);
    },

    summary(asked,x) {
      return el('section',{className:'ap-card'},el('strong',{text:x ? transfer.way(x) : t('ap.read.stock_transfers')}),
        facts([['ap.move.became',t('ap.move.kind.'+asked.settlement_kind)],['ws.field.reason',asked.reason],['ap.move.when',stamp(asked.actual_at)+' · '+t('ap.dhaka')]]),transfer.lines(asked.lines,x?.lines ?? []));
    },
    // What did not arrive: it came later, it came back, or it is lost. The page asks for no amount: the server works out the worth and shows it to whoever decides.
    settle(x) {
      const rows=transfer.left(x), kinds=['RECEIVED_LATER','RETURNED','LOST'].filter(k=>x.can_settle.includes(k)), at=draft.kind==='RECEIVED_LATER' ? x.to : x.from;
      return wrap(el('strong',{text:transfer.way(x)}),el('p',{className:'ap-lead',text:t('ap.move.settleLead')}),
        field('kind',t('ap.move.became'),select('kind',kinds.map(k=>[k,t('ap.move.kind.'+k)]),draft.kind,k=>{ draft.kind=k; delete draft.sheet; draw(); })),
        !kinds.includes(draft.kind) ? null : [el('p',{className:'ap-note',text:t('ap.move.kindWhy.'+draft.kind)}),draft.kind==='LOST' && transfer.lacks('STOCK_WASTE') ? el('p',{className:'ap-note',text:t('ap.move.noWaste')}) : [transfer.all(rows),transfer.parts(x,rows,'ws.field.qty'),reasonField(),paper.fields('TRANSFER_SETTLE',at.site_id),
          field('when',t('ap.move.when')+' · '+t('ap.dhaka'),moment('when',0)),until(),
          submit('ap.desk.ask',()=>{
            const lines=transfer.read(rows), reason=draft.reason?.trim();
            if (!lines) return;
            if (!reason) return say('ap.desk.wasteReason');
            if (!paper.ready('TRANSFER_SETTLE',at.site_id)) return;
            if (!momentOf('when')) return say('ap.no.future');
            if (draft.whenSet && Date.parse(momentOf('when'))<Date.parse(x.dispatched_at)) return say('ap.no.beforeSent');
            if (!later('until')) return say('ap.desk.untilRule');
            void work(async()=>{
              const sheet_id=await paper.keep('TRANSFER_SETTLE',at.site_id,await transfer.scope(at));
              const said={transfer_id:x.transfer_id,settlement_kind:draft.kind,lines,reason,sheet_id};
              const body=once(JSON.stringify([said,draft.whenSet && draft.when,later('until')]),()=>({...said,actual_at:momentOf('when'),valid_until:later('until')}));
              const receipt=await send('request_transfer_settlement_approval',body), {valid_until,...asked}=body;
              state.draft={site:draft.site,mode:'asked',open:x.transfer_id,asked,request:receipt.approval_request_id};
              Object.assign(state,{once:{},request:null});
            });
          })]].flat(2),button('ap.back',()=>{ transfer.reset({mode:'list',open:x.transfer_id}); draw(); }));
    },

    // One shipment: what is known of it, and the one thing this person can do now. Whose turn it is otherwise is said in words.
    one(x) {
      const to=(mode,word)=>submit(word,()=>{ transfer.reset({mode,open:x.transfer_id}); draw(); });
      const take=x.can_receive===true && on('b04_confirm_receipt'), kinds=state.wide && on('request_transfer_settlement_approval') && transfer.left(x).length ? x.can_settle ?? [] : [];
      const asked=openRequests(state.book.requests,'settlement').some(q=>!lapsed(q) && q.settlement.transfer_id===x.transfer_id);
      const settle=kinds.length && !asked ? to('settle','ap.move.settle') : null;
      if (take && settle) settle.classList.remove('ap-buy-send');
      return wrap(el('section',{className:'ap-card'},el('strong',{text:transfer.way(x)}),el('span',{className:'ap-chip',text:t('ap.move.state.'+x.state)}),
          facts([['ap.desk.sheetNo',code(x.sheet_no)],['ap.move.sentAt',stamp(x.dispatched_at)+' · '+t('ap.dhaka')]]),el('ul',{className:'ap-rows'},x.lines.map(transfer.row))),
        x.events.length ? [el('h3',{className:'ap-h',text:t('ap.move.after')}),el('ul',{className:'ap-rows'},x.events.map(e=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:t('ap.move.kind.'+e.kind)}),
          el('small',{className:'ap-card-note',text:[stamp(e.actual_at),code(e.sheet_no),e.reason].filter(Boolean).join(' · ')})),
          el('span',{text:e.lines.map(z=>{ const l=x.lines.find(l=>l.source_line_id===z.source_line_id); return (x.lines.length>1 ? displayName(l?.item_label)+' ' : '')+amountOf(z.qty,l?.base_unit); }).join(', ')}))))] : null,
        asked ? el('p',{className:'ap-note',text:t('ap.move.askedHere')}) : null,
        take ? to('take','ap.move.take') : null,settle,
        !take && !settle && !asked && transfer.left(x).length ? el('p',{className:'ap-note',text:t(x.why_not ? refusalText(x.why_not,has) : x.state==='DISPATCHED' ? 'ap.move.waitsTake' : 'ap.move.waitsSettle')}) : null,
        button('ap.back',()=>transfer.leave({mode:'list'})));
    },

    view() {
      if (state.done) return done(state.doneWord,state.done,button('ap.move.list',()=>{ delete state.done; transfer.leave({mode:'list',open:draft.open}); }));
      if (!state.book) return nowhere();
      const open=state.book.transfers.find(x=>x.transfer_id===draft.open);
      if (draft.mode==='asked') return settle(transfer.summary(draft.asked,open),'ap.move.saveSettle','b04_settle_transfer','ap.move.settleSaved',({site,asked:x})=>({site,mode:'settle',open:x.transfer_id,kind:x.settlement_kind,
        reason:x.reason,sheet:x.sheet_id,qty:Object.fromEntries(x.lines.map(l=>[l.source_line_id,l.qty]))}));
      if (draft.mode==='send') return on('b04_dispatch_stock') ? transfer.send() : wrap(t('ap.denied'));
      // Something happened since: the page shows the shipment as it is now, never a form for goods that are no longer on the way.
      if (open && draft.mode==='take' && open.can_receive===true) return transfer.take(open);
      if (open && draft.mode==='settle' && open.can_settle?.length && transfer.left(open).length) return transfer.settle(open);
      if (open) return transfer.one(open);
      const mine=state.book.transfers.filter(x=>ofHere(x.from) || ofHere(x.to));
      const groups=[['ap.move.toYou',mine.filter(x=>x.can_receive===true)],['ap.move.open',mine.filter(x=>x.can_receive!==true && transfer.left(x).length)],['ap.move.finished',mine.filter(x=>x.can_receive!==true && !transfer.left(x).length)]];
      const card=x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ transfer.reset({mode:'list',open:x.transfer_id}); draw(); }},
        el('span',{className:'ap-row-name'},el('strong',{text:transfer.way(x)}),el('small',{className:'ap-card-note',text:[code(x.sheet_no),stamp(x.dispatched_at),
          x.lines.slice(0,2).map(l=>displayName(l.item_label)+' '+amountOf(l.sent,l.base_unit)).join(', ')+(x.lines.length>2 ? ' …' : '')].filter(Boolean).join(' · ')})),el('span',{className:'ap-chip',text:t('ap.move.state.'+x.state)})));
      return wrap(state.wide ? null : siteChoice(),el('p',{className:'ap-lead',text:t('ap.move.lead')}),
        askedCards('ap.move.asked',openRequests(state.book.requests,'settlement'),x=>{
          const about=state.book.transfers.find(z=>z.transfer_id===x.settlement.transfer_id);
          return [el('strong',{text:t('ap.move.kind.'+x.settlement.settlement_kind)}),el('small',{className:'ap-card-note',text:[about && transfer.way(about),stamp(x.asked_at)].filter(Boolean).join(' · ')})];
        },x=>{ state.draft={site:draft.site,mode:'asked',open:x.settlement.transfer_id,asked:transfer.said(x.settlement),request:x.request_id}; Object.assign(state,{request:x,error:null}); draw(); }),
        groups.flatMap(([word,rows])=>rows.length ? [el('h3',{className:'ap-h',text:t(word)}),el('ul',{className:'ap-cards'},rows.map(card))] : null),
        mine.length ? null : el('p',{text:t('ap.move.none')}),state.book.next_after ? button('ap.desk.more',()=>void work(transfer.more)) : null,
        on('b04_dispatch_stock') && transfer.from().length ? submit('ap.move.send',()=>transfer.leave({mode:'send'})) : null,again());
    }};

  // ------------------------------------------------------------------ PB2: goods made from a recipe (C-035, C-036, C-037; undone by C-322 and C-323)
  // An order, the materials that go into it, what comes back, and what came out. One order is finished once. All of it happens at one site.
  const making={
    async load() {
      const site=r.site ?? state.draft.site ?? (ctx.sites.length===1 ? ctx.sites[0].id : null);
      Object.assign(state,{ready:true,site,book:null,scope:site && await scopeOf('SITE',site)});
      if (!state.scope) return;
      const book=lists(await ask('work_orders',{},state.scope),'recipes','places','orders','sheets','requests');
      if (!book.may) throw Error();
      state.book=book;
      if (!state.draft.mode && r.op==='release_work_order') state.draft.mode='start';
    },
    async more() {
      const body=lists(await ask('work_orders',{after_work_order_id:state.book.next_after},state.scope),'orders');
      state.book={...state.book,orders:[...state.book.orders,...body.orders],next_after:body.next_after};
    },
    can:(act,op)=>state.book.may[act]===true && on(op),
    lacks:role=>(state.book.missing_roles ?? []).some(x=>x.role_key===role),
    reset(more={}) { state.draft={site:draft.site,...more}; Object.assign(state,{review:null,needs:false,once:{},error:null}); },
    leave(more) { making.reset(more); void work(making.load); },
    go:(mode,word,x)=>button(word,()=>{ making.reset({mode,open:x?.work_order_id}); draw(); }),
    main:(mode,word,x)=>submit(word,()=>{ making.reset({mode,open:x?.work_order_id}); draw(); }),
    title:x=>[t('ap.make.no',{n:num(x.work_order_no)}),displayName(x.item_label)].join(' · '),
    some:qty=>/[1-9]/.test(qty ?? ''),
    inPot:x=>x.materials.some(m=>making.some(m.used_qty)),
    unitOf:(x,id)=>x.units.find(u=>u.uom_id===id)?.unit ?? x.unit,
    change:()=>button('ap.buy.change',()=>{ Object.assign(state,{review:null,needs:false,error:null}); draw(); }),
    back:x=>button('ap.back',()=>{ making.reset({mode:'list',open:x?.work_order_id}); draw(); }),
    placeName:id=>publicName(state.book.places.find(p=>p.location_id===id)?.location_code) || t('ap.desk.store'),
    placeField(word) {
      const places=state.book.places;
      if (places.length===1) draft.place=places[0].location_id;
      return places.length===1 ? facts([[word,making.placeName(draft.place)]]) : field('place',t(word),select('place',places.map(p=>[p.location_id,making.placeName(p.location_id)]),draft.place,id=>{ draft.place=id; }));
    },
    placed:()=>state.book.places.some(p=>p.location_id===draft.place) || !!say('ap.make.choosePlace'),
    // Untouched, the time is now, and never before the order can take an entry, nor before the materials it follows: right after those the two are the same second. The server's time is finer
    // than this one, which cuts it off, and this clock may be a second behind it: one step after the moment the server named is neither too early nor to come.
    when(id,x,follows=[],word='ap.no.beforeOrder') {
      const from=Math.max(...[x.open_from,...follows.map(l=>l.actual_at)].map(at=>Date.parse(at ?? '') || 0));
      if (!draft[id+'Set']) return new Date(Math.max(from+1,clock()-2000)).toISOString();
      const at=momentOf(id);
      return !at ? say('ap.no.future') : Date.parse(at)<from ? say(word) : at;
    },
    row:(name,qty)=>el('div',{className:'ap-buy-summary'},el('strong',{text:name}),el('span',{text:qty})),
    // One thing is sent for one paper. When an answer was lost and something was changed, the paper is what says that it was written already.
    async sendPaper(op,input) {
      try { return await send(op,input,state.scope); }
      catch (error) { if (/^stock_sheet_(already_used|no_already_recorded)$/.test(error?.reply?.body?.reason)) error.word='ap.make.already'; throw error; }
    },

    start() {
      const back=making.back(), book=state.book, recipe=()=>book.recipes.find(x=>x.bom_version_id===draft.recipe && x.can_make===true);
      if (book.switch_on===false) return wrap(el('p',{className:'ap-note',text:t('ap.make.off')}),back);
      if (making.lacks('WORK_IN_PROGRESS')) return wrap(el('p',{className:'ap-note',text:t('ap.make.noAccount')}),back);
      // A good this business may not make now keeps its recipe, and is not offered.
      const able=book.recipes.filter(x=>x.can_make===true);
      if (!able.length) return wrap(el('p',{className:'ap-note',text:t(book.recipes.length ? 'ap.make.notHere' : 'ap.make.noRecipe')}),back);
      const x=recipe();
      return wrap(el('p',{className:'ap-lead',text:t('ap.make.startLead')}),
        field('recipe',t('ap.make.good'),select('recipe',able.map(x=>[x.bom_version_id,displayName(x.item_label)]),draft.recipe,id=>{ draft.recipe=id; draw(); })),
        !x ? null : el('section',{className:'ap-card'},el('strong',{text:t('ap.make.recipeFor',{n:amountOf(x.base_output_qty,x.unit)})}),x.lines.map(l=>making.row(displayName(l.item_label),amountOf(l.base_qty,l.unit)))),
        !x ? null : field('plan',t('ap.make.plan')+' · '+unitName(x.unit),numeric('plan',draft.plan,value=>{ draft.plan=value; })),
        !x ? null : field('begin',t('ap.make.begin')+' · '+t('ap.dhaka'),moment('begin',0)),
        submit('ap.make.open',()=>{
          const x=recipe();
          if (!x) return say('ap.choose');
          if (!validRequestQuantity(draft.plan)) return say('ap.qtyRule');
          if (draft.beginSet && !instantOf('begin')) return say('ap.desk.fromRule');
          const body=once(JSON.stringify([draft.recipe,draft.plan,draft.beginSet && draft.begin]),()=>({site_id:book.site_id,bom_version_id:x.bom_version_id,output_item_id:x.output_item_id,planned_qty:draft.plan,
            planned_start:draft.beginSet ? instantOf('begin') : new Date(clock()-2000).toISOString()}));
          void work(async()=>{
            state.done=await send('release_work_order',body,state.scope);
            state.doneWord='ap.make.opened';
            making.reset({mode:'list',open:state.done.result_id});
          });
        }),back);
    },

    // What is still missing by the recipe is offered, never taken by itself: what really went in is what the books need.
    take(x) {
      const rest=m=>m.planned_qty && decimalLess(m.planned_qty,m.used_qty), back=making.back(x);
      if (state.review) return wrap(el('section',{className:'ap-card'},el('strong',{text:making.title(x)}),facts([['ap.make.fromPlace',making.placeName(draft.place)],['ap.desk.sheetNo',code(paper.number('INPUT_USE',state.site))],
          ['ap.make.tookAt',stamp(state.review.actual_at)+' · '+t('ap.dhaka')]]),
          state.review.lines.map(l=>{ const m=x.materials.find(m=>m.item_id===l.item_id); return making.row(displayName(m?.item_label),amountOf(l.qty,m && making.unitOf(m,l.uom_id))); })),
        submit('ap.make.saveTake',()=>void work(async()=>{
          const sheet_id=await paper.keep('INPUT_USE',state.site,state.scope);
          state.done=await making.sendPaper('consume_inputs',{...state.review,sheet_id});
          state.doneWord='ap.make.takeSaved';
          making.reset({mode:'list',open:x.work_order_id});
        })),making.change());
      const got=draft.qty ??= {}, unit=draft.unit ??= {};
      return wrap(el('strong',{text:making.title(x)}),el('p',{className:'ap-lead',text:t('ap.make.takeLead')}),making.placeField('ap.make.fromPlace'),paper.fields('INPUT_USE',state.site),
        field('took',t('ap.make.tookAt')+' · '+t('ap.dhaka'),moment('took',0)),
        x.materials.some(m=>making.some(rest(m))) ? button('ap.make.fill',()=>{ draft.unit={}; draft.qty=Object.fromEntries(x.materials.filter(m=>making.some(rest(m))).map(m=>[m.item_id,rest(m)])); draw(); }) : null,
        x.materials.map((m,i)=>{
          const id='take-'+i+'-', chosen=unit[m.item_id] ?? m.base_uom_id;
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:displayName(m.item_label)}),el('small',{className:'ap-card-note',text:making.need(m)}),
            m.units.length>1 ? field(id+'unit',t('ap.desk.unit'),select(id+'unit',shelfUnits(m),chosen,value=>{ unit[m.item_id]=value; })) : null,
            field(id+'qty',t('ap.make.takeNow')+(m.units.length>1 ? '' : ' · '+unitName(m.unit)),numeric(id+'qty',got[m.item_id],value=>{ got[m.item_id]=value; })));
        }),
        submit('ap.desk.reviewReceipt',()=>{
          if (!making.placed() || !paper.ready('INPUT_USE',state.site)) return;
          const rows=x.materials.filter(m=>![undefined,'','0'].includes(got[m.item_id]));
          if (!rows.length) return say('ap.make.nothing');
          if (rows.some(m=>!m.units.some(u=>u.uom_id===(unit[m.item_id] ?? m.base_uom_id)))) return say('ap.choose');
          if (!rows.every(m=>validRequestQuantity(got[m.item_id]))) return say('ap.qtyRule');
          const actual_at=making.when('took',x);
          if (!actual_at) return;
          Object.assign(state,{error:null,review:{work_order_id:x.work_order_id,actual_at,lines:rows.map(m=>({item_id:m.item_id,uom_id:unit[m.item_id] ?? m.base_uom_id,qty:got[m.item_id],location_id:draft.place}))}});
          draw();
        }),back);
    },
    need:m=>[m.planned_qty ? t('ap.make.need')+' '+amountOf(m.planned_qty,m.unit) : '',making.some(m.used_qty) ? t('ap.make.in')+' '+amountOf(m.used_qty,m.unit) : ''].filter(Boolean).join(' · '),

    // Materials go back to the place and the lot they came from, against the entry they were taken with.
    left:x=>x.taken.map(l=>({...l,left:decimalLess(l.base_qty,l.returned_qty)})).filter(l=>making.some(l.left)),
    giveBack(x) {
      const all=making.left(x), issues=[...new Map(all.map(l=>[l.issue_ref,l])).values()], back=making.back(x);
      if (issues.length===1) draft.issue=issues[0].issue_ref;
      const rows=all.filter(l=>l.issue_ref===draft.issue), good=l=>x.materials.find(m=>m.item_id===l.item_id), got=draft.qty ??= {};
      const name=l=>[displayName(good(l)?.item_label),l.lot_code ? t('ap.move.lot')+' '+code(l.lot_code) : ''].filter(Boolean).join(' · ');
      if (state.review) return wrap(el('section',{className:'ap-card'},el('strong',{text:making.title(x)}),facts([['ap.desk.sheetNo',code(paper.number('INPUT_RETURN',state.site))],['ap.make.backAt',stamp(state.review.actual_at)+' · '+t('ap.dhaka')]]),
          state.review.lines.map(z=>{ const l=rows.find(l=>l.source_line_id===z.source_line_id); return making.row(l ? name(l) : t('ws.field.item_id'),amountOf(z.qty,l && good(l)?.unit)); })),
        submit('ap.make.saveBack',()=>void work(async()=>{
          const sheet_id=await paper.keep('INPUT_RETURN',state.site,state.scope);
          state.done=await making.sendPaper('return_inputs',{...state.review,sheet_id});
          state.doneWord='ap.make.backSaved';
          making.reset({mode:'list',open:x.work_order_id});
        })),making.change());
      return wrap(el('strong',{text:making.title(x)}),el('p',{className:'ap-lead',text:t('ap.make.backLead')}),
        issues.length>1 ? field('issue',t('ap.make.which'),select('issue',issues.map(l=>[l.issue_ref,code(l.sheet_no)+' · '+stamp(l.actual_at)]),draft.issue,id=>{ draft.issue=id; draft.qty={}; draw(); })) : null,
        !rows.length ? null : [paper.fields('INPUT_RETURN',state.site),field('gave',t('ap.make.backAt')+' · '+t('ap.dhaka'),moment('gave',0)),
          rows.map((l,i)=>el('fieldset',{className:'ap-buy-line'},el('legend',{text:name(l)}),el('small',{className:'ap-card-note',text:t('ap.make.in')+' '+amountOf(l.left,good(l)?.unit)}),
            field('back-'+i+'-qty',t('ap.make.backNow')+' · '+unitName(good(l)?.unit),numeric('back-'+i+'-qty',got[l.source_line_id],value=>{ got[l.source_line_id]=value; })))),
          submit('ap.desk.reviewReceipt',()=>{
            if (!paper.ready('INPUT_RETURN',state.site)) return;
            const said=rows.filter(l=>![undefined,'','0'].includes(got[l.source_line_id]));
            if (!said.length) return say('ap.make.nothing');
            if (!said.every(l=>validRequestQuantity(got[l.source_line_id]))) return say('ap.qtyRule');
            const over=said.find(l=>decimalLess(l.left,got[l.source_line_id])===null);
            if (over) return say('ap.make.backTooMuch',{item:name(over),n:amountOf(over.left,good(over)?.unit)});
            const actual_at=making.when('gave',x,rows,'ap.no.beforeTaken');
            if (!actual_at) return;
            Object.assign(state,{error:null,review:{work_order_id:x.work_order_id,issue_ref:draft.issue,actual_at,lines:said.map(l=>({source_line_id:l.source_line_id,item_id:l.item_id,uom_id:good(l).base_uom_id,qty:got[l.source_line_id]}))}});
            draw();
          })].flat(2),back);
    },

    // What came out, and what was spoiled. The page does not judge whether the recipe was followed: the server does, and then says that a second person is needed.
    made(said,x) {
      const [out]=said.output_lines, [bad]=said.waste_lines;
      return el('section',{className:'ap-card'},el('strong',{text:making.title(x)}),
        making.row(t('ap.make.goodQty'),out ? amountOf(out.qty,making.unitOf(x,out.uom_id)) : amountOf('0',x.unit)),bad ? making.row(t('ap.make.badQty'),amountOf(bad.qty,making.unitOf(x,bad.uom_id))) : null,
        facts([['ap.make.toPlace',out && making.placeName(out.location_id)],['ap.make.lot',out?.lot_code && code(out.lot_code)],['ap.make.expiry',out?.expiry_date && code(out.expiry_date)],
          ['ap.make.madeAt',stamp(said.actual_at)+' · '+t('ap.dhaka')]]),out ? null : el('p',{className:'ap-note',text:t('ap.make.nothingGood')}));
    },
    finish(x) {
      const back=making.back(x), said=qty=>![undefined,'','0'].includes(qty);
      if (state.review) return wrap(making.made(state.review,x),
        state.needs ? !making.can('ask_finish','request_yield_approval') ? el('p',{className:'ap-note',role:'note',text:t('ap.make.needsOther')}) : [el('section',{className:'ap-card'},el('strong',{text:t('ap.make.needsTitle')}),el('p',{text:t('ap.make.needsWhy')})),until(),submit('ap.desk.ask',()=>{
          if (!later('until')) return say('ap.desk.untilRule');
          const body=once('ask '+later('until'),()=>({...state.review,sheet_id:draft.sheet,valid_until:later('until')}));
          void work(async()=>{
            let receipt;
            // Somebody put the pot right meanwhile: nobody has to agree any more, and the entry is saved as it is.
            try { receipt=await send('request_yield_approval',body); }
            catch (error) { if (error?.reply?.body?.reason==='yield_needs_no_approval') state.needs=false; throw error; }
            making.reset({mode:'asked',open:x.work_order_id,request:receipt.approval_request_id});
            await making.load();
          });
        })] : submit('ap.make.saveMade',()=>void work(async()=>{
          const sheet_id=await paper.keep('YIELD',state.site,state.scope);
          try { state.done=await making.sendPaper('record_yield',{...state.review,sheet_id}); }
          catch (error) { if (error?.reply?.body?.reason!=='YIELD_APPROVAL_HELD') throw error; state.once={}; state.needs=true; return; }
          state.doneWord='ap.make.madeSaved';
          making.reset({mode:'list',open:x.work_order_id});
        })),making.change());
      const unit=draft.madeUnit ??= x.base_uom_id;
      return wrap(el('strong',{text:making.title(x)}),el('p',{className:'ap-lead',text:t('ap.make.madeLead')}),
        x.units.length>1 ? field('madeUnit',t('ap.desk.unit'),select('madeUnit',shelfUnits(x),unit,value=>{ draft.madeUnit=value; })) : null,
        field('good',t('ap.make.goodQty')+(x.units.length>1 ? '' : ' · '+unitName(x.unit)),numeric('good',draft.good,value=>{ draft.good=value; }),t('ap.make.planned',{n:amountOf(x.planned_qty,x.unit)})),
        field('bad',t('ap.make.badQty')+(x.units.length>1 ? '' : ' · '+unitName(x.unit)),numeric('bad',draft.bad,value=>{ draft.bad=value; }),t('ap.make.badHint')),
        making.placeField('ap.make.toPlace'),
        x.by_lot ? field('lot',t('ap.make.lot'),el('input',{id:'lot',type:'text',maxlength:160,autocomplete:'off',value:draft.lot ?? '',oninput:e=>{ draft.lot=latinDigits(e.target.value.trim()); }}),t('ap.make.lotHint')) : null,
        x.by_lot && x.expiry_required ? field('expiry',t('ap.make.expiry'),el('input',{id:'expiry',type:'date',value:draft.expiry ?? '',oninput:e=>{ draft.expiry=e.target.value; }})) : null,
        paper.fields('YIELD',state.site),field('ready',t('ap.make.madeAt')+' · '+t('ap.dhaka'),moment('ready',0)),
        submit('ap.desk.reviewReceipt',()=>{
          if (!said(draft.good) && !said(draft.bad)) return say('ap.make.howMuch');
          if (![draft.good,draft.bad].filter(said).every(validRequestQuantity)) return say('ap.qtyRule');
          if (!x.units.some(u=>u.uom_id===draft.madeUnit)) return say('ap.choose');
          if (!said(draft.good) && making.lacks('STOCK_WASTE')) return say('ap.make.noWaste');
          if (said(draft.good) && !making.placed()) return;
          if (said(draft.good) && x.by_lot && !LOT_CODE.test(draft.lot ?? '')) return say('ap.make.lotRule');
          if (said(draft.good) && x.by_lot && x.expiry_required && !draft.expiry) return say('ap.make.expiryRule');
          if (!paper.ready('YIELD',state.site)) return;
          const actual_at=making.when('ready',x,x.taken);
          if (!actual_at) return;
          const line=qty=>({item_id:x.output_item_id,uom_id:draft.madeUnit,qty});
          Object.assign(state,{error:null,needs:false,review:{work_order_id:x.work_order_id,actual_at,waste_lines:said(draft.bad) ? [line(draft.bad)] : [],
            output_lines:said(draft.good) ? [{...line(draft.good),location_id:draft.place,...(x.by_lot ? {lot_code:draft.lot,...(x.expiry_required ? {expiry_date:draft.expiry} : {})} : {})}] : []}});
          draw();
        }),back);
    },

    // Two ways back, both with a second person: an order nothing was made of, and an entry of finished goods that was wrong.
    undo(x,kind) {
      const wrong=kind==='reversal';
      return wrap(el('strong',{text:making.title(x)}),el('p',{className:'ap-lead',text:t(wrong ? 'ap.make.undoLead' : 'ap.make.cancelLead')}),reasonField(),wrong ? paper.fields('YIELD',state.site) : null,until(),
        submit('ap.desk.ask',()=>{
          const reason=draft.reason?.trim();
          if (!reason) return say('ap.desk.changeReason');
          if (wrong && !paper.ready('YIELD',state.site)) return;
          if (!later('until')) return say('ap.desk.untilRule');
          void work(async()=>{
            const said=wrong ? {yield_id:x.made.yield_id,reason,sheet_id:await paper.keep('YIELD',state.site,state.scope)} : {work_order_id:x.work_order_id,reason};
            const body=once(JSON.stringify([said,later('until')]),()=>({...said,valid_until:later('until')}));
            const receipt=await send(wrong ? 'request_yield_reversal_approval' : 'request_work_order_cancellation',body);
            making.reset({mode:'asked',open:x.work_order_id,request:receipt[wrong ? 'approval_request_id' : 'request_id']});
            await making.load();
          });
        }),making.back(x));
    },
    kind:q=>['yield','cancellation','reversal'].find(k=>q[k]),
    // A request that is of no use any more, and why: the server looks at each one anew. It holds the order no longer.
    dead:q=>useless(q) ?? (!q.stale ? null : q.stale==='YIELD_APPROVAL_HELD' ? 'ap.make.potChanged' : refusalText(q.stale,has)),
    // Exactly what was asked goes out again, without the names the list gave it.
    said(q) {
      const pick=(x,...keys)=>Object.fromEntries(keys.filter(k=>x[k]!=null).map(k=>[k,x[k]]));
      if (q.yield) return {...pick(q.yield,'work_order_id','actual_at','sheet_id'),output_lines:q.yield.output_lines.map(l=>pick(l,'item_id','uom_id','qty','location_id','lot_code','expiry_date')),
        waste_lines:q.yield.waste_lines.map(l=>pick(l,'item_id','uom_id','qty'))};
      return q.reversal ? pick(q.reversal,'yield_id','reason','sheet_id') : {...pick(q.cancellation,'work_order_id','reason'),review_id:q.review_id};
    },
    asked(q) {
      const x=state.book.orders.find(o=>o.work_order_id===q.work_order_id), kind=making.kind(q), said=making.said(q);
      const [op,word,finished]={yield:['record_yield','ap.make.saveMade','ap.make.madeSaved'],cancellation:['cancel_work_order','ap.make.cancel','ap.make.cancelSaved'],
        reversal:['reverse_yield','ap.make.undo','ap.make.undoSaved']}[kind];
      return wrap(kind==='yield' && x ? making.made(said,x) : el('section',{className:'ap-card'},el('strong',{text:making.title(q)}),facts([['ap.make.asks',t('ap.make.ask.'+kind)],['ws.field.reason',q[kind].reason]])),
        making.dead(q) ? el('p',{className:'ap-note',role:'note',text:t(making.dead(q))}) : waiting(q,[q.can_finish===true ? button('ap.desk.checkApproval',()=>void work(making.load)) : submit('ap.desk.checkApproval',()=>void work(making.load)),q.can_finish!==true ? null : submit(word,()=>void work(async()=>{
          // Cancelling is a right of the workspace, the other two of the site.
          try { state.done=await send(op,said,kind==='cancellation' ? ws.scope_id : state.scope); }
          catch (error) { if (error?.reply?.status===409) await making.load(); throw error; }
          state.doneWord=finished;
          making.reset({mode:'list',open:q.work_order_id});
        }))]),el('small',{text:t('ap.desk.sameRequest')}),making.back(x));
    },

    one(x) {
      const live=openRequests(state.book.requests,'work_order_id').find(q=>q.work_order_id===x.work_order_id && !making.dead(q)), open=['RELEASED','IN_PROGRESS'].includes(x.state), used=making.inPot(x);
      const take=open && !live && making.can('take','consume_inputs'), finish=open && !live && used && making.can('finish','record_yield');
      const acts=[finish ? making.main('finish','ap.make.finish',x) : null,take ? making[finish ? 'go' : 'main']('take',used ? 'ap.make.takeMore' : 'ap.make.take',x) : null,
        open && !live && used && making.left(x).length && making.can('give_back','return_inputs') ? making.go('back','ap.make.giveBack',x) : null,
        open && !live && !used && making.can('cancel','request_work_order_cancellation') ? making.go('cancel','ap.make.cancel',x) : null,
        x.state==='COMPLETED' && !live && x.made?.yield_id && making.can('undo','request_yield_reversal_approval') ? making.go('undo','ap.make.undo',x) : null];
      return wrap(el('section',{className:'ap-card'},el('strong',{text:making.title(x)}),el('span',{className:'ap-chip',text:t('ap.make.state.'+x.state)}),
          facts([['ap.make.plan',amountOf(x.planned_qty,x.unit)],['ap.make.begin',stamp(x.planned_start)+' · '+t('ap.dhaka')]])),
        x.made ? el('section',{className:'ap-card'},el('strong',{text:t('ap.make.cameOut')}),making.row(t('ap.make.goodQty'),amountOf(x.made.output_qty,x.unit)),
          making.some(x.made.waste_qty) ? making.row(t('ap.make.badQty'),amountOf(x.made.waste_qty,x.unit)) : null,
          facts([['ap.make.madeAt',stamp(x.made.made_at)+' · '+t('ap.dhaka')],['ap.desk.sheetNo',code(x.made.sheet_no)],['ap.make.lot',(x.made.lots ?? []).map(l=>[l.lot_code,l.expiry_date].filter(Boolean).map(code).join(' · ')).join(', ')]])) : null,
        el('h3',{className:'ap-h',text:t('ap.make.materials')}),el('ul',{className:'ap-rows'},x.materials.map(m=>el('li',{className:'ap-report-row'},el('strong',{text:displayName(m.item_label)}),el('span',{text:making.need(m)})))),
        live ? [el('p',{className:'ap-note',text:t('ap.make.waits',{what:t('ap.make.ask.'+making.kind(live))})}),live.mine || live.can_finish ? button('ap.make.seeAsked',()=>{ making.reset({mode:'asked',open:x.work_order_id,request:live.request_id}); draw(); }) : null] : null,
        acts,open && !live && !acts.some(Boolean) ? el('p',{className:'ap-note',text:t('ap.make.others')}) : null,
        button('ap.back',()=>making.leave({mode:'list'})));
    },

    view() {
      if (state.done) return done(state.doneWord,state.done,button('ap.make.toOrder',()=>{ delete state.done; making.leave({mode:'list',open:draft.open}); }));
      if (!state.book) return nowhere();
      const x=state.book.orders.find(o=>o.work_order_id===draft.open), open=x && ['RELEASED','IN_PROGRESS'].includes(x.state);
      if (draft.mode==='asked') {
        const q=state.book.requests.find(q=>q.request_id===draft.request);
        return q && making.kind(q) ? making.asked(q) : wrap(el('p',{className:'ap-note',text:t('ap.desk.closed')}),making.back(x));
      }
      if (draft.mode==='start') return making.can('release','release_work_order') ? making.start() : wrap(t('ap.denied'),making.back());
      // Finished or stopped by somebody else meanwhile: the page shows the order as it is now, never a form for it.
      if (open && draft.mode==='take') return making.take(x);
      if (open && draft.mode==='back' && (state.review || making.left(x).length)) return making.giveBack(x);
      if (open && draft.mode==='finish') return making.finish(x);
      if (open && draft.mode==='cancel') return making.undo(x,'cancellation');
      if (x?.state==='COMPLETED' && x.made?.yield_id && draft.mode==='undo') return making.undo(x,'reversal');
      if (x) return making.one(x);
      const card=x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ making.reset({mode:'list',open:x.work_order_id}); draw(); }},
        el('span',{className:'ap-row-name'},el('strong',{text:making.title(x)}),el('small',{className:'ap-card-note',text:[amountOf(x.made?.output_qty ?? x.planned_qty,x.unit),stamp(x.made?.made_at ?? x.planned_start)].join(' · ')})),
        el('span',{className:'ap-chip',text:t('ap.make.state.'+x.state)})));
      const groups=[['ap.make.running',state.book.orders.filter(x=>['RELEASED','IN_PROGRESS'].includes(x.state))],['ap.make.ended',state.book.orders.filter(x=>!['RELEASED','IN_PROGRESS'].includes(x.state))]];
      return wrap(siteChoice(),el('p',{className:'ap-lead',text:t('ap.make.lead')}),state.book.switch_on===false ? el('p',{className:'ap-note',text:t('ap.make.off')}) : null,
        askedCards('ap.make.asked',openRequests(state.book.requests,'work_order_id'),q=>[el('strong',{text:t('ap.make.ask.'+making.kind(q))}),el('small',{className:'ap-card-note',text:[making.title(q),stamp(q.asked_at)].join(' · ')})],
          q=>{ making.reset({mode:'asked',open:q.work_order_id,request:q.request_id}); draw(); }),
        groups.flatMap(([word,rows])=>rows.length ? [el('h3',{className:'ap-h',text:t(word)}),el('ul',{className:'ap-cards'},rows.map(card))] : null),
        state.book.orders.length ? null : el('p',{text:t('ap.make.none')}),state.book.next_after ? button('ap.desk.more',()=>void work(making.more)) : null,
        making.can('release','release_work_order') ? submit('ap.make.new',()=>making.leave({mode:'start'})) : null,
        deskReady(catalog,'transformations') ? ctx.open({...r,hub:'PRODUCTION',screen:'PB3',op:'transformations',record:undefined},t('ap.read.transformations')) : null,again());
    }};

  // ------------------------------------------------------------------ PB3: goods that become other goods, or the same goods in another lot, without a recipe (C-038)
  // What goes in is what comes out and what is lost, to the last digit. No recipe says that these goods may become those: so a second person always agrees first, to exactly this entry.
  const changing={
    async load() {
      const site=r.site ?? state.draft.site ?? (ctx.sites.length===1 ? ctx.sites[0].id : null);
      Object.assign(state,{ready:true,site,book:null,siteScope:null});
      if (!site) return;
      await companyOrSite('transformations',{site_id:site});
      if (!state.book) return;
      const book=lists(state.book,'places','goods','changes','sheets','requests','missing_roles');
      if (!book.may || state.wide && !Array.isArray(book.shelves)) throw Error();
      heard(book.as_of);
      // A paper that a living request names is spoken for.
      const taken=new Set(book.requests.filter(openRequest).map(q=>q.change?.sheet_id));
      book.sheets=book.sheets.filter(x=>!taken.has(x.sheet_id));
      state.siteScope=state.wide ? await scopeOf('SITE',site) : state.scope;
      // The rule may be put in force already and wait for its minute. Whoever may not read the rules is told only that there is none.
      const next=state.wide && !book.method && deskReady(catalog,'method_definitions') ? await ask('method_definitions',RULES.change.input).then(x=>ruleStep(x.rows,clock()).rule).catch(()=>null) : null;
      state.starts=next?.state==='FUTURE' ? next.valid_from : null;
      // What was asked already is seen first: nobody asks for the same twice.
      if (!state.draft.mode && r.op==='transform_lot' && !changing.blocked() && !openRequests(book.requests,'change').length) state.draft.mode='write';
    },
    async more() {
      const body=lists(await ask('transformations',{site_id:state.site,after_transformation_id:state.book.next_after},state.scope),'changes');
      state.book={...state.book,changes:[...state.book.changes,...body.changes],next_after:body.next_after};
    },
    reset(more={}) { state.draft={site:draft.site,...more}; Object.assign(state,{review:null,once:{},error:null}); },
    back:()=>button('ap.back',()=>{ changing.reset({mode:'list'}); draw(); }),
    good:id=>state.book.goods.find(g=>g.item_id===id),
    name:id=>displayName(changing.good(id)?.item_label),
    placeName:id=>publicName(state.book.places.find(p=>p.location_id===id)?.location_code) || t('ap.desk.store'),
    row:(name,qty,note)=>el('div',{className:'ap-buy-summary'},el('strong',{text:name}),el('span',{text:qty}),note ? el('small',{className:'ap-card-note',text:note}) : null),
    // Why nothing can be written here now. The first thing that is missing is said, before anybody fills in a form.
    blocked() {
      const {book,wide}=state;
      return !wide || !on('request_transform_approval') || book.may.ask!==true ? 'ap.change.notYours' : book.switch_on===false ? 'ap.make.off' : book.missing_roles.length ? book.missing_roles.includes('INVENTORY') ? 'ap.no.account' : 'ap.make.noAccount'
        : !book.method ? 'ap.change.noRule' : !changing.shelf().length ? 'ap.change.empty' : !state.siteScope ? 'ap.desk.noPlace' : null;
    },
    // What may be taken: a lot whose day is over stays where it is.
    over:l=>!!l.expiry_date && l.expiry_date<wall(clock()).slice(0,10),
    shelf:()=>state.book.shelves.map(x=>({...x,key:x.location_id+'/'+x.item_id,good:changing.good(x.item_id),
      left:decimalLess(x.quantity,decimalSum(['0',...x.lots.filter(changing.over).map(l=>l.quantity)])) ?? '0'})).filter(x=>x.good && /[1-9]/.test(x.left)),

    write() {
      const shelf=changing.shelf(), ins=draft.ins ??= [{}], outs=draft.outs ??= [{}], lost=draft.lost ??= {}, places=state.book.places;
      const from=x=>shelf.find(s=>s.key===x.key), first=ins.map(from).find(Boolean), unit=first?.good.base_uom_id, said=qty=>![undefined,'','0'].includes(qty);
      const went=[...new Set(ins.map(x=>from(x)?.item_id).filter(Boolean))], n=qty=>amountOf(qty,first.good.unit);
      if (places.length===1) for (const x of outs) x.place=places[0].location_id;
      // Goods set against each other are kept in one unit. The same goods may come out again only in another lot, everything else only if this business makes it.
      const may=state.book.goods.filter(g=>g.base_uom_id===unit && (went.includes(g.item_id) ? g.by_lot : g.can_make));
      // Goods that stay the same goods keep their age: the day of the oldest lot that can leave.
      const oldest=id=>shelf.filter(s=>s.item_id===id && ins.some(x=>x.key===s.key)).flatMap(s=>s.lots).filter(l=>l.expiry_date && !changing.over(l)).map(l=>l.expiry_date).sort()[0];
      const sums=()=>{
        const all=[ins.filter(from).map(x=>x.qty),outs.map(x=>x.qty),went.map(id=>lost[id])].map(list=>list.filter(said));
        return all.flat().every(validRequestQuantity) && all[0].length ? all.map(list=>decimalSum(['0',...list])) : null;
      };
      const balance=()=>{
        const [a,b,c]=sums() ?? [];
        if (!a || !first) return '';
        const out=decimalSum([b,c]), rest=decimalLess(a,out);
        return rest===null ? t('ap.change.tooMuch',{n:n(decimalLess(out,a))}) : /[1-9]/.test(rest) ? t('ap.change.missing',{n:n(rest)}) : t('ap.change.even');
      };
      const told=el('p',{className:'ap-desk-total','aria-live':'polite',text:balance()}), reckon=()=>{ told.textContent=balance(); };
      const drop=(rows,i,word)=>rows.length>1 ? button('ap.removeItem',()=>{ rows.splice(i,1); draw(); },{'aria-label':t('ap.removeItem')+' · '+t(word)+' '+num(i+1)}) : null;
      const title=(word,rows,i)=>el('legend',{text:t(word)+(rows.length>1 ? ' '+num(i+1) : '')});
      const free=i=>shelf.filter(s=>(!unit || s.good.base_uom_id===unit || first===from(ins[i]) && ins.length===1) && !ins.some((x,j)=>j!==i && x.key===s.key));
      return wrap(el('p',{className:'ap-lead',text:t('ap.change.writeLead')}),
        ins.map((x,i)=>{
          const s=from(x), id='in-'+i+'-';
          return el('fieldset',{className:'ap-buy-line'},title('ap.change.in',ins,i),
            field(id+'item',t('ws.field.item_id'),select(id+'item',free(i).map(s=>[s.key,[displayName(s.good.item_label),places.length>1 ? changing.placeName(s.location_id) : ''].filter(Boolean).join(' · ')]),x.key,key=>{ x.key=key; draw(); }),
              s ? t('ap.change.left',{n:amountOf(s.left,s.good.unit)}) : undefined),
            field(id+'qty',t('ws.field.qty')+(s ? ' · '+unitName(s.good.unit) : ''),numeric(id+'qty',x.qty,value=>{ x.qty=value; reckon(); })),drop(ins,i,'ap.change.in'));
        }),ins.length<20 && first && shelf.some(s=>s.good.base_uom_id===unit && !ins.some(x=>x.key===s.key)) ? button('ap.change.moreIn',()=>{ ins.push({}); draw(); }) : null,
        !first ? null : !may.length ? el('p',{className:'ap-note'},t('ap.change.nothingFits',{unit:unitName(first.good.unit)})+' ',deskReady(catalog,'item_settings') ? ctx.open({...r,hub:'ITEMS',screen:'B07',op:'item_settings',record:undefined},t('ap.read.item_settings')) : null) : [
          outs.map((x,i)=>{
            const g=may.find(g=>g.item_id===x.item), id='out-'+i+'-', until=g && oldest(g.item_id);
            return el('fieldset',{className:'ap-buy-line'},title('ap.change.out',outs,i),
              field(id+'item',t('ws.field.item_id'),select(id+'item',may.map(g=>[g.item_id,displayName(g.item_label)]),x.item,item=>{ Object.assign(x,{item,lot:undefined,expiry:undefined}); draw(); })),
              field(id+'qty',t('ws.field.qty')+' · '+unitName(first.good.unit),numeric(id+'qty',x.qty,value=>{ x.qty=value; reckon(); })),
              places.length>1 ? field(id+'place',t('ap.make.toPlace'),select(id+'place',places.map(p=>[p.location_id,changing.placeName(p.location_id)]),x.place,place=>{ x.place=place; })) : null,
              g?.by_lot ? field(id+'lot',t('ap.make.lot'),el('input',{id:id+'lot',type:'text',maxlength:160,autocomplete:'off',value:x.lot ?? '',oninput:e=>{ x.lot=latinDigits(e.target.value.trim()); }}),t('ap.make.lotHint')) : null,
              g?.by_lot && g.expiry_required ? field(id+'expiry',t('ap.make.expiry'),el('input',{id:id+'expiry',type:'date',value:x.expiry ??= until ?? '',oninput:e=>{ x.expiry=e.target.value; }}),until ? t('ap.change.notLater',{day:ctx.day(until)}) : undefined) : null,
              drop(outs,i,'ap.change.out'));
          }),outs.length<20 ? button('ap.change.moreOut',()=>{ outs.push({}); draw(); }) : null,
          el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ap.change.lost')}),el('small',{className:'ap-card-note',text:t('ap.change.lostHint')}),
            went.map((id,i)=>field('lost-'+i,changing.name(id)+' · '+unitName(first.good.unit),numeric('lost-'+i,lost[id],value=>{ lost[id]=value; reckon(); })))),
          told,paper.fields('TRANSFORM',state.site),field('changed',t('ap.change.when')+' · '+t('ap.dhaka'),moment('changed',0)),
          submit('ap.desk.reviewReceipt',()=>{
            if (!ins.every(from) || !outs.every(x=>may.some(g=>g.item_id===x.item) && places.some(p=>p.location_id===x.place))) return say('ap.choose');
            if (![...ins,...outs].every(x=>validRequestQuantity(x.qty)) || !sums()) return say('ap.qtyRule');
            const short=ins.find(x=>decimalLess(from(x).left,x.qty)===null);
            if (short) return say('ap.change.notThere',{item:displayName(from(short).good.item_label),n:n(from(short).left)});
            const [a,b,c]=sums();
            if (decimalSum([b,c])!==decimalSum([a])) return say(decimalLess(a,decimalSum([b,c]))===null ? 'ap.change.tooMuch' : 'ap.change.missing',{n:n(decimalLess(a,decimalSum([b,c])) ?? decimalLess(decimalSum([b,c]),a))});
            const lots=outs.filter(x=>changing.good(x.item).by_lot);
            if (!lots.every(x=>LOT_CODE.test(x.lot ?? ''))) return say('ap.make.lotRule');
            if (!lots.every(x=>!changing.good(x.item).expiry_required || x.expiry)) return say('ap.make.expiryRule');
            const young=lots.find(x=>x.expiry && oldest(x.item)<x.expiry);
            if (young) return say('ap.change.notLater',{day:ctx.day(oldest(young.item))});
            if (!paper.ready('TRANSFORM',state.site)) return;
            const actual_at=momentOf('changed');
            if (!actual_at) return say('ap.no.future');
            const line=(item_id,qty)=>({item_id,uom_id:unit,qty});
            Object.assign(state,{error:null,review:{method_version_id:state.book.method.method_version_id,input_lines:ins.map(x=>({...line(from(x).item_id,x.qty),location_id:from(x).location_id})),
              output_lines:outs.map(x=>({...line(x.item,x.qty),location_id:x.place,...(changing.good(x.item).by_lot ? {lot_code:x.lot,...(changing.good(x.item).expiry_required ? {expiry_date:x.expiry} : {})} : {})})),
              loss_lines:went.filter(id=>said(lost[id])).map(id=>line(id,lost[id])),actual_at}});
            draw();
          })].flat(2),changing.back());
    },
    // The entry as it is asked and as it is written: the same words for both.
    card(said,sheet_no) {
      const much=l=>amountOf(l.qty,changing.good(l.item_id)?.units.find(u=>u.uom_id===l.uom_id)?.unit ?? changing.good(l.item_id)?.unit), part=(word,rows,note)=>rows.length ? [el('h3',{className:'ap-h',text:t(word)}),rows.map(l=>changing.row(changing.name(l.item_id),much(l),note?.(l)))] : null;
      return el('section',{className:'ap-card'},[part('ap.change.in',said.input_lines,l=>changing.placeName(l.location_id)),
        part('ap.change.out',said.output_lines,l=>[changing.placeName(l.location_id),lotText(l)].filter(Boolean).join(' · ')),part('ap.change.lost',said.loss_lines)].flat(2),
        facts([['ap.desk.sheetNo',sheet_no && code(sheet_no)],['ap.change.when',stamp(said.actual_at)+' · '+t('ap.dhaka')]]));
    },
    check() {
      return wrap(changing.card(state.review,paper.number('TRANSFORM',state.site)),el('section',{className:'ap-card'},el('strong',{text:t('ap.make.needsTitle')}),el('p',{text:t('ap.change.needsWhy')})),until(),
        submit('ap.desk.ask',()=>{
          if (!later('until')) return say('ap.desk.untilRule');
          void work(async()=>{
            const input={...state.review,sheet_id:await paper.keep('TRANSFORM',state.site,state.siteScope)};
            const receipt=await send('request_transform_approval',once(JSON.stringify([input,later('until')]),()=>({...input,valid_until:later('until')})));
            changing.reset({mode:'asked',request:receipt.approval_request_id});
            await changing.load();
          });
        }),button('ap.buy.change',()=>{ Object.assign(state,{review:null,error:null}); draw(); }));
    },
    dead:q=>useless(q) ?? (!q.stale ? null : q.stale==='TRANSFORM_APPROVAL_HELD' ? 'ap.change.worthChanged' : refusalText(q.stale,has)),
    // Exactly what was asked goes out again.
    said(q) {
      const pick=(x,...keys)=>Object.fromEntries(keys.filter(k=>x[k]!=null).map(k=>[k,x[k]])), line=['item_id','uom_id','qty'], x=q.change;
      return {...pick(x,'method_version_id','actual_at','sheet_id'),input_lines:x.input_lines.map(l=>pick(l,...line,'location_id')),output_lines:x.output_lines.map(l=>pick(l,...line,'location_id','lot_code','expiry_date')),
        loss_lines:(x.loss_lines ?? []).map(l=>pick(l,...line))};
    },
    asked(q) {
      const said=changing.said(q);
      return wrap(changing.card(said),changing.dead(q) ? el('p',{className:'ap-note',role:'note',text:t(changing.dead(q))})
        : waiting(q,[q.can_finish===true ? button('ap.desk.checkApproval',()=>void work(changing.load)) : submit('ap.desk.checkApproval',()=>void work(changing.load)),q.can_finish!==true || !on('transform_lot') || !state.siteScope ? null : submit('ap.change.save',()=>void work(async()=>{
          try { state.done=await send('transform_lot',said,state.siteScope); }
          catch (error) { if (error?.reply?.status===409) await changing.load(); throw error; }
          state.doneWord='ap.change.saved';
          changing.reset({mode:'list'});
        }))]),el('small',{text:t('ap.desk.sameRequest')}),changing.back());
    },
    // What became what. Goods that stayed the same goods stand in another lot now.
    arrow(ins,outs,name=x=>displayName(x.item_label)) {
      const [a,b]=[ins,outs].map(rows=>[...new Set(rows.map(name))].join(', '));
      return a===b ? t('ap.change.newLot',{item:a}) : a+' → '+b;
    },
    done(x) {
      const part=(word,rows)=>rows.length ? [el('strong',{text:t(word)}),rows.map(l=>changing.row(displayName(l.item_label),amountOf(l.base_qty,x.unit),[publicName(l.location_code),lotText(l)].filter(Boolean).join(' · ')))] : null;
      return el('li',{},el('details',{className:'ap-more'},el('summary',{},el('strong',{text:changing.arrow(x.inputs,x.outputs)}),' · ',amountOf(x.output_qty,x.unit),' · ',el('small',{className:'ap-card-note',text:stamp(x.actual_at)+' · '+t('ap.desk.sheetNo')+' '+code(x.sheet_no)})),
        [part('ap.change.in',x.inputs),part('ap.change.out',x.outputs),part('ap.change.lost',x.losses)].flat(2)));
    },
    view() {
      if (state.done) return done(state.doneWord,state.done,button('ap.change.toList',()=>{ delete state.done; changing.reset({mode:'list'}); void work(changing.load); }));
      if (!state.book) return nowhere();
      const why=changing.blocked();
      if (draft.mode==='asked') {
        const q=state.book.requests.find(q=>q.request_id===draft.request);
        return q?.change ? changing.asked(q) : wrap(el('p',{className:'ap-note',text:t('ap.desk.closed')}),changing.back());
      }
      if (draft.mode==='write' && !why) return state.review ? changing.check() : changing.write();
      const hand=state.wide || !on('transform_lot') ? null : [el('h3',{className:'ap-h',text:t('ap.desk.sheetHand')}),paper.fields('TRANSFORM',state.site).at(-1) ?? null,submit('ap.desk.saveSheet',()=>{
        delete draft.sheet;
        if (!validNoteNumber(draft.sheetNo)) return say('ap.desk.sheetRule');
        void work(async()=>{ await paper.keep('TRANSFORM',state.site,state.siteScope); changing.reset({mode:'list',saved:true}); await changing.load(); });
      })];
      return wrap(siteChoice(),draft.saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.change.paperSaved')}) : null,el('p',{className:'ap-lead',text:t('ap.change.lead')}),
        askedCards('ap.make.asked',openRequests(state.book.requests,'change'),q=>[el('strong',{text:changing.arrow(q.change.input_lines,q.change.output_lines,l=>changing.name(l.item_id))}),el('small',{className:'ap-card-note',text:stamp(q.asked_at)})],
          q=>{ changing.reset({mode:'asked',request:q.request_id}); draw(); }),
        state.book.changes.length ? [el('h3',{className:'ap-h',text:t('ap.change.past')}),el('ul',{className:'ap-rows'},state.book.changes.map(changing.done))] : el('p',{text:t('ap.change.none')}),
        state.book.next_after ? button('ap.desk.more',()=>void work(changing.more)) : null,
        state.wide && !why ? submit('ap.change.new',()=>{ changing.reset({mode:'write'}); draw(); }) : state.wide ? why==='ap.change.noRule' && state.starts
          ? el('p',{className:'ap-note',text:t('ap.method.future',{time:stamp(state.starts)+' · '+t('ap.dhaka')})+' '+t('ap.home.startsSelf')}) : [el('p',{className:'ap-note',text:t(why)}),
          why==='ap.change.noRule' && deskReady(catalog,'method_definitions') ? ctx.open({level:'o',hub:'MONEY',screen:'O23',op:'method_definitions'},t('ap.read.method_definitions')) : null] : null,hand,again());
    }};

  // The counts, and what is done with a difference. Who read the books here did not count; who counted cannot put it right.
  const counts={
    async load() {
      const id=state.draft.count ?? r.record;
      await companyOrSite('stock_counts',id ? {count_id:id} : {});
      if (!state.book) return;
      lists(state.book,'rows',...(state.wide ? ['requests'] : []));
      state.open=id ? state.book : null;
    },
    async more() {
      const body=lists(await ask('stock_counts',{after_count_id:state.book.next_after},state.scope),'rows');
      state.book={...state.book,rows:[...state.book.rows,...body.rows],next_after:body.next_after};
    },
    title:x=>[code(x.sheet_no),publicName(x.site_label),publicName(x.location_code)].filter(Boolean).join(' · '),
    // Exactly the lines that were asked about, as this count has them.
    summary(asked,limit,currency) {
      const lines=asked.discrepancy_ids.map(id=>state.open?.rows.find(x=>x.discrepancy_id===id));
      return el('section',{className:'ap-card'},el('strong',{text:counts.title(state.open)}),el('ul',{className:'ap-rows'},lines.filter(Boolean).map(counts.line)),
        facts([['ws.field.reason',asked.reason],['ap.desk.worth',limit ? money(limit,currency) : '']]));
    },
    line:(x,extra)=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:lotOf(x)}),
      el('small',{className:'ap-card-note',text:[t('ap.desk.counted')+' '+amountOf(x.counted,x.unit),x.books===undefined ? '' : t('ap.desk.inBooks')+' '+amountOf(x.books,x.base_unit),
        x.adjusted_at ? t('ap.desk.corrected')+' '+stamp(x.adjusted_at) : ''].filter(Boolean).join(' · ')}),extra?.nodeType ? extra : null),
      x.difference ? el('div',{className:'ap-balances'},el('strong',{text:signed(x.difference,code)+' '+unitName(x.base_unit)}),x.value_now ? el('span',{text:money(x.value_now,currencyHere())}) : null)
        : el('span',{className:'ap-chip',text:t(x.differs ? 'ap.desk.differs' : 'ap.desk.matches')})),
    view() {
      if (state.done) return done(state.doneWord,state.done,fresh('ap.read.stock_counts'));
      if (!state.book) return nowhere();
      const show=id=>{ state.draft={site:draft.site,count:id}; Object.assign(state,{error:null,request:null}); void work(counts.load); };
      const take=x=>{ state.draft={site:draft.site,count:x.adjustment.count_id,asked:x.adjustment,about:{limit:x.approved_limit,currency:x.currency},request:x.request_id}; state.error=null; void work(async()=>{ await counts.load(); state.request=x; }); };
      const askedLine=x=>[el('strong',{text:counts.title(x)}),el('small',{className:'ap-card-note',text:stamp(x.asked_at)})];
      const {open}=state;
      if (!open) {
        const rows=state.book.rows.filter(ofHere);
        return wrap(state.wide ? null : siteChoice(),on('b04_record_count') ? ctx.open({...r,op:'b04_record_count',record:undefined},t('ap.read.b04_record_count')) : null,
          state.wide ? askedCards('ap.desk.askedCounts',openRequests(state.book.requests,'adjustment').filter(ofHere),askedLine,take) : null,
          rows.length ? el('ul',{className:'ap-cards'},rows.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>show(x.count_id)},
            el('span',{className:'ap-row-name'},el('strong',{text:counts.title(x)}),el('small',{className:'ap-card-note',text:stamp(x.counted_at)})),
            el('span',{className:'ap-chip',text:x.open ? t('ap.desk.differ',{n:num(x.open)}) : t(x.differences ? 'ap.desk.corrected' : 'ap.desk.matches')}))))) : t('ap.desk.noCount'),
          state.book.next_after ? button('ap.desk.more',()=>void work(counts.more)) : null,again());
      }
      const all=button('ap.back',()=>r.record ? ctx.go({...r,record:undefined}) : show(undefined));
      if (draft.asked) return settle(counts.summary(draft.asked,draft.about.limit,draft.about.currency),'ap.desk.saveAdjust','b04_approve_count_adjustment','ap.desk.adjusted',
        ({asked:x,about,count})=>({site:draft.site,count,reason:x.reason,limit:about.limit,pick:Object.fromEntries(open.rows.filter(y=>y.discrepancy_id).map(y=>[y.discrepancy_id,x.discrepancy_ids.includes(y.discrepancy_id)]))}));
      const rows=[...open.rows].sort((a,b)=>b.differs-a.differs), shown=draft.shown ?? 50;
      const waits=rows.filter(x=>x.discrepancy_id && !x.adjusted_at), ready=waits.filter(x=>!x.moved_since), pick=draft.pick ??= {};
      const chosen=()=>ready.filter(x=>pick[x.discrepancy_id] ?? true);
      // Only when the page knows what every chosen line is worth can it say what all of them are worth.
      const worth=()=>{ const list=chosen(); return list.length && list.every(x=>x.value_now) ? approvalLimit(decimalSum(list.map(x=>x.value_now)),2) : null; };
      const may=state.wide && ready.length && !open.mine && on('request_count_approval') && on('b04_approve_count_adjustment'), currency=currencyHere();
      return wrap(all,el('h3',{className:'ap-h',text:counts.title(open)}),el('small',{text:t('ap.desk.countedAt')+' '+stamp(open.counted_at)+' · '+t('ap.dhaka')}),
        state.wide ? askedCards('ap.desk.askedCounts',openRequests(open.requests,'adjustment'),askedLine,take) : null,
        el('ul',{className:'ap-rows'},rows.slice(0,shown).map(x=>counts.line(x,x.moved_since ? el('p',{className:'ap-note',text:t('ap.no.moved')})
          : may && ready.includes(x) ? el('label',{className:'ap-field'},el('input',{type:'checkbox',checked:pick[x.discrepancy_id] ?? true,onchange:e=>{ pick[x.discrepancy_id]=e.target.checked; draw(); }}),t('ap.desk.pickLine')) : null))),
        shown<rows.length ? button('ap.moreRows',()=>{ draft.shown=shown+50; draw(); },{text:t('ap.moreRows',{n:rows.length-shown})}) : null,
        state.wide && waits.length && open.mine ? el('p',{className:'ap-note',text:t('ap.no.counter')}) : null,
        may ? [el('p',{className:'ap-lead',text:t('ap.desk.adjustLead')}),reasonField(),ceiling(worth(),currency),until(),submit('ap.desk.ask',()=>{
          const reason=draft.reason?.trim(), list=chosen(), approved_limit=draft.limit || worth();
          if (!list.length) return say('ap.choose');
          if (!reason) return say('ap.desk.adjustReason');
          if (!validMoney(approved_limit)) return say('ap.desk.amountRule');
          if (!later('until')) return say('ap.desk.untilRule');
          const input={count_id:open.count_id,discrepancy_ids:list.map(x=>x.discrepancy_id),reason};
          const body=once(JSON.stringify([input,approved_limit,later('until')]),()=>({...input,approved_limit,valid_until:later('until')}));
          void work(async()=>{
            const receipt=await send('request_count_approval',body);
            state.draft={site:draft.site,count:open.count_id,asked:input,about:{limit:approved_limit,currency:receipt.currency ?? currency},request:receipt.approval_request_id};
            Object.assign(state,{once:{},request:null});
          });
        })] : null,again());
    }};
  // ------------------------------------------------------------------ B29, S10: which lots there are and until when they are good; a wrong date put right (C-319, K-171)
  const lots={
    async load() {
      const pages=[], shelf=state.draft.lot;
      await companyOrSite('lots');
      if (!state.book) return;
      lists(state.book,'rows','sheets','requests');
      pages.push(...state.book.rows);
      // The lot at hand may stand on a later page. It is looked for, so a reload never loses it.
      for (let n=0;n<50 && shelf && !pages.some(x=>x.lot_id===shelf) && state.book.next_after;n++) pages.push(...await lots.next());
      state.book.rows=pages;
      // The sheets of this read are all of the one kind, and it does not say so on each.
      // A paper that a request names already is spoken for.
      const taken=new Set(state.book.requests.filter(openRequest).map(x=>x.sheet_id));
      state.book.sheets=state.book.sheets.filter(x=>!taken.has(x.sheet_id)).map(x=>({...x,sheet_kind:'LOT_DATE'}));
    },
    async next() {
      const body=lists(await ask('lots',{after_lot_id:state.book.next_after},state.scope),'rows');
      state.book.next_after=body.next_after;
      return body.rows;
    },
    places:x=>[...new Set(x.places.filter(ofHere).map(p=>[publicName(p.site_label),publicName(p.location_code)].filter(Boolean).join(' ')))].join(', '),
    left:x=>x.quantity===undefined ? '' : /[1-9]/.test(x.quantity) ? t('ap.lot.left')+' '+amountOf(x.quantity,x.base_unit) : t('ap.lot.gone'),
    show(id,more={}) { state.draft={site:draft.site,find:draft.find,lot:id,...more}; Object.assign(state,{error:null,once:{}}); void work(()=>lots.load()); },
    chip:x=>x.expired===true ? el('span',{className:'ap-chip',text:t('ap.desk.condition.EXPIRED')}) : null,
    view() {
      if (!state.book) return nowhere();
      const {rows,may}=state.book, one=draft.lot && rows.find(x=>x.lot_id===draft.lot);
      if (one) return lots.one(one);
      const mine=rows.filter(x=>x.places.some(ofHere)), box=el('div');
      const show=()=>{
        const plain=x=>latinDigits(x).trim().toLowerCase(), wanted=plain(draft.find ?? ''), found=mine.filter(x=>plain(displayName(x.item_label)+' '+x.lot_code).includes(wanted)), few=state.all ? found : found.slice(0,25);
        box.replaceChildren(few.length ? el('ul',{className:'ap-cards'},few.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>lots.show(x.lot_id)},
            el('span',{className:'ap-row-name'},el('strong',{text:displayName(x.item_label)+' · '+t('ap.move.lot')+' '+code(x.lot_code)}),
              el('small',{className:'ap-card-note',text:[x.expiry_date ? t('ap.lot.until',{day:untilDay(x.expiry_date)}) : t('ap.lot.noDate'),lots.left(x),lots.places(x)].filter(Boolean).join(' · ')})),lots.chip(x)))))
          : el('p',{className:'ap-note',text:t(mine.length ? 'ap.empty' : 'ap.lot.none')}),...(found.length>few.length ? [button('ap.moreRows',()=>{ state.all=true; show(); },{text:t('ap.moreRows',{n:found.length-few.length})})] : []));
      };
      show();
      const asked=state.book.requests.filter(x=>(openRequest(x) || lapsed(x)) && uuid.test(x.request_id) && mine.some(y=>y.lot_id===x.lot_id));
      return wrap(state.wide ? null : siteChoice(),el('p',{className:'ap-lead',text:t('ap.lot.lead')}),
        askedCards('ap.lot.asked',asked,x=>[el('strong',{text:displayName(x.item_label)+' · '+t('ap.move.lot')+' '+code(x.lot_code)}),
          el('small',{className:'ap-card-note',text:untilDay(x.current_expiry_date)+' → '+untilDay(x.expiry_date)})],x=>lots.show(x.lot_id)),
        mine.length>8 ? field('find',t('ap.goods.find'),el('input',{id:'find',type:'search',autocomplete:'off',value:draft.find ?? '',oninput:e=>{ draft.find=e.target.value; show(); }})) : null,box,
        state.book.next_after ? button('ap.desk.more',()=>void work(async()=>{ state.book.rows.push(...await lots.next()); })) : null,again());
    },
    one(x) {
      const back=button('ap.back',()=>lots.show(undefined)), asked=state.book.requests.find(y=>y.lot_id===x.lot_id), live=openRequest(asked);
      const head=[draft.saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.lot.saved')}) : null,
        el('section',{className:'ap-card'},el('strong',{text:displayName(x.item_label)}),lots.chip(x),facts([['ap.make.lot',code(x.lot_code)],['ap.make.expiry',untilDay(x.expiry_date)],
          ['ap.lot.came',stamp(x.received_at)],['ap.lot.where',lots.places(x)],['ap.lot.left',x.quantity===undefined ? '' : amountOf(x.quantity,x.base_unit)]])),
        x.dates.length>1 ? el('details',{className:'ap-more'},el('summary',{text:t('ap.lot.before')}),el('ul',{className:'ap-rows'},x.dates.map(d=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:untilDay(d.expiry_date)}),
          el('small',{className:'ap-card-note',text:[stamp(d.recorded_at),d.reason ?? t('ap.lot.asCame')].filter(Boolean).join(' · ')})))))) : null];
      // The date of a lot counts at every shop, so only who may do so for the whole company puts it right.
      if (!state.wide || state.book.may?.correct!==true || !on('request_lot_expiry')) return wrap(...head,back);
      const wish=asked && facts([['ap.lot.dateNow',untilDay(asked.current_expiry_date)],['ap.lot.dateRight',untilDay(asked.expiry_date)],['ws.field.reason',asked.reason]]);
      if (live && asked.date_changed!==true) return wrap(...head,wish,waiting(asked,[(asked.state==='APPROVED' && asked.mine ? button : submit)('ap.desk.checkApproval',()=>void work(()=>lots.load())),
        asked.state!=='APPROVED' || !uuid.test(asked.review_id) ? null : asked.mine!==true ? el('p',{className:'ap-note',text:t('ap.desk.askerFinishes')}) : submit('ap.lot.now',()=>void work(async()=>{
          await send('correct_lot_expiry',{lot_id:x.lot_id,...(asked.current_expiry_date ? {current_expiry_date:asked.current_expiry_date} : {}),...(asked.expiry_date ? {expiry_date:asked.expiry_date} : {}),
            reason:asked.reason,sheet_id:asked.sheet_id,review_id:asked.review_id});
          state.once={}; state.draft={site:draft.site,find:draft.find,lot:x.lot_id,saved:true};
          await lots.load();
        }))].filter(Boolean)),back);
      if (!draft.fix) return wrap(...head,asked && (live || lapsed(asked)) ? el('p',{className:'ap-note',text:t(live ? 'ap.lot.moved' : 'ap.desk.askAgain')}) : null,
        button('ap.lot.fix',()=>{ Object.assign(state.draft,{fix:true,saved:false,date:'',none:false}); state.error=null; draw(); }),back);
      const sites=[...new Map(x.places.map(p=>[p.site_id,publicName(p.site_label)]))], here=sites.length===1 ? sites[0][0] : draft.paperSite ?? '';
      return wrap(...head,el('p',{className:'ap-lead',text:t('ap.lot.fixWhy')}),
        draft.none ? null : field('date',t('ap.lot.dateRight'),el('input',{id:'date',type:'date',value:draft.date ?? '',oninput:e=>{ draft.date=e.target.value; }})),
        x.expiry_required!==true && x.expiry_date ? el('label',{className:'ap-field'},el('input',{id:'none',type:'checkbox',checked:!!draft.none,onchange:e=>{ draft.none=e.target.checked; draw(); }}),t('ap.lot.hasNone')) : null,
        reasonField(),sites.length>1 ? field('paperSite',t('ap.lot.paperOf'),select('paperSite',sites,here,id=>{ draft.paperSite=id; delete draft.sheet; draw(); })) : null,
        here ? paper.fields('LOT_DATE',here) : null,until(),
        submit('ap.desk.ask',()=>{
          const reason=draft.reason?.trim(), next=draft.none ? null : draft.date;
          if (!draft.none && !next) return say('ap.make.expiryRule');
          if (next===x.expiry_date) return say('ap.no.lotSame');
          if (!reason) return say('ap.desk.reasonRule');
          if (!here) return say('ap.choose');
          if (!paper.ready('LOT_DATE',here)) return;
          if (!later('until')) return say('ap.desk.untilRule');
          void work(async()=>{
            const scope=await scopeOf('SITE',here);
            if (!scope) throw {sent:true,word:'ap.desk.noPlace'};
            const sheet_id=await paper.keep('LOT_DATE',here,scope);
            const input={lot_id:x.lot_id,...(x.expiry_date ? {current_expiry_date:x.expiry_date} : {}),...(next ? {expiry_date:next} : {}),reason,sheet_id};
            await send('request_lot_expiry',once(JSON.stringify([input,later('until')]),()=>({...input,valid_until:later('until')})));
            state.once={}; state.draft={site:draft.site,find:draft.find,lot:x.lot_id};
            await lots.load();
          });
        }),button('ap.back',()=>lots.show(x.lot_id)));
    }};

  // ------------------------------------------------------------------ B12, O23: the rule by which stock gets its price
  // Seven steps by at least four people. Everything a step sends comes from what the server listed; the server checks each person again.
  const RIGHTS={paper:['OpenEvidenceIntent','RegisterRuleDefinitionEvidence'],proof:['RecordEvidence'],ask:['RegisterRuleDefinition'],start:['RegisterRuleDefinition']};
  // The recipes have their own rule, on its own paper (K-209 (4)). It is offered where recipes are kept.
  const RULES={
    stock:{input:{},paper:{method:'MOVING_AVERAGE'},key:'stock-rule-',test:'stock.valuation.release',name:'ap.method.average',lead:'ap.method.lead',paperWhy:'ap.method.paperWhy',after:'ap.method.openingAfter',next:['OPENING','B12']},
    recipe:{input:{action_key:'PublishRecipeBOM'},paper:{},key:'recipe-rule-',test:'recipe.method.release',name:'ap.method.recipe',lead:'ap.method.recipeLead',paperWhy:'ap.method.recipePaperWhy',after:'ap.method.recipeAfter',next:['PRODUCTION','PB1']},
    change:{input:{action_key:'TransformLot'},paper:{},key:'change-rule-',test:'transform.method.release',name:'ap.method.change',lead:'ap.method.changeLead',paperWhy:'ap.method.changePaperWhy',after:'ap.method.changeAfter',next:['PRODUCTION','PB3'],op:'transformations'}};
  const method={
    async load() {
      const get=async name=>ruleStep((await ask('method_definitions',RULES[name].input)).rows,clock());
      state.rules ??= ['stock',...[['recipe','recipes'],['change','transformations']].filter(([,op])=>catalog.ops[op]?.outcome==='SUPPORTED').map(([id])=>id)];
      let name=state.rule ?? 'stock', now=await get(name);
      // It opens at the first rule that is not in force yet. A server that does not know a rule refuses the question, and the rule is not offered.
      if (!state.rule) for (const id of state.rules.slice(1)) {
        if (!now.rule) break;
        const other=await get(id).catch(error=>{ if ([400,422].includes(error?.failure?.failed)) return null; throw error; });
        if (!other) state.rules=state.rules.filter(x=>x!==id);
        else if (!other.rule) [name,now]=[id,other];
      }
      Object.assign(state,{rule:name,now});
      const needs=RIGHTS[state.now.step], own=state.now.step==='start' || state.now.step==='answer';
      state.may=!needs || !on('request_method_definition') || await mayDo(needs);
      // Only the person who asked can start the rule. Whoever may not read a list of own requests has asked for nothing.
      state.mine=own && catalog.ops.my_requests?.outcome==='SUPPORTED'
        ? (await ask('my_requests').catch(()=>({rows:[]}))).rows.some(x=>x?.kind==='MINE' && x.id===state.now.request.id) : false;
      state.ready=true;
    },
    view() {
      const {schema,paper,proof,last,yes,request,rule,lapsed,release,has:did,step}=state.now, kind=RULES[state.rule];
      const time=at=>stamp(at)+' · '+t('ap.dhaka'), server=ms=>new Date(clock()+ms).toISOString();
      const again=button('ap.again',()=>void work(()=>method.load()));
      const several=state.rules.length>1, head=[several ? field('which',t('ap.method.which'),select('which',state.rules.map(id=>[id,t(RULES[id].name)]),state.rule,id=>{ Object.assign(state,{rule:id || 'stock',draft:{},once:{},error:null}); void work(()=>method.load()); })) : null,
        el('p',{className:'ap-lead',text:t(kind.lead)}),several ? null : facts([['ap.method.rule',t(kind.name)]])];
      if (rule) return wrap(...head,el('p',{className:'ap-note ap-desk-done',role:'status',text:t(rule.state==='FUTURE'?'ap.method.future':'ap.method.inForce',{time:time(rule.valid_from)})}),
        el('p',{text:t(kind.after)}),kind.op && ctx.business && deskReady(catalog,kind.op) ? ctx.open({level:'b',business:ctx.business,hub:kind.next[0],screen:kind.next[1],op:kind.op},t('ap.read.'+kind.op))
          : r.level==='o' ? null : ctx.open({...r,hub:kind.next[0],screen:kind.next[1],op:undefined,record:undefined},t('ap.screen.'+kind.next[1])),turn(),again);
      const list=el('ol',{className:'ap-rows'},RULE_STEPS.map((name,i)=>el('li',{className:'ap-report-row','aria-current':name===step?'step':null},
        el('strong',{text:num(i+1)+' · '+t('ap.method.'+name)}),el('span',{text:t('ap.method.'+(did[name]?'done':name===step?'now':'later'))}))));
      if (step==='drift') return wrap(...head,el('p',{className:'ap-note',role:'alert',text:t('ap.method.drift')}),again);
      // One step. A refusal for want of the right says whose step it is; after any answer the page reads again where things stand.
      const act=run=>()=>void work(async()=>{
        try { await run(); state.once={}; state.draft={}; }
        catch (error) {
          if (error?.reply?.status===403) error.word='ap.method.notYours';
          if (error?.reply && error.reply.status<500) await method.load().catch(()=>{});
          throw error;
        }
        await method.load();
      });
      const card=(...body)=>el('div',{className:'ap-card'},el('strong',{text:t('ap.method.'+step)}),el('p',{text:t(step==='paper' ? kind.paperWhy : 'ap.method.'+step+'Why')}),body.flat());
      const names={action_key:schema.action_key,handler_key:schema.handler_key,schema_version:schema.schema_version};
      const mayNot=el('p',{className:'ap-note',text:t('ap.method.notYours')});
      const steps={
        paper:()=>card(submit('ap.method.paperNow',act(()=>handIn({target_key:'method_version_ref',version_key:schema.version_key,key:kind.key,about:t('ap.read.method_definitions')+' · '+t(kind.name)},
          {family_key:'method_version_ref',version_key:schema.version_key,...names,...kind.paper})))),
        proof:()=>!release ? card(el('p',{className:'ap-note',text:t('ap.method.noRelease')})) : card(facts([['ap.method.release',code(release.version_key)],['ws.field.created_at',time(release.created_at)]]),
          el('label',{className:'ap-field'},el('input',{type:'checkbox',checked:!!draft.seen,onchange:e=>{ draft.seen=e.target.checked; }}),t('ap.method.seen')),
          submit('ap.method.proofNow',()=>draft.seen ? act(()=>send('record_release_evidence',{release_id:release.id,environment:release.environment,artifact_id:paper.id,
            artifact_hash:paper.digest,test_key:kind.test,result:'PASS'}))() : say('ap.method.seenFirst'))),
        check:()=>{
          const answer=decision=>()=>{
            const reason=draft.reason?.trim();
            if (!reason) return say('ap.method.why');
            const input=once(decision+reason,()=>({registration_digest:proof.digest,decision,reason,valid_until:server(23*3600000)}));
            act(()=>send('review_capability_registration',input))();
          };
          return card(facts([['ap.method.release',release && code(release.version_key)],['ap.method.proof',t('ap.method.passed')+' · '+time(proof.created_at)]]),
            last ? el('p',{className:'ap-note',text:t(last.state==='REJECT'?'ap.method.saidNo':'ap.method.yesEnded',{time:time(last.valid_from)})}) : null,
            field('reason',t('ws.field.reason'),el('textarea',{id:'reason',required:true,maxlength:1000,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }})),
            submit('ap.method.yes',answer('APPROVE')),button('ap.method.no',answer('REJECT'),{disabled:offline()}));
        },
        list:()=>card(facts([['ap.method.check',time(yes.valid_from)],['ws.field.valid_until',time(yes.valid_to)]]),
          submit('ap.method.listNow',act(()=>send('register_capability',{...names,proof_id:proof.id,review_id:yes.id})))),
        ask:()=>card(lapsed ? el('p',{className:'ap-note',role:'note',text:t('ap.desk.askAgain')}) : null,until(),submit('ap.desk.ask',()=>{
          if (!later('until')) return say('ap.desk.untilRule');
          const input=once('ask',()=>({action_key:names.action_key,version_key:schema.version_key,schema_version:names.schema_version,artifact_id:paper.id,artifact_hash:paper.digest,
            intent_id:paper.intent_id,valid_until:later('until')}));
          act(()=>send('request_method_definition',input))();
        })),
        answer:()=>waiting({state:request.state,valid_until:request.valid_to,mine:state.mine}),
        start:()=>card(state.mine ? [el('p',{text:t(kind.after)}),
          submit('ap.method.startNow',act(()=>send('register_method_definition',once('start',()=>({approval_id:request.approval_id,effective_from:server(20000)})))))]
          : el('p',{className:'ap-note',text:t('ap.desk.askerFinishes')}))
      };
      return wrap(...head,list,state.may || step==='start' && !state.mine ? steps[step]() : card(mayNot),turn(),again);
    }};

  // ------------------------------------------------------------------ O23: which accounts the books have, and how a new one comes in (K-189 (2), K-196)
  // A list is never changed: the next version holds all of the one before and what is new. Another person reads it and agrees; who asked starts it.
  const chart={
    async load() {
      const rows=lists(await ask('charts'),'rows').rows, now=chartNow(rows,clock(),state.draft.key), of=async x=>{
        const accounts=x && (await ask('charts',{artifact_id:x.artifact_id})).rows.find(y=>y.kind===x.kind && y.id===x.id)?.accounts;
        if (x && !Array.isArray(accounts)) throw Error();      // no list is begun from one that cannot be read
        return purposes(x,accounts) ?? null;
      };
      const books=now.last?.state==='CURRENT' && catalog.ops.b04_books?.outcome==='SUPPORTED'
        ? await ask('b04_books').catch(error=>{ if (error?.failure?.failed===403) return null; throw error; }) : null;
      Object.assign(state,{now,companies:books ? chartBooks(lists(books,'rows').rows,now.last) : [],
        mayGive:!!books && ['b04_request_chart_approval','b04_publish_chart_of_accounts'].every(x=>catalog.ops[x]?.outcome==='SUPPORTED') && await mayDo(['PublishChartOfAccounts']),known:await of(now.last),written:await of(now.asked ?? now.paper),
        may:on('request_chart_definition') && ['open_evidence_intent','register_rule_definition_evidence','register_chart_definition'].every(x=>catalog.ops[x]?.outcome==='SUPPORTED')
          && await mayDo(['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RegisterRuleDefinition']),ready:true});
    },
    act:run=>void work(async()=>{
      try { await run(); state.once={}; }
      catch (error) {
        if (error?.reply?.status===403) error.word='ap.method.notYours';
        // The paper may be in although the question was refused. The page then goes on from there.
        const paper=state.now.paper?.artifact_id;
        if (error?.reply && error.reply.status<500) await chart.load().catch(()=>{});
        if (state.now.paper && state.now.paper.artifact_id!==paper) delete state.draft.lines;
        throw error;
      }
      state.draft={key:draft.key,saved:draft.saved,give:draft.give};
      await chart.load();
    }),
    // One company takes the list into its books. Another person reads the list and agrees first.
    give(c) {
      const {last}=state.now, back=button('ap.back',()=>{ state.draft={key:draft.key}; state.error=null; draw(); }), {asked}=c;
      const head=[el('h3',{className:'ap-h',text:publicName(c.label)}),facts([['ap.chart.list',t('ap.chart.version',{n:code(String(versionNo(last)))})],['ws.field.effective_from',asked ? ctx.day(asked.effective_from) : '']])];
      if (c.taken) return wrap(el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.chart.taken')}),...head,el('p',{text:t('ap.chart.nameNext')}),
        deskReady(catalog,'account_names') ? ctx.open({...r,op:'account_names',record:undefined},t('ap.read.account_names')) : null,back);
      if (asked) return wrap(...head,waiting({state:asked.state,mine:asked.mine},[(asked.state==='APPROVED' && asked.mine ? button : submit)('ap.desk.checkApproval',()=>void work(()=>chart.load())),
        asked.state!=='APPROVED' ? null : !asked.mine || !state.mayGive ? el('p',{className:'ap-note',text:t('ap.desk.askerFinishes')}) : submit('ap.chart.takeNow',()=>chart.act(()=>
          send('b04_publish_chart_of_accounts',{entity_id:c.id,revision:c.revision,account_definition_ref:last.id,effective_from:asked.effective_from,review_id:asked.review_id})))].filter(Boolean)),back);
      return wrap(...head,c.lapsed ? el('p',{className:'ap-note',role:'note',text:t('ap.desk.askAgain')}) : null,el('p',{className:'ap-lead',text:t('ap.chart.giveWhy')}),
        field('day',t('ws.field.effective_from'),el('input',{id:'day',type:'date',required:true,value:draft.day ??= wall(clock()).slice(0,10),oninput:e=>{ draft.day=e.target.value; }})),reasonField(),until(),
        submit('ap.desk.ask',()=>{
          const reason=draft.reason?.trim(), end=later('until');
          if (!draft.day) return say('ap.chart.dayRule');
          if (!reason) return say('ap.desk.reasonRule');
          if (!end) return say('ap.desk.untilRule');
          chart.act(()=>send('b04_request_chart_approval',once('give'+JSON.stringify([c.id,draft.day,reason,end]),()=>({entity_id:c.id,revision:c.revision,account_definition_ref:last.id,effective_from:draft.day,reason,valid_until:end}))));
        }),back);
    },
    async request(paper,valid_until) {
      await send('request_chart_definition',once('ask'+paper.artifact_id+valid_until,()=>({chart_key:paper.chart_key,version_key:paper.version_key,artifact_id:paper.artifact_id,artifact_hash:paper.digest,
        intent_id:paper.intent_id,valid_until})));
    },
    view() {
      const {now,known,written,may}=state, {last}=now, rows=(accounts,before)=>chartRows(ctx,accounts,before);
      const head=[now.keys.length>1 ? field('which',t('ap.chart.which'),select('which',now.keys.map(x=>[x,code(x)]),now.key,key=>{ state.draft={key:key || now.key}; void work(()=>chart.load()); })) : null,
        draft.saved ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.chart.saved',{time:stamp(draft.saved)+' · '+t('ap.dhaka')})}) : null,
        el('p',{className:'ap-lead',text:t(last ? 'ap.chart.lead' : 'ap.chart.first')})];
      const today=last ? [el('details',{className:'ap-more',open:now.step==='write' && !draft.lines},el('summary',{text:t('ap.chart.today',{n:num(known.length),v:code(String(versionNo(last)))})}),rows(known)),
        // A version counts for a company from the day its books take it.
        now.step==='write' && !draft.lines && state.companies.length ? el('section',{className:'ap-card'},el('strong',{text:t('ap.chart.books')}),state.companies.every(c=>c.taken) ? null : el('p',{text:t('ap.chart.next')}),
          el('ul',{className:'ap-rows'},state.companies.map(c=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:publicName(c.label)}),el('small',{className:'ap-card-note',text:t(c.taken ? 'ap.chart.taken' : c.asked ? 'ap.chart.waits' : 'ap.chart.notYet')})),
            c.taken || !state.mayGive && !c.asked ? null : button(c.asked ? 'ap.chart.look' : 'ap.chart.give',()=>{ state.draft={key:draft.key,give:c.id}; state.error=null; draw(); },{'aria-label':t(c.asked ? 'ap.chart.look' : 'ap.chart.give')+' · '+publicName(c.label)}))))) : null] : null;
      const company=draft.give && state.companies.find(c=>c.id===draft.give);
      if (company) return chart.give(company);
      if (now.asked && (now.step==='start' || now.step==='answer')) {
        const {asked}=now, look=(now.step==='start' && asked.mine ? button : submit)('ap.desk.checkApproval',()=>void work(()=>chart.load()));
        return wrap(...head,waiting({state:asked.state,valid_until:asked.valid_to,mine:asked.mine},[look,now.step!=='start' ? null : !asked.mine || !may ? el('p',{className:'ap-note',text:t('ap.desk.askerFinishes')})
          : submit('ap.chart.startNow',()=>chart.act(async()=>{
            const input=once('start',()=>({approval_id:asked.approval_id,effective_from:new Date(clock()+20000).toISOString()}));
            await send('register_chart_definition',input);
            draft.saved=input.effective_from;
          }))].filter(Boolean)),el('h3',{className:'ap-h',text:t('ap.chart.asked')}),rows(written,known ?? undefined),today);
      }
      if (!may) return wrap(...head,today,el('p',{className:'ap-note',text:t('ap.method.notYours')}),again());
      const why=now.before==='ASK_AGAIN' ? 'ap.desk.askAgain' : ['REJECTED','RETURNED'].includes(now.before) ? 'ap.chart.refused' : null, told=why && el('p',{className:'ap-note',role:'note',text:t(why)});
      const old=known ?? [], begin=lines=>{ state.draft={key:draft.key,lines}; state.error=null; draw(); };
      if (now.step==='ask' && !draft.lines) return wrap(...head,told,el('h3',{className:'ap-h',text:t('ap.chart.paper')}),rows(written,known ?? undefined),until(),
        submit('ap.desk.ask',()=>{ const end=later('until'); if (!end) return say('ap.desk.untilRule'); chart.act(()=>chart.request(now.paper,end)); }),
        button('ap.chart.rewrite',()=>begin(written.filter(x=>!old.some(y=>y.account_code===x.account_code)).map(x=>({kind:x.account_kind,number:x.account_code,parent:x.parent_code,currency:x.currency,purpose:x.purpose})))),today);
      if (last && !draft.lines) return wrap(...head,told,today,(state.mayGive && state.companies.some(c=>!c.taken) ? button : submit)('ap.chart.add',()=>begin([{}])),again());
      const lines=draft.lines ??= [{}], added=()=>lines.map(x=>({account_code:x.number ?? '',account_kind:x.kind,currency:x.currency ?? null,parent_code:x.parent ?? null,purpose:x.purpose?.trim().replace(/\s+/g,' ')}));
      return wrap(...head,told,lines.map((x,i)=>el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ap.chart.newOne',{n:num(i+1)})}),
          field('kind-'+i,t('ap.chart.kind'),select('kind-'+i,ACCOUNT_KINDS.map(k=>[k,t('ws.value.'+k)]),x.kind,kind=>{
            // The number is worked out, and free to change.
            if (!x.number || x.number===x.offered) x.number=x.offered=kind ? nextNumber(kind,[...old,...added().filter((_,j)=>j!==i)]) : '';
            Object.assign(x,{kind,parent:null}); draw(); })),
          field('purpose-'+i,t('ap.chart.purpose'),el('input',{id:'purpose-'+i,required:true,maxlength:60,value:x.purpose ?? '',oninput:e=>{ x.purpose=e.target.value; }}),t('ap.chart.purposeWhy')),
          field('number-'+i,t('ap.chart.number'),numeric('number-'+i,x.number,value=>{ x.number=value; }),t('ap.chart.numberWhy')),
          lines.length>1 ? el('button',{type:'button',className:'ap-line-remove',text:t('ap.chart.drop'),onclick:()=>{ lines.splice(i,1); draw(); }}) : null)),
        button('ap.chart.more',()=>{ lines.push({}); draw(); }),until(),
        submit('ap.desk.ask',()=>{
          const accounts=added(), end=later('until');
          if (accounts.some(x=>!ACCOUNT_KINDS.includes(x.account_kind))) return say('ap.chart.kindRule');
          if (accounts.some(x=>!x.purpose)) return say('ap.chart.purposeRule');
          if (accounts.some(x=>!validNoteNumber(x.account_code))) return say('ap.chart.numberRule');
          const all=[...old,...accounts], twice=all.find((x,i)=>all.some((y,j)=>j>i && y.account_code===x.account_code));
          if (twice) return say('ap.chart.twice',{n:accountText(twice)});
          if (all.length>500) return say('ap.chart.tooMany');
          const about=purposeText([...accounts,...old]);
          if (accounts.some(x=>!about.split('\n').includes(x.account_code+': '+x.purpose))) return say('ap.chart.purposeLong');
          if (!end) return say('ap.desk.untilRule');
          chart.act(async()=>{
            const hash=await handIn({target_key:'account_definition_ref',version_key:now.version,key:'accounts-',about},
              {schema_version:'b04.chart_of_accounts.r1',chart_key:now.key,scope_id:ws.scope_id,accounts:all.map(({account_code,account_kind,currency,parent_code})=>({account_code,account_kind,currency,parent_code}))});
            const paper=(await ask('charts')).rows.find(x=>x.kind==='PAPER' && x.digest===hash && x.state==='READY');
            if (!paper) throw {sent:true,word:'ap.chart.notTaken'};
            await chart.request(paper,end);
          });
        }),last || now.paper ? button('ap.back',()=>begin(undefined)) : null,today);
    }};

  // ------------------------------------------------------------------ B41, S13: a shop's running cost, from its voucher to the books (K-139, K-167)
  // The voucher, the approval and the expense say the same thing. So the page keeps what the server gives back and sends it on as it is.
  const cost={
    async load() {
      await companyOrSite('operating_expenses');
      state.choices=null;
      if (!state.book) return;
      lists(state.book,'rows','vouchers','requests');
      if (state.draft.request) state.request=[...state.book.requests,...state.book.take_backs ?? [],...state.book.moves_asked ?? []].find(x=>x.request_id===state.draft.request) ?? {state:'CLOSED'};   // the server lists open ones only
      const site=state.draft.fresh && state.site;
      if (!site) return;
      // What a voucher may name is listed at the shop.
      const scope=state.wide ? await scopeOf('SITE',site) : state.scope;
      state.choices=scope ? lists((state.wide ? await ask('operating_expenses',{},scope) : state.book).choices,'missing_roles','accounts','drawers','bank_accounts','bank_documents','parties') : null;
      state.siteScope=scope;
    },
    async more() {
      const body=lists(await ask('operating_expenses',{after_expense_id:state.book.next_after},state.scope),'rows');
      state.book={...state.book,rows:[...state.book.rows,...body.rows],next_after:body.next_after};
    },
    shop:x=>publicName(x.site_label),
    till:x=>x ? [publicName(x.site_label),t('ap.cost.openedAt',{time:stamp(x.opened_at)})].filter(Boolean).join(' · ') : '',
    about:(x,q=x.expense)=>facts([['ap.site',cost.shop(x)],['ap.cost.what',publicName(q.description)],['ap.cost.amount',money(q.amount,q.currency)],['ap.cost.account',accountText(x)],
      ['ap.cost.from',t('ap.cost.from.'+q.paid_from)],['ap.cost.drawerIs',cost.till(x.drawer)],['ap.cost.party',publicName(x.party_label)],['ap.desk.bankFrom',code(x.account_alias)],['ap.desk.bankRef',code(q.external_ref)],
      ['ap.desk.due',q.due_date ? ctx.day(q.due_date) : ''],['ap.cost.at',stamp(q.actual_at)+' · '+t('ap.dhaka')]]),
    line:(x,q=x.expense)=>[el('strong',{text:publicName(q.description) || t('ap.cost.voucher')}),' · ',money(q.amount,q.currency),
      el('small',{className:'ap-card-note',text:[cost.shop(x),t('ap.cost.from.'+q.paid_from),stamp(q.actual_at)].filter(Boolean).join(' · ')})],
    home:()=>button('ap.back',()=>{ state.draft={site:draft.site}; Object.assign(state,{request:null,error:null}); void work(()=>cost.load()); }),
    // The approval is asked for the whole company, with exactly what the voucher says.
    ask(voucher) {
      return [until(),submit('ap.desk.ask',()=>{
        if (!later('until')) return say('ap.desk.untilRule');
        const body=once(voucher.expense.voucher_id+later('until'),()=>({...voucher.expense,valid_until:later('until')}));
        void work(async()=>{
          try { draft.request=(await send('request_operating_expense_approval',body)).approval_request_id; }
          catch (error) { if (error?.reply?.status===403) error.word='ap.cost.askWho'; throw error; }
          Object.assign(draft,{asked:voucher.expense,about:voucher});
          state.once={};
          await cost.load();
        });
      })];
    },
    // The cost an entry is about, from the list, or from the request when the list does not reach that far.
    which:(row,x)=>row ? cost.about(row,row) : facts([['ap.site',cost.shop(x)],['ap.cost.what',publicName(x.description)],['ap.cost.amount',money(x.amount,x.currency)],
      ['ap.cost.account',accountText(x.from_account_code ? {account_code:x.from_account_code,account_names:x.from_account_names} : x)]]),
    paper:x=>[code(x.external_ref),stamp(x.came_back_at ?? x.actual_at)].filter(Boolean).join(' · '),
    // One line, as the server wants it.
    reason:()=>field('reason',t('ws.field.reason'),el('input',{id:'reason',required:true,maxlength:200,value:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }})),
    // Asks other people, with the reason and the end the person gave. check() names what is missing before that.
    askFor:(op,check,make)=>submit('ap.desk.ask',()=>{
      const reason=draft.reason?.trim(), missing=check();
      if (missing) return say(missing);
      if (!reason) return say('ap.desk.reasonRule');
      if (!later('until')) return say('ap.desk.untilRule');
      const said={...make(),reason,valid_until:later('until')};
      void work(async()=>{
        draft.request=(await send(op,once(op+JSON.stringify(said),()=>said))).approval_request_id;
        state.once={};
        await cost.load();
      });
    }),
    // A cost that was written wrongly: taken back whole, with a reason and another person's approval. The right one is a new voucher (K-167 (8)).
    back(id) {
      const row=state.book.rows.find(x=>x.expense_id===id), request=draft.request ? state.request : null, lost=useless(request), home=cost.home(), take=row?.take_back;
      // An approval that is of no use any more leaves its reason, not its drawer.
      if (lost) draft.reason ??= request.reason;
      const card=el('section',{className:'ap-card'},el('strong',{text:t('ap.read.b04_reverse_operating_expense')}),cost.which(row,request),
        request?.reason && !lost ? facts([['ap.cost.backTo',cost.till(request.drawer)],['ap.cost.returnPaper',request.bank_return ? cost.paper(request.bank_return) : ''],['ws.field.reason',request.reason]]) : null);
      if (state.done || row?.taken_back) return done('ap.desk.undone',state.done,card,fresh('ap.read.operating_expenses'));
      const open=!!request && openRequest(request), pick=take?.drawers ?? [], papers=take?.bank_returns ?? [], why=BACK_WHY[take?.why_not];
      if (open && !lost) return wrap(card,waiting(request,[button('ap.desk.checkApproval',()=>void work(()=>cost.load())),submit('ap.desk.undoNow',()=>void work(async()=>{
        state.done=await send('b04_reverse_operating_expense',{expense_id:id,reason:request.reason,...(request.custodian_id ? {custodian_id:request.custodian_id} : {}),
          ...(request.bank_evidence_id ? {bank_evidence_id:request.bank_evidence_id} : {})},state.scope);
      }))]),home,el('small',{text:t('ap.desk.sameRequest')}));
      const note=lost ? el('p',{className:'ap-note',role:'note',text:t(lost)}) : request ? waiting(request) : null, may=state.wide && on('request_expense_reversal_approval');
      if (take?.why_not==='BANK_DOCUMENT' && may && uuid.test(take.entity_scope_id) && on('register_bank_return_advice')) return wrap(card,note,...cost.cameBack(row),home);
      if (why) return wrap(card,lost===why ? null : note,el('p',{className:'ap-note',role:'note',text:t(why)}),
        // It goes back to its first account before it can be taken back.
        why==='ap.no.backMoved' && row.move && !row.move.why_not && state.wide && on('request_expense_move_approval') ? submit('ap.cost.moveBack',()=>cost.toMove(row,true)) : null,home);
      if (!take || !may) return wrap(card,note,home);
      if (pick.length===1) draft.till=pick[0].custodian_id;
      if (papers.length===1) draft.paper=papers[0].bank_evidence_id;
      return wrap(card,draft.kept ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.cost.returnKept')}) : null,note,el('p',{className:'ap-lead',text:t('ap.desk.undoWhy')}),
        pick.length>1 ? field('till',t('ap.cost.backTo'),select('till',pick.map(x=>[x.custodian_id,cost.till(x)]),draft.till,x=>{ draft.till=x; }))
          : pick.length ? facts([['ap.cost.backTo',cost.till(pick[0])]]) : null,
        papers.length>1 ? field('paper',t('ap.cost.returnPaper'),select('paper',papers.map(x=>[x.bank_evidence_id,cost.paper(x)]),draft.paper,x=>{ draft.paper=x; }))
          : papers.length ? facts([['ap.cost.returnPaper',cost.paper(papers[0])]]) : null,
        cost.reason(),until(),
        cost.askFor('request_expense_reversal_approval',()=>pick.length && !pick.some(x=>x.custodian_id===draft.till) ? 'ap.cost.drawerRule' : papers.length && !papers.some(x=>x.bank_evidence_id===draft.paper) ? 'ap.cost.paperRule' : null,
          ()=>({expense_id:id,...(pick.length ? {custodian_id:draft.till} : {}),...(papers.length ? {bank_evidence_id:draft.paper} : {})})),home);
    },
    // The bank paid it, so the bank says when the money came back (K-199). The account and the sum are those of the cost: only the whole of it can come back here.
    cameBack(row) {
      const since=(row.moves ?? []).reduce((last,x)=>Date.parse(x.at)>Date.parse(last) ? x.at : last,row.actual_at);
      return [el('p',{className:'ap-lead',text:t('ap.cost.returnLead')}),facts([['ap.cost.cameBack',money(row.amount,row.currency)],['ap.cost.returnTo',code(row.account_alias)]]),
        field('ref',t('ap.desk.bankRef'),el('input',{id:'ref',type:'text',maxlength:160,autocomplete:'off',value:draft.ref ?? '',oninput:e=>{ draft.ref=latinDigits(e.target.value.trim()); }}),t('ap.desk.refRule')),
        field('came',t('ap.cost.cameAt')+' · '+t('ap.dhaka'),moment('came',0)),
        submit('ap.cost.keepReturn',()=>{
          const at=instantOf('came');
          if (!draft.ref || /\s/.test(draft.ref)) return say('ap.desk.refRule');
          if (!at || Date.parse(at)>clock()) return say('ap.no.future');
          if (Date.parse(at)<Date.parse(row.actual_at)) return say('ap.cost.cameEarly');
          if (Date.parse(at)<Date.parse(since)) return say('ap.no.backBefore');
          const known={bank_account_id:row.take_back.bank_account_id,external_ref:draft.ref,amount:row.amount,currency:row.currency,actual_at:at};
          void work(async()=>{
            draft.paper=await keepAdvice(once('return'+JSON.stringify(known),()=>({})),known,row.take_back.entity_scope_id,'open_bank_return_advice','register_bank_return_advice');
            draft.kept=true;
            state.once={};
            await cost.load();
          });
        })];
    },
    // The cost is right and only stands on the wrong account: it goes to another one, whole. No money moves (C-326).
    toMove(row,first) {
      const start=first ? state.book.accounts?.find(x=>x.entity_id===row.entity_id && x.account_code===row.moves?.[0]?.from_account_code)?.expense_account_id : undefined;
      state.draft={site:draft.site,move:row.expense_id,to:start};
      Object.assign(state,{request:null,error:null});
      draw();
    },
    move(id) {
      const row=state.book.rows.find(x=>x.expense_id===id), request=draft.request ? state.request : null, lost=useless(request), home=cost.home();
      if (lost) draft.reason ??= request.reason;
      const card=el('section',{className:'ap-card'},el('strong',{text:t('ap.read.b04_reclassify_operating_expense')}),cost.which(row,request),
        request?.reason && !lost ? facts([['ap.cost.moveTo',accountText({account_code:request.to_account_code,account_names:request.to_account_names})],['ws.field.reason',request.reason]]) : null);
      if (state.done) return done('ap.cost.moved',state.done,card,fresh('ap.read.operating_expenses'));
      if (request && openRequest(request) && !lost) return wrap(card,waiting(request,[button('ap.desk.checkApproval',()=>void work(()=>cost.load())),submit('ap.cost.moveNow',()=>void work(async()=>{
        state.done=await send('b04_reclassify_operating_expense',{expense_id:id,expense_account_id:request.expense_account_id,reason:request.reason},state.scope);
      }))]),home,el('small',{text:t('ap.desk.sameRequest')}));
      const note=lost ? el('p',{className:'ap-note',role:'note',text:t(lost)}) : request ? waiting(request) : null, why=BACK_WHY[row?.move?.why_not];
      if (why) return wrap(card,lost===why ? null : note,el('p',{className:'ap-note',role:'note',text:t(why)}),home);
      if (!row?.move || !state.wide || !on('request_expense_move_approval')) return wrap(card,note,home);
      const pick=(state.book.accounts ?? []).filter(x=>x.entity_id===row.entity_id && x.expense_account_id!==row.expense_account_id && (!x.currency || x.currency===row.currency));
      if (!pick.length) return wrap(card,note,el('p',{className:'ap-note',text:t('ap.cost.noOther')}),home);
      return wrap(card,note,el('p',{className:'ap-lead',text:t('ap.cost.moveWhy')}),
        field('to',t('ap.cost.moveTo'),select('to',pick.map(x=>[x.expense_account_id,accountText(x)]),draft.to,x=>{ draft.to=x; })),cost.reason(),until(),
        cost.askFor('request_expense_move_approval',()=>pick.some(x=>x.expense_account_id===draft.to) ? null : 'ap.cost.accountRule',()=>({expense_id:id,expense_account_id:draft.to})),home);
    },
    view() {
      const siteField=()=>r.site || !ctx.sites.length ? null : field('site',t('ap.site'),select('site',ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')]),state.site,
        id=>{ state.draft={site:id,...(draft.fresh ? {fresh:true,what:draft.what,amount:draft.amount} : {})}; void work(()=>cost.load()); }));
      if (draft.back && state.book) return cost.back(draft.back);
      if (draft.move && state.book) return cost.move(draft.move);
      if (state.done) return done('ap.cost.saved',state.done,fresh('ap.read.operating_expenses'));
      if (!state.book) return wrap(ctx.sites.length ? siteField() : t('ap.sitesNone'),state.site ? el('p',{className:'ap-note',text:t('ap.desk.noPlace')}) : null,again());

      if (draft.asked) {
        const request=state.request, lost=useless(request), back=cost.home();
        const closed=!!request && !openRequest(request);
        return wrap(el('section',{className:'ap-card'},cost.about(draft.about,draft.asked)),
          lost ? el('p',{className:'ap-note',role:'note',text:t(lost)})
            : waiting(request,[button('ap.desk.checkApproval',()=>void work(()=>cost.load())),submit('ap.cost.save',()=>void work(async()=>{
              // Asking is a right for the whole company, the books of a shop want the right at that shop too.
              try { state.done=await send('b04_record_operating_expense',draft.asked,state.scope); }
              catch (error) { if (error?.reply?.status===403) error.word='ap.cost.saveWho'; throw error; }
              state.draft={site:draft.site};
            }))]),
          (lost || closed) && state.wide && on('request_operating_expense_approval') ? cost.ask({...draft.about,expense:draft.asked}) : null,back,
          el('small',{text:t('ap.desk.sameRequest')}));
      }

      const here=x=>r.site ? x===r.site : !r.business || ctx.sites.some(s=>s.id===x);
      const voucher=draft.voucher && state.book.vouchers.find(x=>x.voucher_id===draft.voucher);
      if (voucher) return wrap(draft.kept ? el('p',{className:'ap-note ap-desk-done',role:'status',text:t('ap.cost.voucherSaved')}) : null,
        el('section',{className:'ap-card'},cost.about(voucher)),
        state.wide && on('request_operating_expense_approval') ? [el('p',{className:'ap-lead',text:t('ap.cost.askWhy')}),...cost.ask(voucher)] : el('p',{className:'ap-note',text:t('ap.cost.askWho')}),cost.home());

      if (draft.fresh) return cost.fresh(siteField());

      const all=openRequests(state.book.requests,'expense').filter(x=>here(x.expense.site_id)), lost=x=>x.vote_not_counted===true || lapsed(x), taken=new Set(all.filter(x=>!lost(x)).map(x=>x.expense.voucher_id));
      // An approval that does not count leaves its voucher open, and goes from the list once somebody asked again.
      const asked=all.filter(x=>!lost(x) || !taken.has(x.expense.voucher_id));
      const [backs,moves]=[state.book.take_backs,state.book.moves_asked].map(x=>openRequests(x,'expense_id').filter(x=>uuid.test(x.expense_id))), wanted=new Set([...backs,...moves].filter(x=>!useless(x)).map(x=>x.expense_id));
      const open=state.book.vouchers.filter(x=>here(x.expense.site_id) && !taken.has(x.voucher_id)), rows=state.book.rows.filter(x=>here(x.site_id));
      return wrap(state.wide ? null : siteField(),el('p',{className:'ap-lead',text:t('ap.cost.lead')}),
        on('register_expense_voucher') ? submit('ap.cost.new',()=>{ state.draft={fresh:true,site:draft.site}; void work(()=>cost.load()); }) : null,
        askedCards('ap.cost.asked',asked,cost.line,x=>{
          state.draft={site:draft.site,asked:x.expense,about:x,request:x.request_id};
          Object.assign(state,{request:x,error:null});
          draw();
        }),
        askedCards('ap.read.b04_reverse_operating_expense',backs,x=>[el('strong',{text:publicName(x.description)}),' · ',money(x.amount,x.currency),
          el('small',{className:'ap-card-note',text:[cost.shop(x),x.reason].filter(Boolean).join(' · ')})],x=>{
            state.draft={site:draft.site,back:x.expense_id,request:x.request_id};
            Object.assign(state,{request:x,error:null});
            draw();
          }),
        askedCards('ap.read.b04_reclassify_operating_expense',moves,x=>[el('strong',{text:publicName(x.description)}),' · ',money(x.amount,x.currency),el('small',{className:'ap-card-note',
          text:[cost.shop(x),accountText({account_code:x.from_account_code,account_names:x.from_account_names})+' → '+accountText({account_code:x.to_account_code,account_names:x.to_account_names}),x.reason].filter(Boolean).join(' · ')})],x=>{
            state.draft={site:draft.site,move:x.expense_id,request:x.request_id};
            Object.assign(state,{request:x,error:null});
            draw();
          }),
        open.length ? [el('h3',{className:'ap-h',text:t('ap.cost.vouchers')}),el('ul',{className:'ap-cards'},open.map(x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',
          onclick:()=>{ state.draft={site:draft.site,voucher:x.voucher_id}; draw(); }},el('span',{className:'ap-row-name'},cost.line(x))))))] : null,
        state.book.more_vouchers===true ? el('p',{className:'ap-note',text:t('ap.desk.newestOnly')}) : null,
        rows.length ? [el('h3',{className:'ap-h',text:t('ap.cost.recorded')}),el('ul',{className:'ap-rows'},rows.map(x=>el('li',{className:'ap-report-row'},
          el('div',{},el('strong',{text:publicName(x.description)}),el('small',{className:'ap-card-note',text:[cost.shop(x),x.site_closed ? t('ap.cost.shopClosed') : '',x.paid_from==='PAYABLE' ? '' : t('ap.cost.from.'+x.paid_from),accountText(x),publicName(x.party_label),stamp(x.actual_at)].filter(Boolean).join(' · ')}),
            (x.moves ?? []).map(m=>el('small',{className:'ap-card-note',text:[t('ap.cost.wasOn')+' '+accountText({account_code:m.from_account_code,account_names:m.from_account_names}),stamp(m.at),m.reason].filter(Boolean).join(' · ')}))),
          // Taken back is not paid, though nothing is open on it any more. The sum is struck out, with the day and the reason.
          x.taken_back ? el('div',{className:'ap-balances ap-not-in-stock'},el('span',{className:'ap-chip',text:t('ap.desk.undone')}),el('s',{text:money(x.amount,x.currency)}),
            el('small',{className:'ap-card-note',text:[stamp(x.taken_back.at),x.taken_back.reason].filter(Boolean).join(' · ')}))
          : el('div',{className:'ap-balances'},el('strong',{text:money(x.amount,x.currency)}),x.open===undefined ? null : el('span',{text:whole(x.open) ? t('ap.desk.open')+' '+money(x.open,x.currency) : t('ap.desk.state.CLEARED')}),
            x.move && !x.move.why_not && !wanted.has(x.expense_id) && state.wide && on('request_expense_move_approval') ? button('ap.cost.moveIt',()=>cost.toMove(x)) : null,
            x.take_back && !wanted.has(x.expense_id) && state.wide && on('request_expense_reversal_approval')
              ? button('ap.desk.undo',()=>{ state.draft={site:draft.site,back:x.expense_id}; Object.assign(state,{request:null,error:null}); draw(); }) : null))))]
          : !asked.length && !open.length ? el('p',{text:t('ap.cost.none')}) : null,
        // Money that came back and has no cost yet. One whose sum fits none is seen only here.
        state.book.bank_returns?.length ? [el('h3',{className:'ap-h',text:t('ap.cost.returns')}),el('ul',{className:'ap-rows'},state.book.bank_returns.map(x=>el('li',{className:'ap-report-row'},
          el('div',{},el('strong',{text:code(x.external_ref)}),el('small',{className:'ap-card-note',text:[code(x.account_alias),stamp(x.actual_at)].filter(Boolean).join(' · ')})),
          el('div',{className:'ap-balances'},el('strong',{text:money(x.amount,x.currency)})))))] : null,
        state.book.next_after ? button('ap.desk.more',()=>void work(cost.more)) : null,again());
    },
    // A new voucher: what for, how much, from where. Only what the shop has is offered.
    fresh(siteField) {
      const pick=state.choices, back=cost.home(), head=[el('h3',{className:'ap-h',text:t('ap.cost.new')}),siteField];
      if (!state.site) return wrap(...head,back);
      if (!pick) return wrap(...head,el('p',{className:'ap-note',text:t('ap.desk.noPlace')}),back);
      if (!pick.accounts.length) return wrap(...head,el('p',{className:'ap-note',text:t('ap.cost.noAccount')}),toChart(),back);
      const from=draft.from, bankDoc=from==='BANK' ? pick.bank_documents.find(x=>x.bank_evidence_id===draft.doc) : null;
      const entity=ctx.entity ?? (ctx.entities.length===1 ? ctx.entities[0].id : null), newDoc=from==='BANK' && !!pick.bank_accounts.length && !!entity;
      // Why a source cannot be used now, said where it is chosen.
      const missing=from==='CASH' && !pick.drawers.length ? 'ap.cost.noDrawer' : from==='BANK' && !pick.bank_accounts.length ? 'ap.desk.noBank'
        : from==='PAYABLE' && pick.missing_roles.includes('SUPPLIER_PAYABLE') || from==='OWNER' && pick.missing_roles.includes('OWNER_SUSPENSE') ? 'ap.cost.noRole'
        : from==='PAYABLE' && !pick.parties.length ? 'ap.cost.noParty' : null;
      if (from==='CASH' && pick.drawers.length===1) draft.drawer=pick.drawers[0].custodian_id;
      const party=from==='PAYABLE' || pick.parties.length ? field('party',t(from==='PAYABLE' ? 'ap.cost.owedTo' : 'ap.cost.party'),el('select',{id:'party',onchange:e=>{ draft.party=e.target.value; }},
        el('option',{value:'',text:t(from==='PAYABLE' ? 'ap.choose' : 'ap.cost.partyNone')}),pick.parties.map(x=>el('option',{value:x.party_id,text:displayName(x.party_label,'ap.cost.party'),selected:draft.party===x.party_id})))) : null;
      const amount=()=>field('amount',t(from==='BANK' ? 'ap.desk.paidAmount' : 'ap.cost.amount')+' · '+taka(pick.currency),numeric('amount',draft.amount,value=>{ draft.amount=value; }));
      const source=missing ? el('p',{className:'ap-note'},t(missing),' ',missing==='ap.cost.noRole' && deskReady(catalog,'account_roles') ? ctx.open({...r,op:'account_roles',record:undefined},t('ap.read.account_roles'))
        : missing==='ap.cost.noDrawer' && deskReady(catalog,'b04_manage_cash_shift') ? ctx.open({level:'s',business:r.business,site:state.site,hub:'MONEY',screen:'S13',op:'b04_manage_cash_shift'},t('ap.read.b04_manage_cash_shift')) : null)
        : from==='CASH' ? pick.drawers.length>1 ? field('drawer',t('ap.cost.whose'),select('drawer',pick.drawers.map(x=>[x.custodian_id,t(x.mine ? 'ap.cost.myDrawer' : 'ap.cost.aDrawer')+' · '+t('ap.cost.openedAt',{time:stamp(x.opened_at)})]),draft.drawer,id=>{ draft.drawer=id; }))
          : el('p',{className:'ap-card-note',text:t(pick.drawers[0].mine ? 'ap.cost.myDrawer' : 'ap.cost.aDrawer')+' · '+t('ap.cost.openedAt',{time:stamp(pick.drawers[0].opened_at)})})
        : from==='BANK' ? [pick.bank_documents.length || !newDoc ? field('doc',t('ap.desk.bankPaper'),el('select',{id:'doc',onchange:e=>{ draft.doc=e.target.value; draw(); }},el('option',{value:'',text:t(newDoc ? 'ap.desk.newPaper' : 'ap.choose'),selected:!bankDoc}),
            pick.bank_documents.map(x=>el('option',{value:x.bank_evidence_id,text:[code(x.external_ref),money(x.amount,x.currency),stamp(x.actual_at)].join(' · '),selected:x===bankDoc})))) : null,
          bankDoc || !newDoc ? null : [field('bank',t('ap.desk.bankFrom'),select('bank',pick.bank_accounts.map(x=>[x.bank_account_id,bankName(x)]),draft.bank,id=>{ draft.bank=id; })),
            field('bankRef',t('ap.desk.bankRef'),el('input',{id:'bankRef',type:'text',maxlength:160,autocomplete:'off',value:draft.ref ?? '',oninput:e=>{ draft.ref=latinDigits(e.target.value.trim()); }}),t('ap.desk.refRule'))]].flat()
        : from==='PAYABLE' ? field('due',t('ap.desk.due'),el('input',{id:'due',type:'date',value:draft.due ?? '',oninput:e=>{ draft.due=e.target.value; }}),t('ap.cost.dueHint')) : null;
      return wrap(...head,
        field('what',t('ap.cost.what'),el('input',{id:'what',type:'text',maxlength:200,autocomplete:'off',value:draft.what ?? '',oninput:e=>{ draft.what=e.target.value; }}),t('ap.cost.whatHint')),
        field('account',t('ap.cost.account'),select('account',pick.accounts.map(x=>[x.expense_account_id,accountText(x)]),draft.account,id=>{ draft.account=id; })),
        field('from',t('ap.cost.from'),select('from',['CASH','BANK','PAYABLE','OWNER'].map(x=>[x,t('ap.cost.from.'+x)]),from,id=>{ draft.from=id; draw(); })),
        source,!from || missing ? null : [
          bankDoc ? facts([['ap.desk.paidAmount',money(bankDoc.amount,bankDoc.currency)],['ap.desk.paidAt',stamp(bankDoc.actual_at)+' · '+t('ap.dhaka')]])
            : from==='BANK' && !newDoc ? null : [amount(),field('spent',t(from==='BANK' ? 'ap.desk.paidAt' : 'ap.cost.at')+' · '+t('ap.dhaka'),moment('spent',0))],
          party,submit('ap.cost.saveVoucher',()=>{
            const what=(draft.what ?? '').trim();
            if (!/[\p{L}\p{N}]/u.test(what)) return say('ap.cost.whatRule');
            if (!draft.account) return say('ap.cost.accountRule');
            if (from==='CASH' && !pick.drawers.some(x=>x.custodian_id===draft.drawer)) return say('ap.cost.drawerRule');
            if (from==='BANK' && !bankDoc) {
              if (!newDoc || !draft.bank) return say('ap.choose');
              if (!validNoteNumber(draft.ref)) return say('ap.desk.refRule');
            }
            if (!bankDoc && !validMoney(draft.amount)) return say('ap.desk.amountRule');
            const at=bankDoc?.actual_at ?? momentOf('spent');
            if (!at) return say('ap.no.future');
            if (from==='PAYABLE' && !draft.party) return say('ap.cost.partyRule');
            if (from==='PAYABLE' && draft.due && draft.due<at.slice(0,10)) return say('ap.cost.dueRule');
            const site=state.site, scope=state.siteScope;
            // The bank's document is kept first. A voucher that is corrected afterwards names the same one.
            const paid={bank_account_id:draft.bank,external_ref:draft.ref,amount:draft.amount,currency:pick.currency}, paidId=JSON.stringify([paid,draft.spentSet && at]);
            const advice=from!=='BANK' || bankDoc ? null : draft.advice?.id===paidId ? draft.advice : draft.advice={id:paidId,step:{},facts:{...paid,actual_at:at}};
            const bank=bankDoc ?? advice?.facts;
            const said={site_id:site,expense_account_id:draft.account,amount:bank?.amount ?? draft.amount,currency:pick.currency,actual_at:bank?.actual_at ?? at,paid_from:from,description:what,
              ...(draft.party ? {party_id:draft.party} : {}),...(from==='CASH' ? {custodian_id:draft.drawer} : {}),...(bank ? {bank_account_id:bank.bank_account_id,external_ref:bank.external_ref} : {}),
              ...(from==='PAYABLE' && draft.due ? {due_date:draft.due} : {})};
            // Pressed again after a lost answer it is the same voucher, with the same time.
            const id=JSON.stringify([{...said,actual_at:bankDoc || draft.spentSet ? at : ''},bankDoc?.bank_evidence_id]);
            const step=placeFor(draft.paper?.id===id ? draft.paper : draft.paper={id,said});
            void work(async()=>{
              if (bank) {
                try { step.said.bank_evidence_id ??= bankDoc?.bank_evidence_id ?? (advice.kept ??= await keepAdvice(advice.step,advice.facts,await scopeOf('ENTITY',entity) ?? ws.scope_id)); }
                catch (error) { if (error?.reply?.status===403) error.word='ap.cost.bankWho'; throw error; }
              }
              step.intent ??= (await send('open_expense_voucher',{...step.said,expires_at:step.expires ??= new Date(clock()+3600000).toISOString()},scope)).intent_id;
              const {artifact_id}=await send('register_expense_voucher',{intent_id:step.intent,...step.said,captured_at:step.at ??= new Date(clock()-1000).toISOString()},scope);
              state.draft={site:draft.site,voucher:artifact_id,kept:true};
              state.once={};
              await cost.load();
            });
          })].flat(),back);
    }};

  // ------------------------------------------------------------------ B58: the rules this business sets for itself
  // The server knows which change loosens a control. A change is sent as it is; when others have to agree, the same form asks them.
  const optionsPage={
    async load() {
      const entity=ctx.entity ?? state.draft.entity ?? (ctx.entities.length===1 ? ctx.entities[0].id : null);
      state.ready=true;
      state.entity=entity;
      if (!entity) return;
      state.scope=await scopeOf('ENTITY',entity) ?? ws.scope_id;
      state.book=await ask('business_options',{entity_id:entity},state.scope);
      heard(state.book.as_of);
      lists(state.book,'options','rows','requests');
    },
    view() {
      const reload=()=>void work(()=>optionsPage.load());
      const pick=ctx.entity ? null : field('entity',t('ap.desk.entity'),select('entity',ctx.entities.map(x=>[x.id,displayName(x.label)]),state.entity,id=>{ state.draft={entity:id}; void work(()=>optionsPage.load()); }));
      if (!state.entity) return wrap(ctx.entities.length ? pick : t('ap.empty'));
      const {options:all,rows,requests,currency}=state.book, says=(def,value)=>optionText({t,money,code},def.value_kind,value,currency);
      const rowOf=(key,business)=>rows.find(x=>x.option_key===key && (x.business_id ?? null)===(business ?? null));
      // The rule as it counts here: this business's own value, or the company's where only the company has one.
      const here=def=>rowOf(def.option_key,def.place==='ENTITY' ? null : r.business);
      const today=(def,row)=>[says(def,row.value),t(OPTION_FROM[row.source] ?? 'ap.opt.fromStart')].filter(Boolean).join(' · ');
      const wish=(def,x,own)=>x.mode==='INHERIT' ? t(own ? 'ap.opt.likeCompany' : 'ap.opt.likeStart') : says(def,x.mode==='NONE' ? null : x.value);
      // What was asked fits only while nobody changed the rule in between and its start is still to come.
      const askedFor=row=>requests.find(x=>x.asked?.option_key===row.option_key && (x.asked.business_id ?? null)===(row.business_id ?? null) && (openRequest(x) || lapsed(x)));
      const fits=(x,row)=>Number(x.asked.expected_revision)===Number(row.revision) && (!x.asked.effective_from || Date.parse(x.asked.effective_from)>clock());
      const head=[pick,asOfRow(new Date(state.book.as_of),reload)], def=all.find(x=>x.option_key===draft.option);
      const list=()=>{ state.draft={entity:draft.entity}; Object.assign(state,{error:null,once:{},done:null}); void work(()=>optionsPage.load()); };
      if (state.done) return done('ap.opt.saved',state.done,button('ap.screen.B58',list));
      if (!def) return wrap(...head,el('p',{className:'ap-lead',text:t('ap.opt.lead')}),all.length ? el('ul',{className:'ap-rows'},all.map(x=>{
        const row=here(x), name=optionName(x.option_key,has);
        if (!row) return null;
        return el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:t(name ?? 'ap.opt.unnamed')}),name ? null : info([x.option_key,x.purpose].join(' · ')),
          el('small',{className:'ap-card-note',text:[today(x,row),askedFor(row) ? t(lapsed(askedFor(row)) ? 'ap.desk.asked.ASK_AGAIN' : 'ap.desk.changeAsked') : '',
            ...(row.waiting ?? []).map(n=>t('ap.desk.roleNext',{time:stamp(n.effective_from),name:wish(x,n,row.business_id)}))].filter(Boolean).join(' · ')})),
          name && on('set_business_option') ? button('ap.desk.change',()=>{ Object.assign(draft,{option:x.option_key,whole:!row.business_id,mode:'',value:'',reason:'',from:''}); Object.assign(state,{ask:false,error:null}); draw(); },
            {'aria-label':t('ap.desk.change')+' · '+t(name)}) : null);
      })) : el('p',{className:'ap-note',text:t('ap.empty')}));
      const row=rowOf(def.option_key,draft.whole ? null : r.business), name=optionName(def.option_key,has), own=!draft.whole, asked=askedFor(row);
      const title=[el('h3',{className:'ap-h',text:t(name)}),has('ap.optionWhy.'+def.option_key) ? el('p',{className:'ap-lead',text:t('ap.optionWhy.'+def.option_key)}) : null];
      const who=def.place==='BOTH' ? field('whole',t('ap.desk.roleFor'),el('select',{id:'whole',onchange:e=>{ draft.whole=e.target.value==='all'; Object.assign(draft,{mode:'',value:''}); state.ask=false; draw(); }},
        el('option',{value:'own',text:publicName(rowOf(def.option_key,r.business)?.business_label) || t('ap.opt.thisBusiness'),selected:own}),el('option',{value:'all',text:t('ap.desk.roleAll'),selected:!own})))
        : own ? null : facts([['ap.desk.roleFor',t('ap.desk.roleAll')]]);
      const now=facts([['ap.opt.today',today(def,row)]]);
      if (openRequest(asked) && fits(asked,row)) return wrap(...head,...title,who,now,
        facts([['ap.opt.asked',wish(def,asked.asked,own)],['ws.field.effective_from',asked.asked.effective_from ? stamp(asked.asked.effective_from)+' · '+t('ap.dhaka') : ''],['ws.field.reason',asked.asked.reason]]),
        waiting(asked,[button('ap.desk.checkApproval',reload),...(asked.state==='APPROVED' && asked.review_id ? asked.mine ? [submit('ap.desk.changeNow',()=>void work(async()=>{
          state.done=await send('set_business_option',{...asked.asked,review_id:asked.review_id},state.scope);
        }))] : [] : [])]),asked.state==='APPROVED' && !asked.mine ? el('p',{className:'ap-note',text:t('ap.desk.askerFinishes')}) : null,button('ap.back',list));
      // What can be chosen: yes or no, a number, no limit where that is allowed, and the way back to what the company or the product says.
      const set=row.source===(own ? 'BUSINESS' : 'ENTITY'), back=set ? [['INHERIT',t(own ? 'ap.opt.likeCompany' : 'ap.opt.likeStart')]] : [];
      const choices=def.value_kind==='BOOL' ? [['true',t('ws.yes')],['false',t('ws.no')],...back] : [['VALUE',t('ap.opt.limit')],...(def.none_allowed ? [['NONE',t('ap.opt.none')]] : []),...back];
      if (choices.length===1) draft.mode='VALUE';
      const number=def.value_kind!=='BOOL' && draft.mode==='VALUE';
      return wrap(...head,...title,who,now,asked ? el('p',{className:'ap-note',text:t(fits(asked,row) ? 'ap.desk.askAgain' : 'ap.no.changed')}) : null,
        choices.length>1 ? field('mode',t('ap.opt.asked'),select('mode',choices,draft.mode,x=>{ draft.mode=x; state.ask=false; draw(); })) : null,
        number ? field('value',t(def.value_kind==='AMOUNT' ? 'ap.cost.amount' : 'ap.opt.limit')+(def.value_kind==='AMOUNT' ? ' · '+taka(currency) : def.value_kind==='PERCENT' ? ' · %' : ''),numeric('value',draft.value,x=>{ draft.value=x; })) : null,
        field('from',t('ws.field.effective_from')+' · '+t('ap.dhaka'),el('input',{id:'from',type:'datetime-local',value:draft.from ?? '',oninput:e=>{ draft.from=e.target.value; }}),t('ap.opt.fromHint')),
        field('reason',t('ws.field.reason'),el('input',{id:'reason',required:true,maxlength:500,value:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }})),
        state.ask ? el('p',{className:'ap-note',role:'note',text:t('ap.no.optionLoose')}) : null,
        submit(state.ask ? 'ap.desk.ask' : 'ap.desk.save',()=>{
          const mode=def.value_kind==='BOOL' && draft.mode!=='INHERIT' ? 'VALUE' : draft.mode, value=def.value_kind==='BOOL' ? draft.mode : draft.value?.trim(), reason=draft.reason?.trim();
          if (!draft.mode) return say('ap.choose');
          if (mode==='VALUE' && !validOption(def.value_kind,value)) return say('ap.no.optionValue');
          if (draft.from && !later('from')) return say('ap.desk.fromRule');
          if (!reason) return say('ap.desk.changeReason');
          const input={entity_id:state.entity,...(own ? {business_id:r.business} : {}),option_key:def.option_key,mode,...(mode==='VALUE' ? {value} : {}),reason,
            expected_revision:Number(row.revision),...(draft.from ? {effective_from:later('from')} : {})};
          void work(async()=>{
            if (state.ask) {
              // Carried out before it starts, so the approval ends then; a week at most.
              await send('request_business_option',once(JSON.stringify(input),()=>({...input,valid_until:new Date(Math.min(input.effective_from ? Date.parse(input.effective_from) : Infinity,clock()+604800000)).toISOString()})));
              Object.assign(state,{once:{},ask:false});
              return optionsPage.load();
            }
            try { state.done=await send('set_business_option',input,state.scope); }
            catch (error) {
              if (error?.reply?.body?.reason!=='OPTION_CHANGE_NEEDS_REVIEW' || !on('request_business_option')) throw error;
              state.ask=true;
            }
          });
        }),button('ap.back',list));
    }};
  // ------------------------------------------------------------------ PB1: what one batch of a good is made of (C-211, K-150)
  // Asked for the whole company, approved by others, and published in this business by the person who asked. A version is never changed: a new one follows it.
  const recipesPage={
    async load() {
      state.ready=true;
      try { state.book=await ask('recipes',{business_id:r.business}); }
      catch (error) {
        // Whoever has the right in this business only reads there, and does not ask.
        const scope=error?.failure?.failed===403 && await scopeOf('BUSINESS',r.business);
        if (!scope) throw error;
        state.book=await ask('recipes',{},scope);
      }
      if (state.book.business?.business_id!==r.business) throw Error();
      lists(state.book,'businesses');
      lists(state.book.business,'recipes','items','requests');
      heard(state.book.as_of);
    },
    lines:(rows,name,unit)=>el('ul',{className:'ap-rows'},rows.map(x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(name(x))}),
      x.base_qty!==undefined && x.unit!==x.base_unit ? el('small',{className:'ap-card-note',text:'= '+digits(x.base_qty)+' '+unitName(x.base_unit)}) : null),el('strong',{text:digits(x.qty)+' '+unitName(unit(x))})))),
    fill(good,lines,yields) { state.draft={form:true,good,lines:lines.map(x=>({item:x.item_id,unit:x.uom_id,qty:x.qty})),yields}; Object.assign(state,{error:null,once:{}}); draw(); },
    view() {
      const here=state.book.business, me=state.book.businesses.find(x=>x.business_id===r.business), reload=()=>void work(()=>recipesPage.load());
      const home=()=>{ state.draft={}; Object.assign(state,{error:null,once:{},done:null,past:null}); void work(()=>recipesPage.load()); };
      const back=button('ap.back',home), head=asOfRow(new Date(state.book.as_of),reload), item=id=>here.items.find(x=>x.item_id===id);
      const made=here.items.filter(x=>x.made_here), may=state.book.can_ask===true && me?.can_publish===true && me.makes_goods===true && here.method_ready===true && on('request_recipe') && on('publish_recipe');
      const batch=(qty,unit)=>digits(qty)+' '+unitName(unit), again=x=>item(x.output_item_id)?.made_here && may;
      if (state.done) return done('ap.recipe.saved',state.done,button('ap.read.recipes',home));

      // ---- asked for: what exactly, whether it is approved, and the start of it
      const asked=draft.request && here.requests.find(x=>x.request_id===draft.request);
      if (draft.request) {
        if (!asked) return wrap(el('p',{className:'ap-note',text:t('ap.desk.closed')}),back);
        const q=asked.asked, good=item(q.output_item_id), dead=RECIPE_WHY[asked.stale];
        const sheet=[el('h3',{className:'ap-h',text:displayName(asked.output_label)}),facts([['ap.recipe.yield',batch(q.planned_yield,good?.units?.[0]?.unit)],['ws.field.effective_from',stamp(q.effective_from)+' · '+t('ap.dhaka')],['ap.recipe.version',num(q.revision)]]),
          recipesPage.lines(q.input_lines,x=>item(x.item_id)?.item_label,x=>item(x.item_id)?.units.find(u=>u.uom_id===x.uom_id)?.unit)];
        if (dead) return wrap(...sheet,el('p',{className:'ap-note',text:t(dead)}),again(q) ? submit('ap.desk.askNew',()=>recipesPage.fill(q.output_item_id,q.input_lines,q.planned_yield)) : null,back);
        return wrap(...sheet,waiting(asked,[button('ap.desk.checkApproval',reload),...(asked.can_finish===true && on('publish_recipe') ? [submit('ap.recipe.publish',()=>void work(async()=>{
          const scope=await scopeOf('BUSINESS',r.business);
          if (!scope) throw {sent:true,word:'ap.denied'};
          state.done=await send('publish_recipe',{...q,review_id:asked.review_id},scope);
          state.draft={};
        }))] : [])]),asked.state==='APPROVED' && !asked.can_finish ? el('p',{className:'ap-note',text:t(asked.mine ? 'ap.denied' : 'ap.desk.askerFinishes')}) : null,back);
      }

      // ---- one version, and the older ones of the same good
      const shown=(state.past ?? here.recipes).find(x=>x.recipe_version_id===draft.version);
      if (shown) return wrap(el('h3',{className:'ap-h',text:displayName(shown.output_label)}),
        facts([['ap.recipe.yield',batch(shown.yield,shown.unit)],['ap.recipe.version',num(shown.revision)],['ws.field.effective_from',stamp(shown.effective_from)+' · '+t('ap.dhaka')],['ap.recipe.until',shown.effective_to ? stamp(shown.effective_to)+' · '+t('ap.dhaka') : '']]),
        el('h3',{className:'ap-h',text:t('ap.recipe.lines')}),recipesPage.lines(shown.lines,x=>x.item_label,x=>x.unit),
        again(shown) ? button('ap.recipe.next',()=>recipesPage.fill(shown.output_item_id,shown.lines,shown.yield)) : null,
        shown.revision>1 && !state.past ? button('ap.recipe.older',()=>void work(async()=>{
          const old=await ask('recipes',{business_id:r.business,item_id:shown.output_item_id},state.book.can_ask===true || state.book.businesses.length>1 ? ws.scope_id : await scopeOf('BUSINESS',r.business) ?? ws.scope_id);
          state.past=lists(old.business,'recipes').recipes;
          state.draft={of:shown.output_item_id};
        })) : null,back);
      const row=x=>el('li',{},el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ draft.version=x.recipe_version_id; draw(); }},el('span',{className:'ap-row-name'},el('strong',{text:displayName(x.output_label)}),
        el('small',{className:'ap-card-note',text:[t('ap.recipe.version')+' '+num(x.revision),t('ap.recipe.makes',{qty:batch(x.yield,x.unit)}),t('ap.recipe.starts',{time:stamp(x.effective_from)})].join(' · ')})),
        el('span',{className:'ap-chip',text:t(x.in_force ? 'ws.field.in_effect' : Date.parse(x.effective_from)>clock() ? 'ap.recipe.ahead' : 'ap.recipe.over')})));
      if (state.past) return wrap(el('h3',{className:'ap-h',text:t('ap.recipe.older')}),el('ul',{className:'ap-cards'},state.past.map(row)),back);

      // ---- a new recipe, or the next version of one
      if (draft.form && may) {
        const good=made.find(x=>x.item_id===draft.good), lines=draft.lines ??= [{}], base=good?.units[0];
        const goods=here.items.filter(x=>x.item_id!==draft.good).map(x=>[x.item_id,displayName(x.item_label)]);
        return wrap(field('good',t('ap.recipe.good'),select('good',made.map(x=>[x.item_id,displayName(x.item_label)]),draft.good,id=>{ draft.good=id; for (const x of lines) if (x.item===id) { x.item=''; x.unit=''; } draw(); })),
          good && good.next_revision>1 ? el('p',{className:'ap-lead',text:t('ap.recipe.nextWhy')}) : null,
          field('yields',t('ap.recipe.yield')+(base ? ' · '+unitName(base.unit) : ''),numeric('yields',draft.yields,x=>{ draft.yields=x; }),t('ap.recipe.yieldHint')),
          el('h3',{className:'ap-h',text:t('ap.recipe.lines')}),
          ...lines.map((x,i)=>{
            const g=item(x.item), id='line-'+i+'-';
            return el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ws.field.item_id')+' '+num(i+1)}),
              field(id+'item',t('ws.field.item_id'),select(id+'item',goods,x.item,value=>{ x.item=value; x.unit=item(value)?.base_uom_id; draw(); })),
              g?.units.length>1 ? field(id+'unit',t('ap.desk.unit'),select(id+'unit',g.units.map(u=>[u.uom_id,unitName(u.unit)]),x.unit,value=>{ x.unit=value; })) : null,
              field(id+'qty',t('ws.field.qty')+(g?.units.length===1 ? ' · '+unitName(g.units[0].unit) : ''),numeric(id+'qty',x.qty,value=>{ x.qty=value; })),
              lines.length>1 ? button('ap.removeItem',()=>{ lines.splice(i,1); draw(); }) : null);
          }),lines.length<200 ? button('ap.addItem',()=>{ lines.push({}); draw(); }) : null,
          field('from',t('ws.field.effective_from')+' · '+t('ap.dhaka'),moment('from',3*86400000),t('ap.recipe.fromHint')),
          field('reason',t('ws.field.reason'),el('input',{id:'reason',required:true,maxlength:500,value:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }})),
          submit('ap.desk.ask',()=>{
            if (!good) return say('ap.choose');
            const fits=(qty,unit)=>!validRequestQuantity(qty) ? say('ap.qtyRule') : !validRequestQuantity(qty,unit.precision) ? say('ap.unitScale',{n:unit.precision}) : true;
            if (!fits(draft.yields,base)) return;
            for (const x of lines) {
              const unit=item(x.item)?.units.find(u=>u.uom_id===x.unit);
              if (!unit) return say('ap.choose');
              if (!fits(x.qty,unit)) return;
            }
            const from=later('from'), reason=draft.reason?.trim();
            if (!from) return say('ap.desk.fromRule');
            if (good.starts_after && Date.parse(from)<=Date.parse(good.starts_after)) return say('ap.recipe.afterLast',{time:stamp(good.starts_after)});
            if (!reason) return say('ap.recipe.reason');
            const body={business_id:r.business,output_item_id:good.item_id,revision:good.next_revision,input_lines:lines.map((x,i)=>({line_key:String(i+1),item_id:x.item,qty:x.qty,uom_id:x.unit})),planned_yield:draft.yields,effective_from:from,reason};
            void work(async()=>{
              // The approval is of use until the recipe starts; a week at most.
              const receipt=await send('request_recipe',once(JSON.stringify(body),()=>({...body,valid_until:new Date(Math.min(Date.parse(from),clock()+604800000)).toISOString()})));
              state.draft={request:receipt.request_id};
              state.once={};
              await recipesPage.load();
            });
          }),back);
      }

      const open=openRequests(here.requests,'asked').filter(x=>x.output_label && Array.isArray(x.asked.input_lines));
      const settings=()=>deskReady(catalog,'business_options') ? ctx.open({...r,hub:'SETTINGS',screen:'B58',op:'business_options',record:undefined},t('ap.read.business_options')) : null;
      return wrap(head,el('p',{className:'ap-lead',text:t('ap.recipe.lead')}),
        me && !me.makes_goods ? [el('p',{className:'ap-note',text:t('ap.no.recipeOff')}),settings()] : null,
        me?.makes_goods && !here.method_ready ? el('p',{className:'ap-note',text:t('ap.no.recipeMethod')}) : null,
        me?.makes_goods && !here.method_ready && deskReady(catalog,'method_definitions') ? ctx.open({...r,hub:'OPENING',screen:'B12',op:'method_definitions',record:undefined},t('ap.read.method_definitions')) : null,
        may && !made.length ? el('p',{className:'ap-note',text:t('ap.recipe.noGoods')}) : null,
        may && !made.length && deskReady(catalog,'item_settings') ? ctx.open({level:'b',business:r.business,hub:'ITEMS',screen:'B07',op:'item_settings'},t('ap.read.item_settings')) : null,
        askedCards('ap.recipe.asked',open,x=>[el('strong',{text:displayName(x.output_label)}),el('small',{className:'ap-card-note',text:stamp(x.asked_at)})],x=>{ state.draft={request:x.request_id}; draw(); }),
        here.recipes.length ? el('ul',{className:'ap-cards'},here.recipes.map(row)) : el('p',{text:t('ap.recipe.none')}),
        here.more_recipes===true ? el('p',{className:'ap-note',text:t('ap.desk.newestOnly')}) : null,
        may && made.length ? button('ap.recipe.new',()=>{ state.draft={form:true}; draw(); }) : null);
    }};
  // ------------------------------------------------------------------ B12: the goods on hand on the first day, written by hand (H-21.38)
  // The codes come from the server (opening_sheet) and never reach the screen. The page writes them into the paper that 105 and 106 take.
  const sheetTotal=x=>x.how==='all' ? (validMoney(x.price) ? x.price : null)
    : validRequestQuantity(x.qty) && validPrice(x.price) ? orderTotal([{qty:x.qty,unit_price:x.price}]) : null;
  const sheet={
    async load() {
      const book=lists(await ask('opening_sheet',{business_id:r.business}),'places','goods','can');
      if (book.business_id!==r.business || !uuid.test(book.scope_id) || !(book.held ? refusalText(book.held,has) : book.accounts?.stock && book.accounts.offset)) throw Error();
      Object.assign(state,{ready:true,book});
    },
    // Only what has not started here yet: the server opens the stock of one product at one place once. The paper has no column for a lot.
    goods:place=>state.book.goods.filter(x=>x.units?.length && x.by_lot!==true && !x.opened?.includes(place?.site_id)),
    // Written once for one list. After a lost answer the same paper, times and names go again, so nothing is stored twice.
    async keep(rows) {
      const {book}=state, id=JSON.stringify(rows), scope=book.scope_id, moment=ms=>new Date(clock()+ms).toISOString().replace(/\.\d+Z$/,'Z');
      const step=placeFor(state.once.sheet?.id===id ? state.once.sheet : state.once.sheet={id,name:crypto.randomUUID(),shelf:crypto.randomUUID(),form:crypto.randomUUID(),
        at:new Date(clock()).toISOString(),taken:moment(0)});
      const bytes=new TextEncoder().encode(JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock, written by hand (NOT OPERATIONAL)',
        header:SHEET_COLUMNS.map(([column,kind])=>({column,kind})),rows}));
      const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
      step.intent ??= (await send('open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:'opening-sheet-'+step.name,target_key:'opening_batch',version_key:'c21-r1',
        target_digest:hash,expires_at:step.expires ??= moment(3600000)},scope)).intent_id;
      step.paper ??= (await send('register_opening_source_evidence',{intent_id:step.intent,quarantine_id:step.shelf,expected_content_hash:hash,captured_at:step.taken,
        source_description:'Opening stock written by hand',content_base64:btoa(Array.from(bytes,x=>String.fromCharCode(x)).join(''))},scope)).artifact_id;
      return send('stage_opening_r1',{artifact_id:step.paper,source_hash:hash,as_of:step.at,template_version_id:step.form,source_timezone:'Asia/Dhaka',
        blank_policy:'REJECT_REQUIRED_BLANK',mappings:SHEET_COLUMNS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))},scope);
    },
    view() {
      // Who writes the list may not be allowed to read its plan. The home of the business says whose turn it is.
      if (state.done) return done('ap.open.saved',state.done,el('p',{text:t('ap.open.next')}));
      const {book}=state, places=book.places, back=button('ap.again',()=>void work(()=>sheet.load()));
      const lots=book.goods.filter(x=>x.by_lot===true);
      const lead=[el('p',{className:'ap-lead',text:t('ap.open.lead')}),facts([['ap.desk.entity',publicName(book.entity_label)]]),
        lots.length ? el('p',{className:'ap-note',text:t('ap.open.byLot',{names:lots.map(x=>displayName(x.item_label)).join(', ')})}) : null,
        book.more_goods===true ? el('p',{className:'ap-note',text:t('ap.open.more')}) : null];
      const stop=(word,...links)=>wrap(...lead,el('p',{className:'ap-note',role:'note',text:t(word)}),...links,back);
      if (book.held) return stop(refusalText(book.held,has),
        book.held==='OPENING_METHOD_NOT_REGISTERED' && deskReady(catalog,'method_definitions') ? ctx.open({...r,op:'method_definitions',record:undefined},t('ap.read.method_definitions')) : null,
        book.held==='ACCOUNT_ROLE_UNASSIGNED' && deskReady(catalog,'account_roles') ? ctx.open({...r,op:'account_roles',record:undefined},t('ap.read.account_roles')) : null);
      if (!places.length) return stop('ap.desk.noStore',ctx.open({level:'b',business:r.business,hub:'BUSINESS',screen:'B03'},t('ap.screen.B03')));
      if (!places.some(p=>sheet.goods(p).length)) return stop(book.goods.length>lots.length ? 'ap.open.allOpen' : lots.length ? 'ap.open.onlyLots' : 'ap.open.noGoods',ctx.open({level:'b',business:r.business,hub:'ITEMS',screen:'B06'},t('ap.screen.B06')));
      if (!SHEET_STEPS.every(op=>catalog.ops[op]?.outcome==='SUPPORTED' && book.can.includes(op))) return stop('ap.open.noRight');
      const placeOf=x=>places.length===1 ? places[0] : places.find(p=>p.location_id===x.place);
      const goodOf=x=>sheet.goods(placeOf(x)).find(g=>g.item_id===x.item), unitOf=x=>goodOf(x)?.units.find(u=>u.code===x.unit);
      const placeName=p=>[publicName(p.site_label),publicName(p.location_code)].filter(Boolean).join(' · ');
      const lines=draft.lines ??= [{}];
      const sum=()=>{ const all=lines.map(sheetTotal); return all.every(Boolean) ? decimalSum(all) : null; };
      if (state.review) return wrap(el('section',{className:'ap-card'},lines.map((x,i)=>el('div',{className:'ap-buy-summary'},
            el('strong',{text:num(i+1)+' · '+displayName(goodOf(x)?.item_label)}),
            el('span',{text:digits(x.qty)+' '+unitName(x.unit)+' · '+money(sheetTotal(x),book.currency)}),el('small',{className:'ap-card-note',text:placeName(placeOf(x))}))),
          facts([['ap.desk.total',money(sum(),book.currency)]])),el('p',{className:'ap-note',text:t('ap.open.check')}),
        submit('ap.open.save',()=>void work(async()=>{
          state.done=await sheet.keep(state.review);
          Object.assign(state,{review:null,draft:{},once:{}});
        })),button('ap.buy.change',()=>{ Object.assign(state,{review:null,error:null}); draw(); }));
      const total=el('p',{className:'ap-desk-sum',role:'status'});
      const retotal=()=>{ const all=sum(); total.replaceChildren(t('ap.desk.total')+' ',el('strong',{text:all ? money(all,book.currency) : '—'})); };
      const form=lines.map((x,i)=>{
        const id='open-'+i+'-', goods=sheet.goods(placeOf(x)), g=goodOf(x), worth=el('p',{className:'ap-card-note',role:'status'});
        // One price or one sum: whichever stands on the person's own paper.
        const tell=()=>{ const all=x.how==='all' ? null : sheetTotal(x); worth.textContent=all ? t('ap.desk.total')+' '+money(all,book.currency) : ''; retotal(); };
        const pick=select(id+'item',goods.map(g=>[g.item_id,displayName(g.item_label)]),x.item,value=>{ x.item=value; x.unit=goodOf(x)?.units[0].code; draw(); });
        const part=el('fieldset',{className:'ap-buy-line'},el('legend',{text:t('ws.field.item_id')+' '+num(i+1)}),
          places.length>1 ? field(id+'place',t('ap.desk.store'),select(id+'place',places.map(p=>[p.location_id,placeName(p)]),x.place,value=>{ x.place=value; draw(); })) : null,
          placeOf(x) ? field(id+'item',t('ws.field.item_id'),pick) : null,
          g && g.units.length>1 ? field(id+'unit',t('ap.desk.unit'),select(id+'unit',g.units.map(u=>[u.code,unitName(u.code)]),x.unit,value=>{ x.unit=value; draw(); })) : null,
          g ? field(id+'qty',t('ws.field.qty')+' · '+unitName(x.unit),numeric(id+'qty',x.qty,value=>{ x.qty=value; tell(); })) : null,
          g ? field(id+'how',t('ap.open.how'),el('select',{id:id+'how',onchange:e=>{ x.how=e.target.value; draw(); }},
            ['one','all'].map(v=>el('option',{value:v,selected:(x.how ?? 'one')===v,text:t('ap.open.'+v,{unit:unitName(x.unit)})})))) : null,
          g ? field(id+'price',t(x.how==='all' ? 'ap.open.all' : 'ap.open.one',{unit:unitName(x.unit)})+' · '+taka(book.currency),numeric(id+'price',x.price,value=>{ x.price=value; tell(); })) : null,
          worth,lines.length>1 ? button('ap.removeItem',()=>{ lines.splice(i,1); draw(); }) : null);
        tell();
        return part;
      });
      return wrap(...lead,form,lines.length<1000 ? button('ap.addItem',()=>{ lines.push({place:lines.at(-1).place}); draw(); }) : null,total,
        submit('ap.desk.reviewReceipt',()=>{
          for (const [i,x] of lines.entries()) {
            const at=(word,params)=>say('ap.open.line',{n:num(i+1),what:t(word,params)});
            if (!unitOf(x)) return at('ap.open.pick');
            if (!validRequestQuantity(x.qty)) return at('ap.qtyRule');
            if (!validRequestQuantity(x.qty,unitOf(x).decimals)) return at('ap.unitScale',{n:unitOf(x).decimals});
            if (!sheetTotal(x)) return at('ap.open.priceRule');
            // The books keep six places of money. A price that does not end there is written as one sum instead.
            if (!validMoney(sheetTotal(x))) return at('ap.open.sumRule');
            if (lines.some((y,j)=>j<i && y.item===x.item && placeOf(y)===placeOf(x))) return at('ap.open.twice');
          }
          Object.assign(state,{error:null,review:lines.map(x=>{
            const p=placeOf(x);
            return [p.site_code,p.location_code,goodOf(x).item_code,x.unit,x.qty,sheetTotal(x),book.accounts.stock,book.accounts.offset];
          })});
          draw();
        }),back);
    }};

  const PAGES={handpay,offbill,takeback,sentback,creditnote,creditback,names,chart,goods,unit,sheet,transfer,making,changing,opening,roles,orders,receive,reverse,bills,bank,pay,advance,market,use,waste,count,counts,lots,method,cost,options:optionsPage,recipes:recipesPage};
  if (!state.ready) {
    if (!state.error) queueMicrotask(()=>void work(()=>PAGES[page].load()));
    return wrap(el('p',{role:'status',text:t('ap.loading')}));
  }
  return PAGES[page].view();
}
const decimalText=value=>decimal(String(value).includes('.') ? String(value) : String(value)+'.');
