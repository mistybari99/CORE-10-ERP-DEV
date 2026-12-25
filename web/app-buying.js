// #264. The site grant supplies the entity. No demand reference or user-entered keys.
import {sendAttempt, synthetic, requestOp,optionsOp,resultsOp,purchaseReady,productFinder} from './app-actions.js';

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
        description.value=line.description=selected?displayName(selected.item_label):'';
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
