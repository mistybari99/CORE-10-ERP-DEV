// #264. The site grant supplies the entity. No demand reference or user-entered keys.
import {sendAttempt, synthetic} from './app-actions.js';

export const requestOp = 'record_purchase_request_synthetic';
export const optionsOp = 'manual_purchase_options';
export const resultsOp = 'purchase_requests';
export function purchaseReady(catalog) {
  const op=catalog?.ops?.[requestOp];
  return op?.kind==='command' && op.action==='RecordPurchaseRequestSynthetic' && op.outcome==='SUPPORTED' &&
    catalog.screens?.b04_purchase?.ops?.includes(requestOp) && [optionsOp,resultsOp].every(key=>
      catalog.ops[key]?.kind==='read' && catalog.ops[key].outcome==='SUPPORTED');
}

const validTime = value => typeof value==='string' && /T.*(Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const report = body => Array.isArray(body?.rows) && typeof body.complete==='boolean' && validTime(body.as_of);
const decimal = value => value.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');

// A write can finish after navigation. Only the affected readback can be stale.
export function invalidatePurchaseResults(cache,tenant,site) {
  for (const [key,entry] of cache)
    if (entry.list && entry.tenant===tenant && entry.site===site) cache.delete(key);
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

export function purchasePage(ctx) {
  const {el,t,info,num,ws,r,bar,place,catalog,marker,read,post,current,draw,chip,asOfRow,uuid,
    displayName,unitName,validRequestQuantity,latinDigits,dhakaInstant,stamp,attempts,groups,options,cache}=ctx;
  const key=[ws.tenant_id,ws.scope_id,r.business,r.site,r.op].join('/');
  const state=cache.get(key) ?? {lines:[{}],tenant:ws.tenant_id,list:r.op!==requestOp};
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
  const refresh=async()=>{
    if (!active() || state.loading || state.busy) return;
    state.loading=true;
    state.error=null;
    try {
      const result=state.done || (!writing && site());
      const body=await read(ws,result?resultsOp:optionsOp,result?{site_id:state.site}:{});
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
        state.rows=rows;
      } else {
        state.places=body.rows.filter(x=>x?.kind==='SITE' && uuid.test(x.site_id) && uuid.test(x.entity_id) &&
          uuid.test(x.business_id) && (!r.business || x.business_id===r.business) && (!r.site || x.site_id===r.site));
        state.goods=body.rows.filter(x=>x?.kind==='ITEM' && uuid.test(x.item_id) && uuid.test(x.uom_id) &&
          Number.isInteger(x.precision) && x.precision>=0 && unitName(x.unit));
        if (!site()) state.site='';
      }
    } catch (e) { state.error=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable'; }
    state.loading=false;
    if (active()) draw();
  };
  const reload=()=>{ void refresh(); draw(); };
  if (!state.at && !state.error && !state.loading) void refresh();
  if (state.busy || state.loading) return wrap(el('p',{role:'status',text:t('ap.loading')}));
  const proof=state.done ? info([state.receipt.purchase_request_id,state.receipt.command_receipt_id].join(' · ')) : null;
  if (state.error) return wrap(state.done?t('ap.buyWait'):null,proof,
    el('p',{role:'alert',text:t(state.error)}),button('ap.retry',reload));
  const head=[asOfRow(state.at,reload),state.partial?el('p',{text:t('ap.list.bound')}):null];
  const again=button(writing?'ap.buyNew':'ap.site',()=>{ cache.delete(key); draw(); });
  if (state.rows) {
    const matches=state.done ? state.rows.filter(row=>row.purchase_request_id===state.receipt.purchase_request_id &&
      Date.parse(row.needed_at)===Date.parse(state.input.needed_at) && row.lines.length===state.input.lines.length &&
      row.lines.every((line,i)=>{
        const sent=state.input.lines[i];
        return line.item_id===sent.item_id && line.uom_id===sent.uom_id && decimal(line.quantity)===sent.qty;
      })) : state.rows;
    const cards=matches.map(row=>el('article',{className:'ap-card ap-buy-result'},
      el('strong',{text:t('ap.buyRequested')+' · '+displayName(site().site_label)}),
      el('span',{text:t('ws.field.needed_at')+' · '+stamp(row.needed_at)+' · '+t('ap.dhaka')}),
      row.lines.map(line=>el('p',{text:displayName(line.item_label)+' · '+ctx.digits(decimal(line.quantity))+' '+unitName(line.unit)})),
      info(row.purchase_request_id)));
    return wrap(...head,...cards, cards.length?null:t(state.done?'ap.buyWait':'ap.empty'),proof,
      !state.done || cards.length ? again : null);
  }
  const field=(key,label,input)=>el('div',{className:'ap-field'},
    el('div',{className:'ap-field-title'},el('label',{for:key,text:label}),info(label+' · '+key)),input);
  const select=(id,rows,selected,value,title,change)=>el('select',{id,required:true,onchange:e=>change(e.target.value)},
    el('option',{value:'',text:t('ap.choose')}),rows.map((row,i)=>el('option',{value:value(row),
      selected:selected===value(row),text:num(i+1)+' · '+title(row)})));
  if (!state.places.length || (writing && !state.goods.length)) return wrap(...head,t('ap.empty'));
  const location=field('site_id',t('ap.site'),select('site_id',state.places,state.site,x=>x.site_id,
    x=>displayName(x.site_label),id=>{state.site=id; if (!writing && id) reload();}));
  if (!writing) return wrap(...head,location);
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
  const submit=el('button',{className:'ap-button',type:'submit',text:t('ap.buyNew'),disabled:options.offline?.()});
  const form=el('form',{className:'ap-form'},boxes.filter(x=>x.children.length>1),warning,submit);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (!active() || !form.isConnected || !permitted() || state.loading || state.busy || state.done || options.offline?.()) return;
    const target=site(), when=dhakaInstant(needed.value);
    const fail=k=>{warning.textContent=t(k);};
    if (!target || !when || when<=state.at || !reason.value.trim()) return fail('ws.err.invalid_request');
    const lines=[];
    for (const line of state.lines) {
      const item=product(line);
      if (!item || !line.description?.trim()) return fail('ws.err.invalid_request');
      if (!validRequestQuantity(line.qty)) return fail('ap.qtyRule');
      if (!validRequestQuantity(line.qty,item.precision)) {
        warning.textContent=t('ap.unitScale',{n:item.precision});
        return;
      }
      lines.push({line_no:lines.length+1,item_id:item.item_id,uom_id:item.uom_id,qty:line.qty,description:line.description.trim()});
    }
    const input={entity_id:target.entity_id,site_id:target.site_id,reason:reason.value.trim(),needed_at:when.toISOString(),lines};
    state.input=input;
    const pending=sendAttempt(state,post,requestOp,ws,input,attempts);
    draw();
    const reply=await pending;
    if (state.done && state.result==='ap.saved') {
      state.receipt=reply.body.receipt;
      state.at=null;
      state.lines=[];
      state.input={needed_at:input.needed_at,lines:lines.map(({item_id,uom_id,qty})=>({item_id,uom_id,qty}))};
      delete state.reason;
      invalidatePurchaseResults(cache,ws.tenant_id,input.site_id);
    } else {
      state.done=false;
      state.refused=reply?.status===403?'ap.denied':reply?.status===422?'ws.err.invalid_request':'ws.err.unavailable';
    }
    if (active() || (state.done && ctx.purchaseOpen())) draw();
  });
  return wrap(chip('LIVE'),...head,form);
}
