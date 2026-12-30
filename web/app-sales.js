// L2 (Center H-21.32): the sales screens. The counter (S12), money from a customer (B40, S12), the price list and the sales choices of a business
// (B32), a cashier's drawer (S13), the day of a shop (S13, B43) and one sale's voucher (B31). The server decides everything. A page shows what the server read, keeps the
// unsent draft, and sends exactly what the person confirmed.
import {deskOps, ownScope, sendAttempt} from './app-actions.js';
import {refusalText as commonRefusal} from './app-buying.js';
// The words of these pages. The app adds them to its own when it loads this file.
export {default as words} from './app-sales-text.js';

// What a refusal means for the person who reads it. The server's own key stays behind the info button.
const REFUSALS={
  stock:'stock_negative_not_allowed',
  price:'PRICE_LIST_MISSING sale_price_version_not_in_force price_list_revision_conflict price_list_changed_since_prepared sales_settings_revision_conflict sale_price_above_list price_rule_already_approved',
  item:'sale_item_not_on_price_list sale_item_not_sold_here price_item_not_sold_here price_item_unknown price_unit_unknown price_unit_without_conversion',
  discount:'sale_discount_above_limit',
  cost:'sale_below_cost',
  unpaid:'sale_unpaid_before_next',
  drawer:'sale_shift_not_open cash_tender_shift_state cash_refund_shift_state cash_shift_state cash_shift_none',
  other:'cash_tender_not_your_drawer cash_refund_not_your_drawer cash_shift_not_your_drawer CASH_TENDER_OTHER_SITE_HELD CASH_REFUND_OTHER_SITE_HELD',
  till:'cash_refund_not_enough_cash cash_shift_not_enough_cash',
  hand:'cash_handover_party_not_here cash_handover_party_unknown cash_handover_not_a_party CASH_HANDOVER_WITHOUT_SHIFT_HELD CASH_HANDOVER_BETWEEN_SITES_HELD CASH_HANDOVER_SEVERAL_SHIFTS_HELD cash_shift_currency_mismatch',
  giver:'cash_handover_giver_records',
  more:'CUSTOMER_ADVANCE_HELD CUSTOMER_ADVANCE_OFF cash_tender_nothing_owed',
  owes:'cash_tender_bills_owed',
  named:'cash_tender_advance_without_name cash_tender_not_a_customer',
  advance:'cash_tender_advance_mismatch customer_advance_amount_mismatch customer_advance_used_up customer_advance_nothing_owed cash_refund_amount_mismatch',
  far:'CUSTOMER_ADVANCE_OTHER_SITE_HELD customer_advance_of_another_customer',
  settings:'SALES_SETTINGS_MISSING sales_settings_walk_in_required SELL_FROM_MISSING sell_from_unknown',
  unchanged:'sales_settings_unchanged',
  customer:'sale_customer_not_a_customer walk_in_customer_unknown walk_in_customer_not_a_customer walk_in_customer_of_another_business cash_tender_order_of_another_customer',
  second:'price_same_person cash_shift_same_person cancel_order_same_person accept_return_same_person',
  approver:'cash_refund_same_person',
  taken:'cash_tender_paper_used cash_refund_paper_used cash_sheet_used cash_difference_already_posted order_already_cancelled open_item_taken_back cash_refund_already_given cash_refund_nothing_owed',
  paper:'return_paper_required return_slip_mismatch return_slip_used sale_return_slip_invalid',
  paperTwice:'return_slip_no_used',
  late:'return_too_late',
  back:'cancel_order_review_mismatch return_more_than_sold order_partly_returned accept_return_review_mismatch',
  start:'effective_time_not_live effective_time_not_after_previous_version',
  again:'cash_refund_in_future cash_refund_before_cancellation cash_shift_account_changed cash_difference_other_count cash_refund_before_last_event cash_tender_before_last_event cash_shift_before_last_event cash_shift_already_active cash_tender_before_sale cash_tender_in_future cash_shift_in_future',
  site:'cash_shift_site_state sale_site_not_active',
  setup:'SALE_POLICY_HELD CASH_TENDER_POLICY_HELD CASH_REFUND_POLICY_HELD CUSTOMER_ADVANCE_POLICY_HELD BUSINESS_TIMEZONE_HELD cash_shift_account_invalid cash_shift_site_ledger_mismatch',
  small:'sale_amount_too_small return_qty_too_small'};
const refusalWord=new Map(Object.entries(REFUSALS).flatMap(([word,keys])=>keys.split(' ').map(key=>[key,word])));
export const salesRefusal=(reason,has=()=>false)=>refusalWord.has(reason) ? 'ap.sale.no.'+refusalWord.get(reason) : commonRefusal(reason,has);

// Exact decimals as whole numbers of 10^-18. A float would change the money.
const POINT=10n**18n;
// Beside the box for an amount stands the same sign as in front of every amount.
const sign=currency=>currency==='BDT' ? '৳' : currency;
const whole=value=>{
  const [,n,f='']=/^(\d+)(?:\.(\d{1,18}))?$/.exec(value ?? '') ?? [];
  return n===undefined ? null : BigInt(n+f.padEnd(18,'0'));
};
const plain=value=>(String(value/POINT)+'.'+String(value%POINT).padStart(18,'0')).replace(/\.?0+$/,'');
// What the goods in the basket cost. null: something is not filled in, or finer than can be reckoned exactly; the server's own total always follows.
export function basketTotal(lines) {
  let sum=0n;
  for (const {qty,price} of lines) {
    const a=whole(qty), b=whole(price);
    if (!a || b===null || (a*b)%POINT) return null;
    sum+=a*b/POINT;
  }
  return lines.length ? plain(sum) : null;
}
// What goes back to the customer. null: not enough was given, or nothing is written.
export function changeDue(given,amount) {
  const a=whole(given), b=whole(amount);
  return a===null || b===null || a<b ? null : plain(a-b);
}
// A reckoned average has many decimals. From one taka up two are enough to compare with a price; below that every digit counts.
export const shortCost=value=>{ const v=whole(value), cent=POINT/100n; return v===null || v<POINT ? value : plain((v+cent/2n)/cent*cent); };
export const validMoney=(value,zero=false)=>/^(0|[1-9]\d{0,17})(\.\d{1,8})?$/.test(value ?? '') && (zero || /[1-9]/.test(value));
export const validPercent=value=>validMoney(value,true) && whole(value)<=100n*POINT;
// The drawers this person may put money into: their own, and those of others only where the business has chosen so.
export const openTills=book=>book.drawers.filter(d=>d.state==='OPEN' && (d.mine || book.settings?.cash_only_into_own_drawer===false));
const wall=ms=>new Date(ms+6*3600000).toISOString().slice(0,16);  // Dhaka has no daylight saving

const refundSessions=new WeakMap();

export function salesPage(ctx) {
  const {el,t,has,info,num,ws,r,bar,place,catalog,read,current,draw,asOfRow,uuid,displayName,publicName,unitName,code,stamp,money,
    latinDigits,dhakaInstant,validRequestQuantity,attempts,options,cache}=ctx;
  const page=deskOps[r.op];
  const key=['sales',ws.tenant_id,ws.scope_id,r.business,r.site,page,r.record].join('/');
  let state=cache.get(key);
  // A draft survives leaving the page. What the server said does not.
  if (state?.signal?.aborted && !state.loading) { state={draft:state.draft}; if (!state.draft.pick) delete state.draft.pick; }   // a link to a bill opens that bill again
  state ??= {draft:{}};
  if (state.signal!==ctx.signal && !state.loading) state.signal=ctx.signal;
  cache.set(key,state);
  const draft=state.draft;
  const active=()=>current() && cache.get(key)===state;
  const offline=()=>!!options.offline?.();
  const lists=catalog.screens ?? {}, groups={counter:[catalog.screens?.sales_counter,lists.b04_tenders],money:[lists.b04_tenders,catalog.screens?.customer_advance,lists.b04_bank],prices:[catalog.screens?.sales_setup],
    choices:[lists.sales_setup],drawer:[catalog.screens?.cash_drawers],day:[],voucher:[catalog.screens?.sale_return,lists.b04_bank]}[page];
  const on=op=>catalog.ops[op]?.kind==='command' && catalog.ops[op].outcome==='SUPPORTED' && groups.some(g=>g?.ops?.includes(op));
  const button=(name,onclick,more={})=>el('button',{type:'button',className:'ap-button',text:t(name),onclick,...more});
  const digits=value=>code(String(value));
  if (options.languagePicker) bar.append(options.languagePicker());
  const alert=el('div',{role:'alert'});
  const wrap=(...children)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-desk ap-sales'},el('strong',{text:place}),alert,...children)))];
  const say=(word,params)=>{ alert.replaceChildren(el('p',{className:'ap-note',text:t(word,params)})); alert.scrollIntoView?.({block:'nearest'}); return null; };

  async function work(run) {
    if (!active() || state.loading) return;
    Object.assign(state,{loading:true,error:null});
    draw();
    try { await run(); }
    catch (error) {
      const reply=error?.reply, failure=error?.failure;
      if (reply || error?.sent) state.error={word:!reply || reply.status>=500 ? 'ap.desk.unknown' : reply.status===403 ? 'ap.denied'
        : reply.body?.reason ? salesRefusal(reply.body.reason,has) : 'ap.no.other',
        ref:reply && ['HTTP '+reply.status,reply.body?.code,reply.body?.reason].filter(Boolean).join(' · ')};
      else state.error={word:[401,403].includes(failure?.failed) ? 'ap.denied' : failure?.reason ? salesRefusal(failure.reason,has) : 'ws.err.unavailable',
        ref:failure && ['HTTP '+failure.failed,failure.code,failure.reason].filter(Boolean).join(' · '),read:true};
      if (error?.hand) {
        if (reply.body?.reason==='cash_shift_state') state.error.word='ap.sale.no.hand';   // one of the two drawers, and the page now shows which
        if (error.unsure) { draft.unsure=true; state.error.word='ap.sale.handUnsure'; }   // an earlier sending may have written it: said until the list was looked at
        try { await PAGES[page].load(); } catch { state.error.read=true; }
      }
    }
    state.loading=false;
    if (active()) draw();
  }
  const ask=(op,input={},scope_id=ws.scope_id)=>read({...ws,scope_id},op,input,undefined,ctx.signal);
  const scopeOf=(kind,id)=>ownScope(ask,catalog,kind,id);
  // The server's own time: the moment of the last read and what has passed here since, whatever the clock of this device says. Money from a customer
  // carries no time at all: the server dates it.
  const saw=body=>{ state.seen={at:Date.parse(body.as_of),here:performance.now()}; return body; };
  const clock=(ahead=0)=>new Date(state.seen.at+performance.now()-state.seen.here+ahead).toISOString();

  // One confirmed step. Without an answer the same words are sent again with the same key, and nothing else can be done meanwhile: a second sale is
  // never made by pressing twice. `after` says what follows each command.
  async function step(op,input,scope) {
    if (offline()) throw {failure:{failed:0}};
    const again=!!draft.pending;
    draft.pending={op,input,scope};
    const attempt={}, reply=await sendAttempt(attempt,ctx.post,op,{...ws,scope_id:scope},input,attempts);
    if (attempt.result!=='ap.saved') {
      if (reply && reply.status<500) {
        delete draft.pending;
        // Refused, maybe after an answer that was lost: nothing says that the cash is not written yet. The drawer is read anew before anybody records it again.
        if (handOps.includes(op)) { delete draft.hand; state.book=null; throw {sent:true,reply,hand:true,unsure:op==='b04_record_cash_handover' && (again || reply.status<400)}; }
      }
      throw {sent:true,reply};
    }
    delete draft.pending;
    await after[op](reply.body.receipt,input,scope);
  }
  const go=(op,input,scope)=>void work(()=>step(op,input,scope));

  const field=(id,label,control,hint)=>el('div',{className:'ap-field ap-group'},el('div',{className:'ap-field-title'},el('label',{for:id,text:label})),
    control,hint?el('small',{text:hint}):null);
  const select=(id,list,value,change,first=t('ap.choose'),label)=>el('select',{id,...(label?{'aria-label':label}:{}),onchange:e=>{change(e.target.value);}},
    first===null?null:el('option',{value:'',text:first}),list.map(([v,text])=>el('option',{value:v,text,selected:v===value})));
  const numeric=(id,value,change,more={})=>el('input',{id,type:'text',inputmode:'decimal',autocomplete:'off',value:code(value ?? ''),...more,oninput:e=>{
    const input=e.target, at=input.selectionStart, text=latinDigits(input.value).trim();
    change(text);
    input.value=code(text);
    input.setSelectionRange(at,at);
  }});
  const submit=(text,run,more={})=>el('button',{type:'button',className:'ap-button ap-buy-send',text,disabled:offline(),onclick:run,...more});
  const facts=pairs=>el('dl',{className:'ap-desk-facts'},pairs.filter(([,v])=>v).flatMap(([k,v])=>[el('dt',{text:t(k)}),el('dd',{text:v})]));
  const good=(word,params,...rest)=>el('section',{className:'ap-note ap-desk-done',role:'status'},el('div',{className:'ap-form'},el('strong',{text:t(word,params)}),...rest));
  const again=()=>state.seen ? asOfRow(new Date(state.seen.at),()=>void work(()=>PAGES[page].load())) : button('ap.again',()=>void work(()=>PAGES[page].load()));

  // ------------------------------------------------------------------ which shop, and what the server says of it
  const oneSite=()=>r.site ?? state.draft.site ?? (ctx.sites.length===1 ? ctx.sites[0].id : null);
  const siteField=()=>r.site || ctx.sites.length<2 ? null : field('site',t('ap.site'),select('site',ctx.sites.map(x=>[x.id,displayName(x.name,'ap.site')]),state.site,
    id=>{ state.draft={site:id}; state.done=null; void work(()=>PAGES[page].load()); }));
  // A long list of customers is cut by the server, and it says so. A name finds the others.
  const findPerson=(more,find)=>{
    if (!more && !draft.who) return null;
    const seek=()=>{ draft.who=find.value.trim().slice(0,100); state.done=null; void work(()=>PAGES[page].load()); };
    find=el('input',{id:'who',type:'search',value:draft.who ?? '',onkeydown:e=>{ if (e.key==='Enter') seek(); }});
    return [field('who',t('ap.sale.findCustomer'),find,more ? t('ap.sale.moreCustomers',{n:num(more)}) : null),button('ap.screen.O28',seek)];
  };
  // A customer who is not there yet: whoever may add one is led to that form, anybody else is told whom to ask.
  const askAdd=async()=>{ state.mayAdd=catalog.ops.my_authority?.outcome!=='SUPPORTED'
    || (await ask('my_authority',{actions:['RegisterParty']})).rows.some(x=>x.action_key==='RegisterParty' && x.allowed===true); };
  const addPerson=()=>state.mayAdd ? ctx.open({level:'b',business:r.business,hub:'PARTIES',screen:'B10',op:'register_party'},t('ap.sale.addCustomer')) : el('p',{text:t('ap.sale.askCustomer')});
  // The money of an advance has a name on it. The customer of the nameless sales has none.
  const named=()=>state.book.customers.filter(x=>x.credit), nobodyNamed=()=>!named().length && !state.book.customers_more && !draft.who && !draft.leave?.who;
  async function shopRead(op) {
    Object.assign(state,{ready:true,site:oneSite(),scope:null,book:null});
    if (!state.site) return;
    state.scope=await scopeOf('SITE',state.site);
    if (!state.scope) return;
    const body=saw(await ask(op,{business_id:r.business,site_id:state.site,...(op==='sales_counter' && state.draft.who?{find:state.draft.who}:{})},state.scope));
    if (!body.complete || !Array.isArray(body.drawers) || !Array.isArray(body.missing)) throw Error();
    state.book=body;
  }
  const noShop=()=>!state.site ? wrap(ctx.sites.length ? siteField() : t('ap.sitesNone'))
    : !state.scope ? wrap(siteField(),el('p',{className:'ap-note',text:t('ap.desk.noPlace')}),button('ap.again',()=>void work(()=>PAGES[page].load()))) : null;
  // What still has to be set up, with the page where it is done.
  const missingWord=key=>key.startsWith('ACCOUNT_ROLE_UNASSIGNED:') ? t('ap.sale.lack.role',{name:t('ap.role.'+key.split(':')[1])})
    : t('ap.sale.lack.'+({PRICE_LIST_MISSING:'price',SALES_SETTINGS_MISSING:'settings',SELL_FROM_MISSING:'from',BUSINESS_TIMEZONE_HELD:'zone',
      SALE_POLICY_HELD:'policy',CASH_TENDER_POLICY_HELD:'policy'}[key] ?? 'site'));
  const lacking=list=>list.length ? el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.lack.title')}),
    el('ul',{},[...new Set(list.map(missingWord))].map(text=>el('li',{text}))),
    list.some(x=>['PRICE_LIST_MISSING','SALES_SETTINGS_MISSING','SELL_FROM_MISSING'].includes(x))
      ? ctx.open({level:'b',business:r.business,hub:'SALES',screen:'B32'},t('ap.screen.B32')) : null) : null;
  const tillName=d=>t(d.mine?'ap.sale.myDrawer':'ap.sale.otherDrawer')+' · '+stamp(d.opened_at);
  // A shift ID is the only binding. Labels determine whether a person can
  // distinguish the choices, never which drawer replaces a previous choice.
  const counterChoices=tills=>{
    if (state.book.site_id!==state.site || state.book.business_id!==r.business) return [];
    const ids=new Set(), labels=new Set(), duplicates=new Set();
    const rows=tills.map(d=>[d.cash_shift_id,tillName(d)]);
    for (const [id,label] of rows) {
      if (ids.has(id)) duplicates.add(id);
      if (labels.has(label)) duplicates.add(label);
      ids.add(id);
      labels.add(label);
    }
    return rows.filter(([id,label])=>id && !duplicates.has(id) && !duplicates.has(label));
  };
  const counterField=tills=>{
    const choices=counterChoices(tills);
    // undefined is a fresh visit. An empty choice must stay empty across reads.
    if (draft.till===undefined && tills.length===1 && choices.length===1) draft.till=choices[0][0];
    if (!choices.some(([id])=>id===draft.till)) {
      if (draft.till!==undefined || tills.length) draft.till='';
      delete draft.keep;
    }
    if (!tills.length || (draft.till && tills.length===1)) return null;
    return field('till',t('ap.sale.drawer'),select('till',choices,draft.till,id=>{ draft.till=id; }));
  };
  // Recheck before a new command, including confirmation of retained change.
  // Unknown outcomes use the existing pending step with its original key.
  const counterSend=(op,input)=>{
    const {site,scope}=state, shift=input.cash_shift_id;
    if (!shift) return say('ap.choose');
    void work(async()=>{
      await counter.load();
      if (!active() || scope!==state.scope || site!==state.site || !state.book ||
          shift!==draft.till || !counterChoices(openTills(state.book)).some(([id])=>id===shift)) {
        draft.till='';
        delete draft.keep;
        return;
      }
      await step(op,input,scope);
    });
  };
  const tillField=()=>{
    const tills=openTills(state.book);
    if (!tills.some(d=>d.cash_shift_id===draft.till)) draft.till=tills[0]?.cash_shift_id;
    return tills.length>1 ? field('till',t('ap.sale.drawer'),select('till',tills.map(d=>[d.cash_shift_id,tillName(d)]),draft.till,id=>{ draft.till=id; },null)) : null;
  };
  const noTill=()=>openTills(state.book).length ? null : el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.noDrawer')}),
    el('p',{text:t(state.book.drawers.some(d=>d.mine && d.state==='HELD')?'ap.sale.drawerHeld':'ap.sale.noDrawerWhy')}),
    catalog.ops.cash_drawers ? ctx.open({level:'s',business:r.business,site:state.site,hub:'MONEY',screen:'S13',op:'b04_manage_cash_shift'},t('ap.read.b04_manage_cash_shift')) : null);

  // ------------------------------------------------------------------ money for one bill
  // What stays when a customer gives more than is owed. It needs a name that can be asked for it, the choice of the business and an account.
  const keeps=bill=>bill.named && state.book.settings?.customer_advance_allowed && !state.book.advance_missing?.length && on('b04_record_cash_tender');
  const less=(a,b)=>whole(a)<whole(b) ? a : b;
  // What this customer left here earlier pays the bill first. No cash moves, so no drawer is asked for.
  const useAdvance=bill=>!on('use_customer_advance') || !bill.open_item_id ? [] : (state.book.advances ?? []).filter(x=>x.customer_id===bill.customer_id && x.currency===bill.currency).map(x=>
    el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.advance')+' '+money(x.left,x.currency)}),el('small',{className:'ap-card-note',text:stamp(x.taken_at)}),
      submit(t('ap.sale.useAdvance',{n:money(less(x.left,bill.owed),x.currency)}),()=>{
        draft.bill={order_id:bill.order_id,order_code:bill.order_code,currency:bill.currency,used:true};
        go('use_customer_advance',{open_item_id:bill.open_item_id,tender_id:x.tender_id,amount:less(x.left,bill.owed),currency:x.currency},state.scope);
      })));
  function payForm(bill,till) {
    if (draft.keep) return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.keepAsk',{n:money(draft.keep,bill.currency)})}),el('p',{text:t('ap.sale.keepWhy')}),
      submit(t('ap.sale.keepYes'),()=>{ const keep=draft.keep; delete draft.keep; pay(bill,draft.amount,keep); }),button('ap.back',()=>{ delete draft.keep; draw(); }));
    const amount=draft.amount ??= bill.owed;
    const back=el('strong',{className:'ap-desk-total ap-kpi-n','aria-live':'polite'});
    const reckon=()=>{ const n=draft.given ? changeDue(draft.given,draft.amount) : null; back.textContent=n===null ? '' : t('ap.sale.change')+' '+money(n,bill.currency); };
    reckon();
    return [till,field('amount',t('ap.sale.amount')+' · '+sign(bill.currency),numeric('amount',amount,value=>{ draft.amount=value; reckon(); })),
      field('given',t('ap.sale.given'),numeric('given',draft.given,value=>{ draft.given=value; reckon(); }),t('ap.sale.givenHint')),back,
      submit(t('ap.sale.take'),()=>{
        if (!validMoney(draft.amount)) return say('ap.sale.amountRule');
        if (draft.given && changeDue(draft.given,draft.amount)===null) return say('ap.sale.givenRule');
        if (whole(draft.amount)<=whole(bill.owed)) return pay(bill,draft.amount);
        if (page==='counter' && !draft.till) return say('ap.choose');
        if (!keeps(bill)) return say('ap.sale.no.more');
        if (page==='money') return collect(bill,draft.amount);
        draft.keep=changeDue(draft.amount,bill.owed);
        draw();
      })];
  }
  const pay=(bill,amount,keep)=>{
    if (page==='money') return collect(bill,amount,keep);
    draft.bill={order_id:bill.order_id,order_code:bill.order_code,currency:bill.currency,keep,change:draft.given ? changeDue(draft.given,amount) : null};
    const send=page==='counter' ? counterSend : go;
    send('b04_record_cash_tender',{cash_shift_id:draft.till,order_id:bill.order_id,amount,currency:bill.currency,...(keep?{advance_amount:keep}:{})},state.scope);
  };
  const billFacts=bill=>facts([['ap.sale.voucher',code(bill.order_code)],['ap.sale.customer',displayName(bill.customer_label,'ap.sale.customer')],
    ['ap.sale.soldAt',stamp(bill.sold_at)+' · '+t('ap.dhaka')],['ap.desk.total',money(bill.net,bill.currency)],['ap.desk.open',money(bill.owed,bill.currency)]]);
  const voucherLink=id=>ctx.open({...r,op:'sale',record:id},t('ap.sale.seeVoucher'));
  const paidNote=()=>{
    const x=state.done;
    if (x?.given) return good('ap.sale.did.GIVEN');
    if (x && !x.order_id) return good('ap.sale.kept',{name:x.name},facts([['ap.sale.advance',money(x.amount,x.currency)]]));
    return x && good(x.amount===undefined?'ap.sale.soldOnCredit':'ap.sale.paid',{code:code(x.order_code)},
      facts([[x.amount===undefined?'ap.desk.total':x.used?'ap.sale.kind.FROM_ADVANCE':'ap.sale.got',money(x.amount ?? x.net,x.currency)],['ap.sale.kind.ADVANCE',x.keep && money(x.keep,x.currency)]]),x.change ? el('p',{className:'ap-desk-total ap-kpi-n',text:t('ap.sale.change')+' '+money(x.change,x.currency)}) : null,
      voucherLink(x.order_id));
  };

  // ------------------------------------------------------------------ S12: the counter
  const lineKey=x=>x.item_id+'/'+x.uom_id;
  const counter={
    load:()=>shopRead('sales_counter'),
    view() {
      const stop=noShop();
      if (stop) return stop;
      const book=state.book, list=(book.price_list?.lines ?? []).filter(x=>x.on_sale), currency=book.price_list?.currency;
      const byKey=new Map(list.map(x=>[lineKey(x),x]));
      const till=counterField(openTills(book));
      const sold=draft.sold && book.unpaid.find(x=>x.order_id===draft.sold);
      if (sold) return wrap(el('h3',{className:'ap-h',text:t('ap.sale.payNow')}),paidNote(),again(),billFacts(sold),useAdvance(sold),noTill() ?? payForm(sold,till),
        sold.on_credit || !book.settings?.walk_in_unpaid_stops_next_sale ? button('ap.sale.payLater',()=>{ state.done=null; for (const k of ['sold','amount','given','keep']) delete draft[k]; draw(); }) : null);
      const basket=draft.basket ??= [];
      // A product that left the price list leaves the basket too, and the person is told.
      const gone=basket.filter(x=>!byKey.has(x.key));
      if (gone.length) { draft.basket=basket.filter(x=>byKey.has(x.key)); state.gone=true; return counter.view(); }
      const stopped=book.missing.length || !list.length;
      const waiting=book.unpaid.filter(x=>!x.on_credit);
      const head=[siteField(),paidNote(),again(),lacking(book.missing),noTill(),state.gone?el('p',{className:'ap-note',text:t('ap.sale.gone')}):null,
        waiting.length ? el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.waiting',{n:num(waiting.length)})}),
          el('div',{className:'ap-cards'},waiting.slice(0,5).map(x=>billRow(x,()=>{ draft.sold=x.order_id; for (const k of ['amount','given','keep']) delete draft[k]; state.done=null; draw(); })))) : null,
        book.give_back?.length ? el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.owedBack',{n:num(book.give_back_count)})}),el('ul',{className:'ap-rows'},book.give_back.slice(0,5).map(x=>
          el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:code(x.order_code)}),el('small',{className:'ap-card-note',text:displayName(x.customer_label,'ap.sale.customer')+' · '+money(x.amount,x.currency)})),
            voucherLink(x.order_id))))) : null];
      if (stopped || !on('commit_order')) return wrap(...head,!book.missing.length && !list.length ? t('ap.sale.nothing') : null,on('commit_order')?null:t('ap.denied'));
      // Whoever was chosen stays chosen, also when the list now shows other names.
      const walkIn=book.walk_in?.id, chosen=draft.customer, buyer=chosen?.id ?? walkIn;
      const people=chosen && !book.customers.some(x=>x.id===chosen.id) ? [chosen,...book.customers] : book.customers;
      const cut=whole(book.settings.max_discount_percent)>0n;
      const priced=()=>basket.map(x=>({qty:x.qty,price:x.price || byKey.get(x.key).unit_price}));
      const sumText=()=>{ const n=basketTotal(priced()); return n===null ? '' : t('ap.desk.total')+' '+money(n,currency); };
      const sum=el('strong',{className:'ap-desk-total ap-kpi-n','aria-live':'polite'}), reckon=()=>{ sum.textContent=sumText(); };
      const rows=el('div',{className:'ap-group'});
      // A repeated product and the two step buttons edit the same item/unit.
      // Never turn an unfinished draft into a starting quantity of zero.
      const stepQuantity=(index,delta)=>{
        const line=basket[index];
        const current=validRequestQuantity(line.qty) ? whole(line.qty) : null;
        const next=current===null ? null : current+delta;
        if (next===null || (next>0n && !validRequestQuantity(plain(next)))) {
          const qty=rows.querySelector('#line-'+index+'-qty');
          const note=rows.querySelector('#line-'+index+'-rule');
          note.hidden=false; note.textContent=t('ap.qtyRule');
          qty.setAttribute('aria-describedby',note.id);
          qty.focus();
          qty.scrollIntoView({block:'center'});
          return;
        }
        if (next<=0n) basket.splice(index,1);
        else line.qty=plain(next);
        drawBasket();
      };
      const drawBasket=()=>{
        rows.replaceChildren(...(basket.length ? basket.map((x,i)=>{
          const line=byKey.get(x.key), id='line-'+i+'-', name=displayName(line.item_label);
          const note=el('div',{id:id+'rule',role:'alert',hidden:true});
          const qty=numeric(id+'qty',x.qty,value=>{
            note.hidden=true; note.replaceChildren();
            qty.removeAttribute('aria-describedby');
            x.qty=value;
            reckon();
          });
          return el('fieldset',{className:'ap-buy-line'},el('legend',{text:name}),
            el('div',{className:'ap-group ap-step'},button('ap.sale.less',()=>stepQuantity(i,-POINT),{text:'−','aria-label':t('ap.sale.less')+' · '+name}),
              field(id+'qty',t('ws.field.qty')+' · '+unitName(line.unit)+' × '+money(line.unit_price,currency),qty),
              button('ap.sale.more',()=>stepQuantity(i,POINT),{text:'+','aria-label':t('ap.sale.more')+' · '+name})),
            note,cut ? field(id+'price',t('ap.sale.lower'),numeric(id+'price',x.price,value=>{ x.price=value; reckon(); }),t('ap.sale.lowerHint',{n:digits(book.settings.max_discount_percent)})) : null,
            button('ap.removeItem',()=>{ basket.splice(i,1); drawBasket(); }));
        }) : [el('p',{className:'ap-card-note',text:t('ap.sale.empty')})]));
        reckon();
      };
      const goods=el('div',{className:'ap-cards ap-goods'});
      const drawGoods=()=>{
        const query=latinDigits((draft.find ?? '').trim().toLowerCase());
        const found=list.filter(x=>!query || latinDigits(displayName(x.item_label).toLowerCase()).includes(query));
        goods.replaceChildren(...(found.length ? found.slice(0,60).map(x=>el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{
          const index=basket.findIndex(b=>b.key===lineKey(x));
          state.done=null; state.gone=false; alert.replaceChildren();
          if (index!==-1) return stepQuantity(index,POINT);
          basket.push({key:lineKey(x),qty:'1'});
          drawBasket();
        }},el('span',{className:'ap-row-name'},el('strong',{text:displayName(x.item_label)}),
          el('small',{className:'ap-card-note',text:money(x.unit_price,currency)+' / '+unitName(x.unit)})))) : [el('p',{text:t('ap.empty')})]));
        if (found.length>60) goods.append(el('p',{className:'ap-card-note',text:t('ap.sale.narrow',{n:num(found.length-60)})}));
      };
      const sell=cash=>{
        if (!basket.length) return say('ap.sale.empty');
        for (const x of basket) {
          if (!validRequestQuantity(x.qty)) return say('ap.qtyRule');
          if (x.price && !validMoney(x.price,true)) return say('ap.sale.amountRule');
        }
        draft.cash=cash;
        counterSend('commit_order',{customer_id:buyer,price_version_id:book.price_list.id,cash_shift_id:draft.till,currency,channel:'COUNTER',delivery_method:'HAND_OVER',
          order_lines:basket.map((x,i)=>{ const line=byKey.get(x.key); return {line_key:String(i+1),item_id:line.item_id,uom_id:line.uom_id,qty:x.qty,
            ...(x.price && whole(x.price)!==whole(line.unit_price) ? {requested_price:x.price} : {})}; })});
      };
      const tills=openTills(book).length;
      drawGoods(); drawBasket();
      return wrap(...head,el('div',{className:'ap-till'},
        el('section',{className:'ap-card'},el('h3',{className:'ap-h',text:t('ap.itemFlow.goods')}),
          el('input',{type:'search',className:'ap-search',placeholder:t('ap.screen.O28'),'aria-label':t('ap.screen.O28'),value:draft.find ?? '',oninput:e=>{ draft.find=e.target.value; drawGoods(); }}),goods),
        el('section',{className:'ap-card'},el('h3',{className:'ap-h',text:t('ap.sale.basket')}),rows,sum,
          field('customer',t('ap.sale.customer'),select('customer',[[walkIn,displayName(book.walk_in?.label,'ap.sale.walkIn')],...people.map(x=>[x.id,displayName(x.label,'ap.sale.customer')])],buyer,
            id=>{ draft.customer=people.find(x=>x.id===id); draw(); },null)),findPerson(book.customers_more),till,
          tills ? submit(t('ap.sale.cash'),()=>sell(true)) : null,
          tills && chosen?.credit && book.settings.customer_credit_allowed ? button('ap.sale.credit',()=>sell(false),{disabled:offline()}) : null)));
    }};
  const billRow=(x,open)=>el('button',{type:'button',className:'ap-row ap-order',onclick:open},el('span',{className:'ap-row-name'},
    el('strong',{text:code(x.order_code)}),' · ',displayName(x.customer_label,'ap.sale.customer'),el('small',{className:'ap-card-note',text:stamp(x.sold_at)})),
    el('strong',{text:money(x.owed,x.currency)}));

  // ------------------------------------------------------------------ B40, S12: money for a bill that is still open
  // Do not share the advance form's default drawer. A lost choice stays blank
  // even if the next read offers just one replacement.
  const billIdentity=bill=>JSON.stringify([ws.tenant_id,r.business,state.site,state.scope,bill.order_id,
    bill.open_item_id,bill.customer_id,bill.named,bill.currency,bill.owed]);
  const billChoices=bill=>counterChoices(openTills(state.book)).filter(([id])=>{
    const matches=state.book.drawers.filter(d=>d.cash_shift_id===id);
    return matches.length===1 && matches[0].currency===bill.currency;
  });
  function clearChoice() {
    if (draft.collection) draft.collection.shift='';
    delete draft.keep;
  }
  function billField(bill) {
    const identity=billIdentity(bill), choices=billChoices(bill);
    if (!draft.collection || draft.collection.order!==bill.order_id) {
      draft.collection={order:bill.order_id,identity,shift:choices.length===1 && openTills(state.book).length===1 ? choices[0][0] : ''};
    }
    const choice=draft.collection;
    if (choice.identity!==identity) {
      clearChoice();
      choice.identity=identity;
      delete draft.amount;
      delete draft.given;
    }
    if (!choices.some(([id])=>id===choice.shift)) clearChoice();
    if (draft.keep && !keeps(bill)) delete draft.keep;
    return field('till',t('ap.sale.drawer'),select('till',choices,choice.shift,id=>{ choice.shift=id; }));
  }
  // Revalidate both the review and the final click. Only new collections
  // come here. An uncertain command stays on the original pending step.
  function collect(bill,amount,keep) {
    const {shift,identity}=draft.collection, scope=state.scope;
    if (!shift) return say('ap.choose');
    void work(async()=>{
      await moneyPage.load();
      if (!active() || !state.book || draft.pick!==bill.order_id) return;
      const matches=state.book.unpaid.filter(x=>x.order_id===bill.order_id);
      const now=matches[0];
      if (matches.length!==1 || !now.customer_id || !now.currency || !validMoney(now.owed) ||
          identity!==billIdentity(now) || shift!==draft.collection.shift ||
          !billChoices(now).some(([id])=>id===shift) || !on('b04_record_cash_tender')) {
        clearChoice();
        return;
      }
      if (whole(amount)>whole(now.owed)) {
        if (!keeps(now)) return clearChoice();
        const extra=changeDue(amount,now.owed);
        if (!keep) { draft.keep=extra; return; }
        if (extra!==keep) return clearChoice();
      } else if (keep) return clearChoice();
      draft.bill={order_id:now.order_id,order_code:now.order_code,currency:now.currency,keep,
        change:draft.given ? changeDue(draft.given,amount) : null};
      await step('b04_record_cash_tender',{cash_shift_id:shift,order_id:now.order_id,amount,
        currency:now.currency,...(keep?{advance_amount:keep}:{})},scope);
    });
  }
  const moneyPage={
    async load() {
      try {
        await shopRead('sales_counter');
        if (state.book && (state.book.site_id!==state.site || state.book.business_id!==r.business)) {
          state.book=null;
          throw {failure:{failed:403}};
        }
      } catch (error) {
        clearChoice();
        throw error;
      }
      if (!state.book) clearChoice();
    },
    view() {
      const stop=noShop();
      if (stop) return stop;
      const {unpaid,unpaid_count}=state.book, bill=unpaid.find(x=>x.order_id===(draft.pick ??= r.record));
      if (bill) {
        const till=billField(bill);
        return wrap(paidNote(),billFacts(bill),useAdvance(bill),noTill() ?? (on('b04_record_cash_tender') ? payForm(bill,till) : t('ap.denied')),
          draft.keep ? null : button('ap.back',()=>{ draft.pick=''; for (const k of ['amount','given','keep']) delete draft[k]; state.error=state.done=null; draw(); }));
      }
      if (draft.pick) clearChoice();
      const kept=(state.book.advances ?? []).find(x=>x.id===draft.advance);
      if (kept) return wrap(advanceCard(kept),button('ap.back',()=>{ delete draft.advance; delete draft.asking; state.error=null; draw(); }));
      if (draft.leave) return leaveForm();
      return wrap(siteField(),paidNote(),again(),noTill(),el('p',{className:'ap-lead',text:t('ap.sale.pickBill')}),
        unpaid.length ? el('div',{className:'ap-cards'},unpaid.map(x=>billRow(x,()=>{ draft.pick=x.order_id; for (const k of ['amount','given','keep']) delete draft[k]; state.done=null; draw(); }))) : t('ap.sale.noBill'),
        unpaid_count>unpaid.length ? el('p',{className:'ap-card-note',text:t('ap.sale.moreBills',{n:num(unpaid_count-unpaid.length)})}) : null,heldMoney());
    }};
  // The customers' money this shop holds. Each amount is one cash of one moment; what is left of it can be used for a bill or goes back whole.
  function heldMoney() {
    const {advances,advances_count,settings,advance_missing}=state.book;
    if (!advances || !settings?.customer_advance_allowed && !advances.length) return null;
    const take=settings?.customer_advance_allowed && on('b04_record_cash_tender') && openTills(state.book).length;
    return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.advances',{n:num(advances_count)})}),
      advances.length ? el('div',{className:'ap-cards'},advances.map(x=>el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ draft.advance=x.id; state.done=null; draw(); }},
        el('span',{className:'ap-row-name'},el('strong',{text:displayName(x.customer_label,'ap.sale.customer')}),el('small',{className:'ap-card-note',text:stamp(x.taken_at)}),
          x.requests.length ? el('span',{className:'ap-chip',text:t('ap.desk.asked.'+x.requests[0].state)}) : null),el('strong',{text:money(x.left,x.currency)})))) : null,
      advances_count>advances.length ? el('p',{className:'ap-card-note',text:t('ap.sale.moreBills',{n:num(advances_count-advances.length)})}) : null,
      !take ? null : advance_missing.length ? advance_missing.map(k=>el('p',{className:'ap-card-note',text:missingWord(k)})) : button('ap.sale.leave',()=>{ draft.leave={}; state.done=null; if (nobodyNamed()) void work(askAdd); else draw(); }));
  }
  // Money before any sale: whose it is, and how much. The customer's name is the paper.
  function leaveForm() {
    const mine=draft.leave, people=named(), all=mine.who && !people.some(x=>x.id===mine.who.id) ? [mine.who,...people] : people;
    const currency=state.book.drawers.find(d=>d.cash_shift_id===draft.till)?.currency ?? openTills(state.book)[0]?.currency;
    const back=button('ap.back',()=>{ delete draft.leave; state.error=null; draw(); });
    if (nobodyNamed()) return wrap(el('strong',{text:t('ap.sale.leave')}),el('p',{className:'ap-note',text:t('ap.sale.needName')}),addPerson(),again(),back);
    return wrap(el('strong',{text:t('ap.sale.leave')}),el('p',{text:t('ap.sale.keepWhy')}),
      noTill() ?? [field('customer',t('ap.sale.customer'),select('customer',all.map(x=>[x.id,displayName(x.label,'ap.sale.customer')]),mine.who?.id,id=>{ mine.who=all.find(x=>x.id===id); })),findPerson(state.book.customers_more),
        tillField(),field('amount',t('ap.sale.amount')+' · '+sign(currency),numeric('amount',mine.amount,value=>{ mine.amount=value; })),
        submit(t('ap.sale.take'),()=>{
          if (!mine.who) return say('ap.sale.whoRule');
          if (!validMoney(mine.amount)) return say('ap.sale.amountRule');
          draft.bill={name:displayName(mine.who.label,'ap.sale.customer'),currency};
          go('b04_record_cash_tender',{cash_shift_id:draft.till,party_id:mine.who.id,amount:mine.amount,currency,advance_amount:mine.amount},state.scope);
        })],back);
  }
  // The rest goes back whole, after another person allowed exactly that. What was asked comes back with the advance.
  function advanceCard(x) {
    const q=draft.asking ? null : x.requests.find(a=>a.mine && !a.outdated) ?? x.requests.find(a=>!a.outdated) ?? x.requests[0], can=on('request_advance_refund_approval');
    const ask=()=>go('request_advance_refund_approval',{refund_id:x.id,original_tender_id:x.tender_id,amount:x.left,currency:x.currency,valid_until:clock(86400000)},ws.scope_id);
    return [el('section',{className:'ap-card'},el('strong',{text:displayName(x.customer_label,'ap.sale.customer')}),facts([['ap.sale.advanceTaken',stamp(x.taken_at)+' · '+t('ap.dhaka')],['ap.sale.got',money(x.amount,x.currency)],['ap.sale.advance',money(x.left,x.currency)]]),
        Number(x.owes)>0 ? el('p',{className:'ap-note',text:t('ap.sale.owesHere',{n:money(x.owes,x.currency)})}) : null),
      q ? el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.giveBack')+' '+money(q.refund.amount,x.currency)}),el('span',{className:'ap-chip',text:t('ap.desk.asked.'+q.state)}),
        q.outdated ? el('p',{className:'ap-note',text:t('ap.sale.advanceOutdated')}) : q.approver_involved ? el('p',{className:'ap-note',text:t('ap.sale.advanceInvolved')})
          : q.can_finish && on('b04_record_verified_refund') ? noTill() ?? [tillField(),submit(t('ap.sale.giveNow',{n:money(q.refund.amount,x.currency)}),()=>go('b04_record_verified_refund',{...q.refund,cash_shift_id:draft.till},state.scope))]
          : el('p',{className:'ap-card-note',text:t(q.mine ? 'ap.desk.waitingWhy' : 'ap.desk.askerFinishes')}),
        q.can_finish || q.outdated ? null : button('ap.desk.checkApproval',()=>void work(()=>moneyPage.load())),
        can && (q.outdated || q.approver_involved) ? button('ap.desk.askNew',()=>{ draft.asking=true; draw(); }) : null)
      : can ? el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.giveBack')}),el('p',{text:t('ap.sale.advanceBackWhy')}),submit(t('ap.desk.ask'),ask)) : null];
  }

  // ------------------------------------------------------------------ B32: the price list
  async function setupRead(price_rule_id) {
    state.ready=true;
    state.scope=await scopeOf('BUSINESS',r.business) ?? ws.scope_id;
    const body=saw(await ask('sales_setup',{business_id:r.business,...(price_rule_id?{price_rule_id}:{}),...(page==='choices' && draft.who?{find:draft.who}:{})},state.scope));
    if (!body.complete || !(body.lists===null || Array.isArray(body.lists))) throw Error();
    state.setup=body;
  }
  // A replacement is a whole list. The product picker can be paged independently
  // of its prices, so prove every pair against the list's own count and the picker.
  const sourceList=(lists,replaces)=>{
    const today=lists.find(x=>x.state==='IN_FORCE'), waiting=lists.find(x=>x.state==='SCHEDULED');
    return replaces ? today ?? waiting : waiting ?? today;
  };
  // api.price_lists returns at most 200 headers. At the boundary we cannot
  // prove the active and waiting versions are both visible.
  function priceBase(setup,replaces) {
    const {business_id,price_scope_id,lists,items,lines,shown,currency}=setup;
    if (setup.complete!==true || !business_id || business_id!==r.business || !price_scope_id || price_scope_id!==state.scope ||
        !currency || !Array.isArray(lists) || lists.length>=200 || !Array.isArray(items) ||
        !Number.isSafeInteger(setup.items_more) || setup.items_more<0) return null;
    if (lists.some(x=>!x?.price_rule_id || !['IN_FORCE','SCHEDULED','DRAFT','STALE','PAST','REPLACED'].includes(x.state)) ||
        new Set(lists.map(x=>x.price_rule_id)).size!==lists.length) return null;
    const waiting=lists.filter(x=>x.state==='SCHEDULED'), source=sourceList(lists,replaces);
    if (waiting.length>1 || lists.filter(x=>x.state==='IN_FORCE').length>1 || (replaces && !waiting.length) ||
        lists.some(x=>!['DRAFT','STALE'].includes(x.state) && (!Number.isSafeInteger(x.revision) || x.revision<1))) return null;
    const revision=Math.max(0,...lists.map(x=>x.revision ?? 0));
    const latest=sourceList(lists,false);
    if (source ? !source.revision || latest.revision!==revision || shown!==source.price_rule_id ||
        !Array.isArray(lines) || !lines.length || lines.length!==source.line_count : revision || setup.items_more || (!lists.length && (shown || lines?.length))) return null;
    const pairs=new Set();
    for (const item of items) {
      if (!item.item_id || !Array.isArray(item.units)) return null;
      for (const u of item.units) {
        const k=item.item_id+'/'+u.uom_id;
        if (!u.uom_id || pairs.has(k)) return null;
        pairs.add(k);
      }
    }
    const original=new Map();
    for (const line of source ? lines : []) {
      const k=lineKey(line);
      if (!pairs.has(k) || original.has(k) || !validMoney(line.unit_price)) return null;
      original.set(k,line.unit_price);
    }
    const placeKey=JSON.stringify([ws.tenant_id,ws.scope_id,r.business,r.site,price_scope_id,currency]);
    const identity=JSON.stringify([placeKey,
      source?.price_rule_id,source?.revision,source?.state,latest?.price_rule_id,revision,replaces,
      [...original].sort(([a],[b])=>a.localeCompare(b))]);
    return {identity,placeKey,revision,price_scope_id,original,pairs};
  }
  function priceEdit(base,replaces) {
    const {identity,placeKey,revision,price_scope_id,original}=base;
    return {identity,placeKey,revision,price_scope_id,original,replaces,rows:Object.fromEntries(original)};
  }
  async function readPriceSource(edit) {
    await setupRead();
    const source=state.setup.lists && sourceList(state.setup.lists,edit.replaces);
    if (source && source.price_rule_id!==state.setup.shown) await setupRead(source.price_rule_id);
  }
  const pricePairsPresent=(edit,base)=>Object.keys(edit.rows).every(k=>!edit.rows[k] || base.pairs.has(k));
  const matchesPriceEdit=(edit,base)=>base && edit.identity===base.identity && pricePairsPresent(edit,base);
  async function savePrices(edit,input) {
    if (draft.edit!==edit || !on('prepare_price_list')) return;
    await readPriceSource(edit);
    if (!active() || ctx.signal?.aborted || draft.edit!==edit) return;
    const base=priceBase(state.setup,edit.replaces);
    if (!matchesPriceEdit(edit,base)) {
      if (draft.pending) draft.pending.inspect=true;
      state.error={word:'ap.sale.no.price'};
      return;
    }
    await step('prepare_price_list',input,edit.price_scope_id);
  }
  const listState=x=>has('ap.sale.list.'+x) ? t('ap.sale.list.'+x) : '';
  const prices={
    async load() {
      if (!draft.edit) return setupRead(draft.shown);
      await readPriceSource(draft.edit);
      if (draft.pending) draft.pending.inspect=!matchesPriceEdit(draft.edit,priceBase(state.setup,draft.edit.replaces));
      state.inspect=false;
    },
    view(inspect=false) {
      const {lists,lines,items,shown,currency,settings}=state.setup;
      if (!lists) return wrap(t('ap.denied'),again());
      if (inspect && ((shown && !Array.isArray(lines)) || state.setup.business_id!==r.business || state.setup.price_scope_id!==draft.edit.price_scope_id ||
          state.scope!==draft.edit.price_scope_id)) return wrap(t('ap.sale.no.price'),again());
      if (draft.edit && !inspect) return prices.form();
      const top=Math.max(0,...lists.map(x=>Number(x.revision ?? 0)));
      const now=lists.find(x=>x.price_rule_id===shown), second=settings?.price_needs_second_person;
      const start=!inspect && now?.state==='DRAFT' && on('approve_price') ? second && now.prepared_by_me ? el('p',{className:'ap-note',text:t('ap.sale.secondPerson')})
        : [field('from',t('ap.sale.startAt')+' · '+t('ap.dhaka'),el('input',{id:'from',type:'datetime-local',value:draft.from ?? '',min:wall(state.seen.at),oninput:e=>{ draft.from=e.target.value; }}),t('ap.sale.startHint')),
          submit(t('ap.sale.publish'),()=>{
            // The first list may start at once. A later one starts after the list before it, so a minute is left for this step itself.
            const chosen=draft.from ? dhakaInstant(draft.from) : null, from=chosen ? chosen.toISOString() : clock(top ? 60000 : 0);
            if (draft.from && (!chosen || chosen.toISOString()<=clock())) return say('ap.desk.fromRule');
            go('approve_price',{scope_id:state.setup.price_scope_id,price_rule_id:now.price_rule_id,effective_from:from,proof_id:now.proof_id},state.scope);
          })] : null;
      const waiting=lists.find(x=>x.state==='SCHEDULED');
      // The next list is made from the last published one, so that one's lines are the ones to change. A list that takes the place of a waiting one is made
      // from the prices of today.
      const writer=(word,replaces)=>button(word,()=>{
        const from=sourceList(lists,replaces);
        void work(async()=>{
          if (from && from.price_rule_id!==shown) await setupRead(from.price_rule_id);
          const base=priceBase(state.setup,replaces);
          if (!base || from?.price_rule_id!==sourceList(state.setup.lists,replaces)?.price_rule_id) {
            state.error={word:'ap.sale.no.price'};
            return;
          }
          draft.edit=priceEdit(base,replaces);
          state.done=null;
        });
      });
      const write=!inspect && on('prepare_price_list') ? [writer(lists.length?'ap.sale.newList':'ap.sale.firstList',false),waiting ? writer('ap.sale.replaceList',true) : null] : null;
      const instead=now?.state==='DRAFT' && now.replaces_waiting && waiting ? el('p',{className:'ap-note',text:t('ap.sale.replaceNote',{date:stamp(waiting.effective_from)})}) : null;
      return wrap(inspect ? el('p',{className:'ap-note',text:t('ap.sale.no.price')}) : state.done ? good('ap.sale.'+state.done) : null,again(),write,
        !lists.length ? el('p',{className:'ap-lead',text:t('ap.sale.noList')}) : null,
        now ? el('section',{className:'ap-card'},el('strong',{text:listState(now.state)}),facts([['ap.sale.startAt',now.effective_from?stamp(now.effective_from)+' · '+t('ap.dhaka'):''],
          ['ap.sale.preparedAt',stamp(now.prepared_at)],['ap.sale.note',now.note]]),
          el('ul',{className:'ap-rows'},lines.slice(0,state.all?lines.length:50).map(x=>el('li',{className:'ap-report-row'},el('strong',{text:displayName(x.item_label)}),
            el('div',{className:'ap-balances'},el('strong',{text:money(x.unit_price,currency)+' / '+unitName(x.unit)}),
              x.cost ? el('span',{text:t('ap.sale.cost')+' '+money(shortCost(x.cost),currency)}) : null,x.below_cost ? el('span',{className:'ap-chip',text:t('ap.sale.belowCost')}) : null)))),
          !state.all && lines.length>50 ? button('ap.moreRows',()=>{ state.all=true; draw(); },{text:t('ap.moreRows',{n:num(lines.length-50)})}) : null,instead,start) : null,
        lists.length>1 || lists.length===1 && !now ? [el('h3',{className:'ap-h',text:t('ap.sale.lists')}),el('div',{className:'ap-cards'},lists.filter(x=>x.price_rule_id!==shown).slice(0,20).map(x=>
          el('button',{type:'button',className:'ap-row ap-order',onclick:()=>{ draft.shown=x.price_rule_id; delete draft.from; state.all=false; state.done=null; void work(()=>setupRead(draft.shown)); }},
            el('span',{className:'ap-row-name'},el('strong',{text:t('ap.desk.rows',{n:num(x.line_count)})}),el('small',{className:'ap-card-note',text:stamp(x.effective_from ?? x.prepared_at)})),
            el('span',{className:'ap-chip',text:listState(x.state)}))))].flat() : null);
    },
    form() {
      const setup=state.setup, {items,items_more,lists,currency}=setup, edit=draft.edit;
      const back=button('ap.back',()=>{ delete draft.edit; delete draft.shown; state.error=null; void work(()=>setupRead()); });
      const base=priceBase(state.setup,edit.replaces);
      const warning=()=>el('p',{className:'ap-note',text:t('ap.sale.no.price')});
      const more=items_more ? el('p',{className:'ap-note',text:t('ap.sale.moreItems',{n:num(items_more)})}) : null;
      if (!base || base.placeKey!==edit.placeKey || !pricePairsPresent(edit,base))
        return wrap(warning(),more,again(),button('ap.back',()=>{ state.inspect=true; draw(); }));
      const every=items.flatMap(i=>i.units.map(u=>({item_id:i.item_id,uom_id:u.uom_id,name:displayName(i.item_label),unit:unitName(u.unit),usual:u.usual})));
      if (edit.identity!==base.identity) {
        // Show only intentional changes against today's prices. A separate
        // click opens the new list with those edits; Save still has to follow.
        const changes=every.filter(x=>{
          const k=lineKey(x);
          return Object.hasOwn(edit.rows,k) && edit.rows[k]!==edit.original.get(k);
        });
        return wrap(warning(),more,changes.map(x=>{
          const k=lineKey(x);
          return el('p',{text:x.name+' · '+x.unit+' · '+digits(base.original.get(k) ?? '—')+' → '+digits(edit.rows[k] || '—')});
        }),button('ap.sale.newList',()=>{
          if (!active() || state.loading || draft.edit!==edit || state.setup!==setup) return;
          const next=priceEdit(base,edit.replaces);
          for (const x of changes) next.rows[lineKey(x)]=edit.rows[lineKey(x)];
          next.note=edit.note;
          draft.edit=next;
          state.error=null;
          draw();
        }),again(),button('ap.back',()=>{ state.inspect=true; draw(); }));
      }
      const shownRow=x=>x.usual || edit.rows[lineKey(x)]!==undefined;
      const box=el('div',{className:'ap-rows'});
      const drawRows=()=>{
        const query=latinDigits((edit.find ?? '').trim().toLowerCase());
        const found=every.filter(x=>shownRow(x) && (!query || latinDigits(x.name.toLowerCase()).includes(query)));
        box.replaceChildren(...found.slice(0,100).map(x=>{
          const id='price-'+lineKey(x).replace('/','-');
          return field(id,x.name+' · '+x.unit,numeric(id,edit.rows[lineKey(x)],value=>{ edit.rows[lineKey(x)]=value; }));
        }),...(found.length>100 ? [el('p',{className:'ap-card-note',text:t('ap.sale.narrow',{n:num(found.length-100)})})] : []));
      };
      drawRows();
      const others=every.filter(x=>!shownRow(x));
      if (!items.length) return wrap(t('ap.sale.nothing'),ctx.open({level:'b',business:r.business,hub:'ITEMS',screen:'B06'},t('ap.screen.B06')),back);
      const waiting=edit.replaces && lists.find(x=>x.state==='SCHEDULED');
      return wrap(el('p',{className:'ap-lead',text:t('ap.sale.listLead',{currency})}),waiting?el('p',{className:'ap-note',text:t('ap.sale.replaceNote',{date:stamp(waiting.effective_from)})}):null,
        more,
        el('input',{type:'search',className:'ap-search',placeholder:t('ap.screen.O28'),'aria-label':t('ap.screen.O28'),value:edit.find ?? '',oninput:e=>{ edit.find=e.target.value; drawRows(); }}),box,
        others.length ? field('other',t('ap.sale.otherUnit'),select('other',others.map(x=>[lineKey(x),x.name+' · '+x.unit]),'',k=>{ if (k) { edit.rows[k]=''; draw(); } })) : null,
        field('note',t('ap.sale.note'),el('input',{id:'note',type:'text',maxlength:500,value:edit.note ?? '',oninput:e=>{ edit.note=e.target.value; }})),
        submit(t('ap.sale.saveList'),()=>{
          if (draft.edit!==edit || draft.pending || state.loading || state.setup!==setup) return;
          const cleared=every.find(x=>base.original.has(lineKey(x)) && !edit.rows[lineKey(x)]);
          if (cleared) return say('ap.sale.badPrice',{name:cleared.name});
          const rows=every.filter(x=>edit.rows[lineKey(x)]);
          if (!rows.length) return say('ap.sale.oneprice');
          if (rows.length>1000) return say('ap.sale.tooMany');
          const bad=rows.find(x=>!validMoney(edit.rows[lineKey(x)]));
          if (bad) return say('ap.sale.badPrice',{name:bad.name});
          const note=edit.note?.trim();
          void work(()=>savePrices(edit,{scope_id:edit.price_scope_id,expected_revision:edit.revision,lines:rows.map(x=>({item_id:x.item_id,uom_id:x.uom_id,unit_price:edit.rows[lineKey(x)]})),
            ...(note?{note}:{}),...(edit.replaces?{replaces_waiting:true}:{})}));
        }),back);
    }};

  // ------------------------------------------------------------------ B32: the choices of the business
  const OPTIONS=['customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','price_needs_second_person','sale_below_cost_stops','return_paper_required','customer_advance_allowed'];
  const validDays=value=>value==='' || /^\d{1,4}$/.test(value) && Number(value)<=3650;
  const choices={
    async load() {
      await setupRead();
      // Without a customer there is nothing to choose. Whoever may add one is led to that form; anybody else is told who can.
      const s=state.setup.settings;
      if (s && !s.customers.length && !draft.who) await askAdd();
    },
    view() {
      const s=state.setup.settings;
      if (!s) return wrap(t('ap.denied'),again());
      const options=OPTIONS.filter(k=>typeof s[k]==='boolean');   // a server that does not know a choice yet is not asked about it
      const now={walk_in_customer_id:s.walk_in_customer_id ?? '',max_discount_percent:s.max_discount_percent,...Object.fromEntries(options.map(k=>[k,s[k]]))};
      const limited='return_days_limit' in s;
      if (limited) now.return_days_limit=s.return_days_limit===null ? '' : String(s.return_days_limit);
      const want=draft.want ??= {...now,places:{}};
      if (!s.customers.length && !draft.who) return wrap(el('p',{className:'ap-note',text:t('ap.sale.noCustomer')}),
        addPerson(),again());
      // The one set now, or the one just chosen, stays on the list whatever the search shows.
      const kept=[draft.chosen,s.walk_in_customer_id && {id:s.walk_in_customer_id,label:s.walk_in_customer_label}].filter(x=>x && !s.customers.some(c=>c.id===x.id));
      const people=[...kept.filter((x,i)=>kept.findIndex(y=>y.id===x.id)===i),...s.customers];
      const several=s.sites.filter(x=>x.locations.length>1), placeOf=x=>want.places[x.site_id] ?? (x.chosen ? x.location_id : '');
      return wrap(state.done ? good('ap.desk.saved') : null,again(),
        field('walkIn',t('ap.sale.walkIn'),select('walkIn',people.map(x=>[x.id,displayName(x.label,'ap.sale.customer')]),want.walk_in_customer_id,id=>{ want.walk_in_customer_id=id; draft.chosen=people.find(x=>x.id===id); }),t('ap.sale.walkInHint')),
        findPerson(s.customers_more),
        field('discount',t('ap.sale.maxDiscount'),numeric('discount',want.max_discount_percent,value=>{ want.max_discount_percent=value; }),t('ap.sale.maxDiscountHint')),
        options.map(k=>field(k,t('ap.sale.opt.'+k),select(k,[['true',t('ws.yes')],['false',t('ws.no')]],String(want[k]),value=>{ want[k]=value==='true'; },null))),
        limited ? field('returnDays',t('ap.sale.returnDays'),numeric('returnDays',want.return_days_limit,value=>{ want.return_days_limit=value; }),t('ap.sale.returnDaysHint')) : null,
        several.map(x=>field('from-'+x.site_id,t('ap.sale.sellFrom',{name:displayName(x.site_label,'ap.site')}),
          select('from-'+x.site_id,x.locations.map(l=>[l.location_id,publicName(l.location_code) || t('ap.desk.store')]),placeOf(x),id=>{ want.places[x.site_id]=id; }))),
        on('set_sales_settings') ? submit(t('ap.desk.save'),()=>{
          if (!want.walk_in_customer_id) return say('ap.sale.walkInRule');
          if (!validPercent(want.max_discount_percent)) return say('ap.sale.percentRule');
          if (limited && !validDays(want.return_days_limit)) return say('ap.sale.daysRule');
          const from=s.sites.filter(x=>x.chosen || want.places[x.site_id]).map(x=>({site_id:x.site_id,location_id:placeOf(x)})).filter(x=>x.location_id);
          const moved=several.some(x=>want.places[x.site_id]!==undefined && want.places[x.site_id]!==(x.chosen ? x.location_id : ''));
          const changed=Object.keys(now).filter(k=>want[k]!==now[k] && !(k==='max_discount_percent' && whole(want[k])===whole(now[k])));
          if (!changed.length && !moved) return say('ap.sale.no.unchanged');
          go('set_sales_settings',{business_id:r.business,expected_revision:Number(s.revision ?? 0),...Object.fromEntries(changed.map(k=>[k,k!=='return_days_limit' ? want[k] : want[k]==='' ? null : Number(want[k])])),...(moved?{sell_from:from}:{})},state.scope);
        }) : null);
    }};

  // ------------------------------------------------------------------ S13: a cashier's drawer
  // The person counts first. What should have been there is told only after the count.
  const act=(d,action,counted)=>{
    const said={site_id:state.site,custodian_id:d?.custodian_id ?? state.book.my_id,action,actual_at:clock(),currency:d?.currency ?? state.book.currency,
      ...(counted==null?{}:{counted_amount:counted}),...(action==='RELEASE'?{cash_shift_id:d.cash_shift_id}:{})};
    draft.facts=said;
    state.last=d?.cash_shift_id;
    go('open_cash_sheet',{...said,expires_at:clock(3600000)},state.scope);
  };
  // Cash goes from one holder to another at the same shop: between this person's running drawer and a safe, or into another running drawer. What
  // somebody else gives is recorded by the one who gives it.
  const handOps=['open_handover_sheet','register_handover_sheet','b04_record_cash_handover'];
  const safeName=x=>t('ap.key.SAFE')+' '+code(x);
  const handSides=(book,mine)=>[
    ...(book.safes ?? []).map(x=>({key:'to/'+x.id,to:x.id,text:t('ap.sale.handTo',{name:safeName(x.location_code)})})),
    ...book.drawers.filter(d=>!d.mine && d.state==='OPEN' && d.currency===mine.currency).map(d=>({key:'to/'+d.custodian_id,to:d.custodian_id,text:t('ap.sale.handTo',{name:tillName(d)})})),
    ...(book.safes ?? []).map(x=>({key:'from/'+x.id,from:x.id,text:t('ap.sale.handFrom',{name:safeName(x.location_code)})}))];
  function handForm(book,mine) {
    if (!handOps.every(on)) return [];
    const sides=handSides(book,mine);
    if (!draft.hand) return [button('ap.sale.hand',()=>{ draft.hand={}; delete draft.unsure; state.done=null; draw(); })];
    const back=button('ap.back',()=>{ delete draft.hand; draw(); });
    if (!sides.length) return [el('p',{className:'ap-note',text:t('ap.sale.handNone')}),back];
    const hand=draft.hand, side=sides.find(x=>x.key===hand.side);
    return [field('hand',t('ap.sale.handWho'),select('hand',sides.map(x=>[x.key,x.text]),side?.key,key=>{ hand.side=key; })),
      field('handed',t('ap.sale.handAmount')+' · '+sign(mine.currency),numeric('handed',hand.amount,value=>{ hand.amount=value; }),t('ap.sale.handCheck')),
      submit(t('ap.sale.do.HAND'),()=>{
        if (!sides.some(x=>x.key===hand.side)) return say('ap.sale.handWhoRule');
        if (!validMoney(hand.amount)) return say('ap.sale.amountRule');
        hand.sure=true;
        draw();
      }),back];
  }
  const handed=d=>d.handovers?.length ? el('details',{open:!!draft.unsure && d.mine},el('summary',{text:t('ap.sale.handed',{n:num(d.handovers.length)})}),el('ul',{className:'ap-rows'},d.handovers.map(h=>el('li',{className:'ap-report-row'},
    el('div',{},el('strong',{text:t(h.out?'ap.sale.handTo':'ap.sale.handFrom',{name:h.safe ? safeName(h.safe) : t(h.drawer_mine?'ap.sale.myDrawer':'ap.sale.otherDrawer')+' · '+stamp(h.drawer_opened_at)})}),
      el('small',{className:'ap-card-note',text:stamp(h.at)})),el('strong',{text:h.amount==null ? t('ap.sale.handLater') : (h.out?'−':'+')+money(h.amount,h.currency)}))))) : null;
  const drawer={
    load:()=>shopRead('cash_drawers'),
    view() {
      const stop=noShop();
      if (stop) return stop;
      const book=state.book, can=['open_cash_sheet','register_cash_sheet','b04_manage_cash_shift'].every(on);
      const live=book.drawers.filter(d=>d.state!=='CLOSED'), past=book.drawers.filter(d=>d.state==='CLOSED');
      const mine=live.find(d=>d.mine);
      const counted=d=>facts([['ap.sale.counted',d.counted && money(d.counted,d.currency)],['ap.sale.expected',d.expected && money(d.expected,d.currency)],
        ['ap.sale.difference',d.difference && (d.difference.startsWith('-')?'−':'')+money(d.difference.replace('-',''),d.currency)]]);
      if (draft.sure) {
        const d=live.find(x=>x.cash_shift_id===draft.sure.id), {action,amount}=draft.sure;
        return wrap(el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.sure.'+action)}),amount==null ? el('p',{text:t('ap.sale.holdWhy')}) : el('p',{className:'ap-desk-total ap-kpi-n',text:money(amount,d?.currency ?? book.currency)})),
          submit(t('ap.sale.do.'+action),()=>{ delete draft.sure; act(d,action,amount); }),button(amount==null?'ap.back':'ap.sale.countAgain',()=>{ delete draft.sure; draw(); }));
      }
      // Both sides were looked at once more before the money changes hands. Whoever closed the other drawer meanwhile takes the question away.
      const side=draft.hand?.sure && mine?.state==='OPEN' && handSides(book,mine).find(x=>x.key===draft.hand.side);
      if (side) return wrap(el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.sure.HAND')}),el('p',{text:side.text}),el('p',{className:'ap-desk-total ap-kpi-n',text:money(draft.hand.amount,mine.currency)}),
          el('p',{className:'ap-card-note',text:t('ap.sale.handCheck')})),
        submit(t('ap.sale.do.HAND'),()=>{
          delete draft.hand.sure;
          draft.facts={from_custodian_id:side.from ?? mine.custodian_id,to_custodian_id:side.to ?? mine.custodian_id,amount:draft.hand.amount,currency:mine.currency,actual_at:clock()};
          go('open_handover_sheet',{...draft.facts,expires_at:clock(3600000)},state.scope);
        }),button('ap.back',()=>{ delete draft.hand.sure; draw(); }));
      if (draft.hand) delete draft.hand.sure;
      const count=(d,action)=>[field('count',t('ap.sale.count.'+action)+' · '+sign(d?.currency ?? book.currency),numeric('count',draft.count,value=>{ draft.count=value; }),t('ap.sale.countHint.'+action)),
        submit(t('ap.sale.do.'+action),()=>validMoney(draft.count,true) ? (draft.sure={id:d?.cash_shift_id,action,amount:draft.count},state.done=null,draw()) : say('ap.sale.countRule'))];
      const holdButton=d=>button('ap.sale.do.HOLD',()=>{ draft.sure={id:d.cash_shift_id,action:'HOLD'}; state.done=null; draw(); });
      const card=d=>el('section',{className:'ap-card'},el('strong',{text:t(d.mine?'ap.sale.myDrawer':'ap.sale.otherDrawer')}),
        el('span',{className:'ap-chip',text:t('ap.sale.till.'+d.state)}),facts([['ap.sale.openedAt',stamp(d.opened_at)+' · '+t('ap.dhaka')]]),
        d.unpaid_sales ? el('p',{className:'ap-note',text:t('ap.sale.unpaidFirst',{n:num(d.unpaid_sales)})}) : null,
        d.state==='HELD' ? [el('p',{text:t('ap.sale.held.'+d.held_for)}),counted(d),can && d.can_release ? submit(t('ap.sale.do.RELEASE'),()=>act(d,'RELEASE')) : el('p',{className:'ap-card-note',text:t('ap.sale.otherReleases')})]
          : !can ? null : draft.closing===d.cash_shift_id || d.mine ? (d.mine && draft.hand ? handForm(book,d) : [...count(d,'CLOSE'),...(d.mine ? handForm(book,d) : []),holdButton(d)])
          : [button('ap.sale.do.CLOSE',()=>{ draft.closing=d.cash_shift_id; delete draft.count; draw(); }),holdButton(d)],handed(d));
      return wrap(siteField(),state.done ? good('ap.sale.did.'+state.done,{},state.done==='CLOSE' && past.some(d=>d.cash_shift_id===state.last) ? counted(past.find(d=>d.cash_shift_id===state.last)) : null) : null,again(),lacking(book.missing),
        !mine && can && !book.missing.length && !draft.closing ? el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.openMine')}),...count(null,'OPEN')) : null,
        !can ? el('p',{className:'ap-note',text:t('ap.denied')}) : null,live.map(card),
        offs(book),
        past.length ? el('details',{},el('summary',{text:t('ap.sale.closed',{n:num(past.length)})}),el('ul',{className:'ap-rows'},past.map(d=>el('li',{className:'ap-report-row'},
          el('div',{},el('strong',{text:t(d.mine?'ap.sale.myDrawer':'ap.sale.otherDrawer')}),el('small',{className:'ap-card-note',text:stamp(d.closed_at)})),counted(d),handed(d))))) : null);
    }};

  // What was counted too much or too little and is not in the books yet, of every drawer here. Nobody writes an amount: the count says it. Another person allows it first (210).
  function offs(book) {
    const list=book.drawers.flatMap(d=>(d.differences ?? []).filter(x=>!x.posted).map(x=>[d,x])), may=book.can_post_difference;
    return list.length ? el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.off.title')}),el('p',{className:'ap-card-note',text:t('ap.sale.off.why')}),list.map(([d,x])=>{
      const q=x.requests.find(a=>a.can_finish) ?? x.requests.find(a=>!a.vote_not_counted) ?? x.requests[0], send=(op,more,scope)=>{ state.done=null; go(op,{...x.posting,...more},scope); };
      return el('div',{className:'ap-group'},el('strong',{text:t('ap.sale.off.'+x.count)}),facts([['ap.sale.drawer',t(d.mine?'ap.sale.myDrawer':'ap.sale.otherDrawer')],['ap.sale.openedAt',stamp(d.opened_at)],['ap.sale.off.at',stamp(x.counted_at)],['ap.sale.difference',signed(x.difference,d.currency)]]),
        x.why_not==='cash_shift_state' ? el('p',{className:'ap-note',text:t('ap.sale.off.release')}) : x.why_not ? el('p',{className:'ap-note',text:missingWord(x.why_not)}) : null,
        q ? el('span',{className:'ap-chip',text:t('ap.desk.asked.'+q.state)}) : null,
        q?.can_finish && on('b04_post_cash_difference') ? submit(t('ap.sale.off.now'),()=>send('b04_post_cash_difference',{},state.scope))
          : q?.vote_not_counted ? el('p',{className:'ap-note',text:t('ap.sale.off.involved')})
          : q ? [x.why_not ? null : el('p',{className:'ap-card-note',text:t(q.mine ? 'ap.desk.waitingWhy' : 'ap.desk.askerFinishes')}),button('ap.desk.checkApproval',()=>void work(()=>drawer.load()))]
          : may || x.why_not ? null : el('p',{className:'ap-card-note',text:t('ap.sale.off.other')}),
        x.can_ask && on('request_cash_difference_approval') ? submit(t('ap.desk.ask'),()=>send('request_cash_difference_approval',{valid_until:clock(86400000)},ws.scope_id)) : null);
    })) : null;
  }

  // ------------------------------------------------------------------ S13, B43: the day of a shop, to close it (209). It only tells; each step has its own page.
  const sums=pairs=>{ const x=facts(pairs); x.classList.add('ap-sums'); return x; };   // amounts: the word makes room for the number
  const signed=(n,cur)=>(n.startsWith('-')?'−':'')+money(n.replace('-',''),cur);
  const plus=(n,cur)=>n && whole(n.replace('-','')) ? signed(n,cur) : '';
  // Where each thing that is still open is done.
  const ways=[['DRAWER_RUNNING DRAWER_HELD','cash_drawers','MONEY','S13','b04_manage_cash_shift'],['DIFFERENCE_NOT_POSTED OPENING_DIFFERENCE_NOT_POSTED','cash_drawers','MONEY','S13','b04_manage_cash_shift','ap.sale.off.title'],['SALE_UNPAID','sales_counter','MONEY','S12','b04_record_cash_tender'],
    ['MONEY_TO_GIVE_BACK','sales_counter','SALES','S12','commit_order'],['COUNT_NOT_SETTLED','stock_counts','STOCK','S11','stock_counts'],['GOODS_TO_TAKE_IN GOODS_NOT_TAKEN_IN GOODS_NOT_SETTLED','stock_transfers','STOCK','S08','stock_transfers']];
  const day={
    async load() {
      Object.assign(state,{ready:true,site:oneSite(),scope:null,book:null});
      if (!state.site) return;
      state.scope=await scopeOf('SITE',state.site);
      if (!state.scope) return;
      // A site change replaces the draft before this view's load runs.
      const selected=state.draft.day;
      const body=saw(await ask('shop_day',{business_id:r.business,site_id:state.site,...(selected?{day:selected}:{})},state.scope));
      if (!['drawers','sales','cash','stock','open'].every(k=>Array.isArray(body[k])) || !['SETTLED','OPEN','NO_DRAWER'].includes(body.state)) throw Error();
      // Who may not open the shipments is told of them without the way there. Only a refusal says so.
      state.shut=null;
      if (catalog.ops.stock_transfers && body.open.some(x=>x.kind.startsWith('GOODS_'))) try { await ask('stock_transfers',{},state.scope); } catch (error) { if (error?.failure?.failed===403) state.shut='stock_transfers'; }
      state.book=body;
    },
    view() {
      const stop=noShop();
      if (stop) return stop;
      const b=state.book, cur=b.currency;
      const part=(word,...rest)=>el('section',{className:'ap-card'},el('strong',{text:t(word)}),...rest);
      const quiet=word=>el('p',{className:'ap-card-note',text:t(word)});
      const picked=field('day',t('ap.close.which'),el('input',{id:'day',type:'date',max:b.today,value:b.day,onchange:e=>{
        const input=e.target;
        if (!input.value || input.value>b.today) {
          input.value=b.day;
          return;
        }
        state.draft.day=input.value;
        void work(()=>day.load());
      }}));
      const waits=b.open.map(x=>el('li',{className:'ap-report-row'},el('div',{},el('span',{text:t('ap.close.wait.'+x.kind,{n:num(x.count)})}),x.earlier ? el('small',{className:'ap-card-note',text:t('ap.close.earlier',{n:num(x.earlier)})}) : null),x.amount ? el('strong',{text:money(x.amount,cur)}) : null));
      const sold=x=>[el('p',{className:'ap-card-note',text:t('ap.sale.orders',{n:num(x.orders)})}),sums([['ap.desk.total',money(x.net,x.currency)],['ap.sale.discount',plus(x.discount,x.currency)],['ap.sale.received',money(x.received,x.currency)],['ap.desk.open',plus(x.owed,x.currency)],
        ['ap.sale.takenBack',plus(x.back_net,x.currency)],['ap.sale.did.GIVEN',plus(x.given_back,x.currency)],['ap.sale.kind.ADVANCE',plus(x.advance_in,x.currency)],['ap.sale.kind.ADVANCE_BACK',plus(x.advance_back,x.currency)],['ap.sale.kind.FROM_ADVANCE',plus(x.from_advance,x.currency)],
        ['ap.sale.cost',x.cost && money(x.cost,x.currency)],['ap.sale.costBack',plus(x.back_cost,x.currency)],['ap.sale.waste',plus(x.back_waste,x.currency)]])];
      const posted=d=>[[d.difference,d.difference_posted],[d.opening_difference,d.opening_difference_posted]].filter(([n])=>plus(n,cur)).map(([,done])=>done);
      const drawerRow=d=>el('li',{},el('div',{className:'ap-report-row'},el('div',{},el('strong',{text:t(d.mine?'ap.sale.myDrawer':'ap.sale.otherDrawer')}),el('small',{className:'ap-card-note',text:stamp(d.opened_at)+(d.counted_at?' – '+stamp(d.counted_at):'')})),el('span',{className:'ap-chip',text:t('ap.sale.till.'+d.state)})),
        !d.counted_at ? quiet('ap.close.running') : [sums([['ap.close.began',money(d.opening,cur)],['ap.close.in',plus(d.tenders_in,cur)],['ap.close.out',plus(d.tenders_out,cur)],['ap.close.handIn',plus(d.handovers_in,cur)],['ap.close.handOut',plus(d.handovers_out,cur)],
          ['ap.sale.expected',money(d.expected,cur)],['ap.sale.counted',money(d.counted,cur)],['ap.sale.difference',plus(d.difference,cur)],['ap.close.openingOff',plus(d.opening_difference,cur)]]),
          quiet(!posted(d).length ? 'ap.close.even' : posted(d).every(Boolean) ? 'ap.close.posted' : 'ap.close.notPosted')]);
      const amount=(n,unit)=>(n.startsWith('-')?'−':'')+digits(n.replace('-',''))+' '+unitName(unit);
      const goods=x=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(x.item_label)}),el('small',{className:'ap-card-note',text:[[ 'ap.close.began',x.began],...x.moves.map(m=>['ap.close.move.'+m.kind,m.qty])].map(([k,n])=>t(k)+' '+amount(n,x.unit)).join(' · ')})),
        el('strong',{text:t(b.over?'ap.close.leftThen':'ap.close.left')+' '+amount(x.left,x.unit)}));
      const rows=list=>el('ul',{className:'ap-rows'},list);
      return wrap(siteField(),picked,again(),
        el('section',{className:'ap-card',role:'status'},el('span',{className:'ap-chip',text:t('ap.close.state.'+b.state)}),el('p',{text:t('ap.close.why.'+b.state)}),b.over ? null : quiet('ap.close.soFar')),
        part('ap.close.open',waits.length ? rows(waits) : quiet('ap.close.nothing'),
          ways.filter(([kinds,read])=>catalog.ops[read] && read!==state.shut && b.open.some(x=>kinds.split(' ').includes(x.kind)))
            .filter((x,i,all)=>all.findIndex(y=>y[4]===x[4])===i).map(([,,hub,screen,op,word])=>ctx.open({level:'s',business:r.business,site:state.site,hub,screen,op},t(word ?? 'ap.read.'+op)))),
        part('ap.close.sales',b.sales.length ? b.sales.flatMap(sold) : quiet('ap.close.noSales')),
        part('ap.close.cash',b.cash_agrees ? null : el('p',{className:'ap-note',text:t('ap.close.disagree')}),b.cash.length ? sums([...b.cash.map(x=>['ap.close.cash.'+x.kind,signed(x.amount,x.currency)]),['ap.close.net',signed(b.cash_net,cur)]]) : quiet('ap.close.noCash')),
        b.drawers.length ? part('ap.close.drawers',rows(b.drawers.map(drawerRow))) : null,
        part('ap.close.stock',b.stock.length ? rows(b.stock.map(goods)) : quiet('ap.close.noStock'),b.complete ? null : quiet('ap.close.cut')));
    }};

  // ------------------------------------------------------------------ B31: one sale
  const voucher={
    async load() {
      state.ready=true;
      if (!r.record) return;
      // The link does not say of which shop the bill is. It is asked for where this person's work is: the business, the workspace, then each own shop.
      const lists=new Map(), once=op=>lists.get(op) ?? lists.set(op,ask(op)).get(op), held=(kind,id)=>()=>ownScope(once,catalog,kind,id), tried=new Set();
      let sale, refused;
      for (const place of [r.site ? held('SITE',r.site) : held('BUSINESS',r.business),()=>ws.scope_id,...(r.site ? [] : ctx.sites.map(x=>held('SITE',x.id)))]) {
        const at=await place();
        if (!at || tried.has(at)) continue;
        tried.add(at);
        try { sale=await ask('sale',{order_id:r.record},at); break; } catch (error) { if (error?.failure?.failed!==403) throw error; refused=error; }
      }
      state.scope=null;
      if (!sale) throw refused;
      state.sale=saw(sale);
      if (!state.sale.complete || !Array.isArray(state.sale.lines) || !Array.isArray(state.sale.payments) || !Array.isArray(state.sale.requests) || !Array.isArray(state.sale.returns) || !Array.isArray(state.sale.return_requests)) throw Error();
      state.scope=await scopeOf('SITE',state.sale.site_id);
      // Ask for the refund fact only at the resolved shop, in the same
      // read that already checks the separate return and cancellation rights.
      state.refundAllowed=false;
      // Whoever asks for a return needs the right in the workspace, where it is asked for, and in the shop, where it is written. A button that the server would refuse is not shown.
      state.may=null;
      if (state.scope && catalog.ops.my_authority?.outcome==='SUPPORTED') {
        const actions=['CancelOrder','AcceptReturn'], refund='RecordVerifiedRefund';
        const needsRefund=(sale.refund || sale.cancellation?.give_back?.length) && on('b04_record_verified_refund');
        const both=await Promise.all([ws.scope_id,state.scope].map((at,i)=>
          ask('my_authority',{actions:i===1 && needsRefund ? [...actions,refund] : actions},at)));
        const facts=both[1].rows.filter(row=>row.action_key===refund);
        state.refundAllowed=!!needsRefund && facts.length===1 && facts[0].allowed===true;
        state.may=new Set(actions.filter(a=>both.every(x=>x.rows.some(y=>y.action_key===a && y.allowed===true))));
      }
    },
    view() {
      const back=ctx.open({level:'b',business:r.business,hub:'SALES',screen:'B31'},t('ap.report.sales')), x=state.sale;
      if (!x) return wrap(el('p',{className:'ap-lead',text:t('ap.sale.pickSale')}),back);
      return wrap(state.done ? good('ap.sale.did.'+state.done) : null,el('h3',{className:'ap-h',text:code(x.order_code)}),facts([['ws.field.business_id',publicName(x.business_label)],['ap.site',publicName(x.site_label)],
        ['ap.sale.customer',displayName(x.customer_label,'ap.sale.customer')],['ap.sale.soldAt',stamp(x.sold_at)+' · '+t('ap.dhaka')]]),
        el('ul',{className:'ap-rows'},x.lines.map(l=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(l.item_label)}),
          el('small',{className:'ap-card-note',text:digits(l.qty)+' '+unitName(l.unit)+' × '+money(l.unit_price,x.currency)+(whole(l.discount)?' · '+t('ap.sale.discount')+' '+money(l.discount,x.currency):'')})),
          el('strong',{text:money(l.net,x.currency)})))),
        facts([['ws.field.price',money(x.gross,x.currency)],['ap.sale.discount',whole(x.discount)?money(x.discount,x.currency):''],['ap.desk.total',money(x.net,x.currency)],['ap.sale.takenBack',whole(x.returned)?money(x.returned,x.currency):''],
          ...x.payments.map(p=>[p.amount.startsWith('-')?'ap.sale.did.GIVEN':p.from_advance?'ap.sale.kind.FROM_ADVANCE':'ap.sale.got',money(p.amount.replace('-',''),x.currency)+' · '+stamp(p.paid_at)]),
          ['ap.desk.open',whole(x.owed)?money(x.owed,x.currency):t('ap.sale.nothingOwed')]]),x.returns.length ? partsBack(x) : null,x.cancellation ? giveBack(x) : [...returnNote(x),x.refund ? giveBackPart(x.refund) : null,draft.back ? null : partReturn(x),draft.part ? null : takeBack(x)],back);
    }};
  // What the business asks for a return: until when, and with which paper. A server that does not know these choices asks for nothing.
  const slipOps=['open_return_slip','register_return_slip'];
  const RETURN_RIGHT={cancel_order:'CancelOrder',request_sale_return_approval:'CancelOrder',accept_return:'AcceptReturn',request_part_return_approval:'AcceptReturn'};
  const may=op=>!state.may || state.may.has(RETURN_RIGHT[op]);
  const mayAsk=(op,x)=>on(op) && may(op) && !x.return_rules?.too_late && (!x.return_rules?.paper_required || slipOps.every(on));
  function returnNote(x) {
    const rules=x.return_rules ?? {}, date=rules.last_day && ctx.day(rules.last_day);
    if (!state.scope || !on('cancel_order') && !on('accept_return') || !x.lines.some(l=>whole(l.left))) return [];
    if (!['cancel_order','accept_return'].some(op=>on(op) && may(op))) return x.requests.length || x.return_requests.length ? [] : [el('p',{className:'ap-card-note',text:t('ap.sale.askReturn')})];
    return [date ? el('p',{className:'ap-note',text:t(rules.too_late ? 'ap.sale.returnOver' : 'ap.sale.returnUntil',{date})}) : null,
      rules.paper_required && !rules.too_late && !slipOps.every(on) ? el('p',{className:'ap-note',text:t('ap.sale.paperOther')}) : null];
  }
  const paperField=x=>x.return_rules?.paper_required ? field('paper',t('ap.sale.paperNo'),el('input',{id:'paper',type:'text',maxlength:80,autocomplete:'off',value:draft.paper ?? '',oninput:e=>{ draft.paper=e.target.value; }}),t('ap.sale.paperHint')) : null;
  // With a paper the slip is written first, in the words of the request; the request then names it.
  function askReturn(x,op,said) {
    if (!x.return_rules?.paper_required) return go(op,{...said,valid_until:clock(86400000)},ws.scope_id);
    const paper_no=draft.paper?.trim();
    return paper_no ? go('open_return_slip',{...said,paper_no,expires_at:clock(3600000)},state.scope) : say('ap.sale.paperRule');
  }
  const goes=l=>t('ap.sale.goes.'+(l.disposition==='RESTOCK' ? 'RESTOCK' : 'DISCARD'));
  // What came back so far, each time with its reason.
  const partsBack=x=>el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.partTaken')}),x.returns.map(p=>el('div',{className:'ap-group'},
    facts([['ap.sale.takenBackAt',stamp(p.returned_at)+' · '+t('ap.dhaka')],['ws.field.reason',p.reason],['ap.sale.slipNo',code(p.paper_no)]]),
    el('ul',{className:'ap-rows'},p.lines.map(l=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(l.item_label)}),
      el('small',{className:'ap-card-note',text:digits(l.qty)+' '+unitName(l.unit)+' · '+goes(l)})),el('strong',{text:money(l.net,x.currency)})))))));
  // Some of the goods come back. Another person allows exactly these goods first; when others came back in between, it has to be asked again.
  function partReturn(x) {
    if (!state.scope || !on('accept_return') || !x.lines.some(l=>whole(l.left))) return null;
    const byId=new Map(x.lines.map(l=>[l.id,l])), can=mayAsk('request_part_return_approval',x);
    const q=draft.part ? null : x.return_requests.find(a=>a.mine && !a.outdated) ?? x.return_requests.find(a=>!a.outdated) ?? x.return_requests[0];
    if (q) return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.partBack')}),el('span',{className:'ap-chip',text:t('ap.desk.asked.'+q.state)}),el('p',{text:q.return.reason}),
      el('ul',{className:'ap-rows'},q.return.return_lines.filter(l=>byId.has(l.original_line_id)).map(l=>el('li',{className:'ap-report-row'},el('div',{},el('strong',{text:displayName(byId.get(l.original_line_id).item_label)}),
        el('small',{className:'ap-card-note',text:digits(l.qty)+' '+unitName(byId.get(l.original_line_id).unit)+' · '+goes(l)}))))),
      q.outdated ? el('p',{className:'ap-note',text:t('ap.sale.partOutdated')}) : q.approver_involved ? el('p',{className:'ap-note',text:t('ap.sale.approverInvolved')})
        : q.can_finish ? submit(t('ap.sale.partNow'),()=>go('accept_return',q.return,state.scope)) : el('p',{className:'ap-card-note',text:t(q.mine ? 'ap.desk.waitingWhy' : 'ap.desk.askerFinishes')}),
      q.can_finish || q.outdated ? null : button('ap.desk.checkApproval',()=>void work(()=>voucher.load())),
      can ? button('ap.desk.askNew',()=>{ Object.assign(draft,{part:{},reason:q.return.reason,paper:''}); state.done=state.error=null; draw(); }) : null);
    if (!can) return null;
    if (!draft.part) return button('ap.sale.partBack',()=>{ draft.part={}; delete draft.reason; delete draft.paper; state.done=null; draw(); });
    const part=draft.part;
    return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.partBack')}),el('p',{text:t('ap.sale.partWhy')}),
      x.lines.filter(l=>whole(l.left)).map(l=>{ const mine=part[l.id] ??= {}, name='back-'+l.line_no;
        return el('div',{className:'ap-group'},field(name,displayName(l.item_label)+' · '+t('ap.sale.comesBack')+' ('+unitName(l.unit)+')',numeric(name,mine.qty,value=>{ mine.qty=value; }),t('ap.sale.partHint',{n:digits(l.left)+' '+unitName(l.unit)})),
          select(name+'-goes',['RESTOCK','DISCARD'].map(v=>[v,goes({disposition:v})]),mine.goes ?? 'RESTOCK',v=>{ mine.goes=v; },null,displayName(l.item_label))); }),
      reasonField(),paperField(x),
      submit(t('ap.desk.ask'),()=>{
        const lines=x.lines.filter(l=>whole(l.left) && /[1-9]/.test(part[l.id]?.qty ?? '')), bad=x.lines.find(l=>{ const n=part[l.id]?.qty; return n && (!validRequestQuantity(n,l.precision) && /[^0.]/.test(n) || whole(n)>whole(l.left)); });
        if (bad) return say('ap.sale.partRule',{name:displayName(bad.item_label),n:digits(bad.left)+' '+unitName(bad.unit)});
        if (!lines.length) return say('ap.sale.partNone');
        const reason=draft.reason?.trim();
        if (!reason) return say('ap.sale.reasonRule');
        askReturn(x,'request_part_return_approval',{order_id:x.id,reason,return_lines:lines.map(l=>({original_line_id:l.id,qty:part[l.id].qty,uom_id:l.uom_id,...(part[l.id].goes==='DISCARD' ? {condition:'DAMAGED',disposition:'DISCARD'} : {condition:'GOOD',disposition:'RESTOCK'})}))});
      }),button('ap.back',()=>{ delete draft.part; state.error=null; draw(); }));
  }
  const reasonField=()=>field('reason',t('ws.field.reason'),el('textarea',{id:'reason',maxlength:4000,rows:3,text:draft.reason ?? '',oninput:e=>{ draft.reason=e.target.value; }}));
  // The customer had paid for what came back: the server names the next payment it goes back from, and how much of it.
  // B31 reads its own refund obligation and drawer rules, not the counter book.
  function refundChoices(due) {
    const book={drawers:due.drawers,settings:{cash_only_into_own_drawer:due.cash_only_from_own_drawer}};
    const tills=openTills(book), rows=tills.map(d=>[d.cash_shift_id,tillName(d)]);
    // Names are only for display. Exclude choices a person cannot distinguish.
    const ids=new Set(), labels=new Set(), ambiguous=new Set();
    for (const [id,label] of rows) {
      if (ids.has(id)) ambiguous.add(id);
      if (labels.has(label)) ambiguous.add(label);
      ids.add(id);
      labels.add(label);
    }
    return {book,tills,choices:rows.filter(([id,label])=>id && !ambiguous.has(id) && !ambiguous.has(label))};
  }

  // The shell discards desk reads on suspension. Its attempt map survives only
  // for the same signed subject and workspace set. Never retain a session or DOM.
  function voucherMemory() {
    let vouchers=refundSessions.get(attempts);
    if (!vouchers) refundSessions.set(attempts,vouchers=new Map());
    // A different route or shop must not sidestep an unresolved sale.
    const id=JSON.stringify([ws.tenant_id,r.record]);
    if (!vouchers.has(id)) vouchers.set(id,{});
    return vouchers.get(id);
  }
  function obligation(sale,due) {
    const wholeSale=due===sale.cancellation;
    const lines=wholeSale ? due.give_back : [due];
    return JSON.stringify([ws.tenant_id,ws.scope_id,sale.business_id,sale.site_id,state.scope,sale.id,
      wholeSale ? 'whole' : 'part',wholeSale ? due.id : due.return_id,wholeSale ? due.paid : due.all,
      sale.currency,lines.map(p=>[p.tender_id,p.amount,p.currency]).sort()]);
  }
  function refundDrawer(due) {
    const {book,tills,choices}=refundChoices(due);
    const sale=state.sale, scope=state.scope;
    const pays=scope && state.refundAllowed && on('b04_record_verified_refund') && sale.id===r.record &&
      sale.business_id===r.business && (!r.site || sale.site_id===r.site);
    const memory=voucherMemory(), previous=memory.choice, binding=obligation(sale,due);
    // Never default after an invalidation. Only the identical obligation may
    // inherit a prior choice, including across a fresh authorized tab read.
    let shift='';
    if (pays) {
      if (tills.length===1 && choices.length===1 && (!previous || previous.settledDrawer===choices[0][0])) shift=choices[0][0];
      else if (previous?.binding===binding && choices.some(([id])=>id===previous.shift)) shift=previous.shift;
    }
    const choice=memory.choice={binding,shift};
    state.book=book;
    const picker=!pays ? null : !tills.length ? noTill() : shift && tills.length===1 ? null :
      field('till',t('ap.sale.drawer'),select('till',choices,shift,id=>{ choice.shift=id; }));
    return {picker,canPay:pays && tills.length>0,choice};
  }

  function stillDue(request) {
    const sale=state.sale, {input,scope,binding,part}=request;
    if (!sale || !state.refundAllowed || !scope || scope!==state.scope ||
        sale.id!==r.record || sale.business_id!==r.business || (r.site && sale.site_id!==r.site) ||
        !on('b04_record_verified_refund')) return false;
    const due=part ? !sale.cancellation && sale.refund : sale.cancellation;
    if (!due || obligation(sale,due)!==binding || !input.refund_id || !input.original_tender_id ||
        input.refund_id!==(part ? due.return_id : due.id)) return false;
    const lines=(part ? [due] : due.give_back).filter(p=>p.tender_id===input.original_tender_id);
    return lines.length===1 && validMoney(input.amount) && lines[0].amount===input.amount &&
      lines[0].currency===input.currency && input.currency===sale.currency &&
      refundChoices(due).choices.some(([id])=>id===input.cash_shift_id);
  }
  function hasRefundKey(request) {
    return !!request.key && attempts.get(request.signature)?.key===request.key;
  }
  async function sendRefund(memory,request,retry) {
    if (memory.busy || (retry ? memory.pending!==request || !hasRefundKey(request) : memory.pending)) return;
    if (offline()) throw {failure:{failed:0}};
    const {op,input,scope}=request;
    memory.busy=true;
    memory.pending=request;
    try {
      const result={};
      const reply=await sendAttempt(result,(name,body)=>{
        // Capture the actual key assigned by sendAttempt before crossing the
        // transport boundary. Never create a replacement for a lost key.
        const k=body.idempotency_key;
        if (!active() || ctx.signal.aborted || offline() || !k || name!==op || body.input!==input ||
            body.scope_id!==scope || body.tenant_id!==request.tenant || memory.pending!==request) return null;
        if (retry) {
          if (k!==request.key || !hasRefundKey(request)) return null;
        } else {
          const signature=[...attempts].find(([,a])=>a.key===k)?.[0];
          if (!signature) return null;
          memory.pending=Object.freeze({...request,key:k,signature});
        }
        return ctx.post(name,body);
      },op,{...ws,scope_id:scope},input,attempts);
      if (result.result==='ap.saved' && uuid.test(reply?.body?.receipt?.command_receipt_id)) {
        delete memory.pending;
        // A confirmed step ends the old selection. The next step can default
        // only from a fresh singleton, never to a replacement drawer.
        memory.choice={settledDrawer:input.cash_shift_id};
        if (active() && !ctx.signal.aborted) await after[op](reply.body.receipt,input,scope);
      } else if (!retry && [400,401,403,409,422].includes(reply?.status)) {
        delete memory.pending;
        throw {sent:true,reply};
      }
    } finally { memory.busy=false; }
  }
  function recoverRefund(memory) {
    const request=memory.pending;
    const eligible=()=>!memory.busy && request===memory.pending && hasRefundKey(request) && stillDue(request);
    const refresh=()=>void work(()=>voucher.load());
    if (!eligible()) return wrap(el('p',{className:'ap-note',text:t('ap.proj.UNKNOWN')}),button('ap.again',refresh));
    return wrap(el('p',{className:'ap-note',text:t('ap.desk.unknown')}),submit(t('ap.sale.sendAgain'),()=>{
      if (!eligible()) return;
      void work(async()=>{
        await voucher.load();
        if (active() && !ctx.signal.aborted && eligible()) await sendRefund(memory,request,true);
      });
    }));
  }
  function confirmRefund(choice,due,p) {
    const memory=voucherMemory();
    if (draft.pending || memory.pending || memory.choice!==choice || state.loading) return;
    const {shift,binding}=choice, part=due===state.sale.refund;
    if (!shift) return say('ap.choose');
    const input=Object.freeze({refund_id:part ? due.return_id : due.id,original_tender_id:p.tender_id,
      cash_shift_id:shift,amount:p.amount,currency:p.currency});
    const request=Object.freeze({op:'b04_record_verified_refund',tenant:ws.tenant_id,scope:state.scope,binding,part,input});
    void work(async()=>{
      await voucher.load();
      if (!active() || ctx.signal.aborted || draft.pending || memory.pending || memory.choice!==choice) return;
      if (!stillDue(request) || choice.shift!==shift) { choice.shift=''; return; }
      await sendRefund(memory,request,false);
    });
  }

  function giveBackPart(p) {
    const {picker,canPay,choice}=refundDrawer(p);
    return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.giveBack')}),el('p',{className:'ap-desk-total ap-kpi-n',text:money(p.all,p.currency)}),
      whole(p.all)>whole(p.amount) ? el('p',{className:'ap-card-note',text:t('ap.sale.giveSteps')}) : null,
      picker,canPay ? submit(t('ap.sale.giveNow',{n:money(p.amount,p.currency)}),()=>confirmRefund(choice,p,p)) : null);
  }
  // The whole sale is taken back: the goods, the income and the bill. Another person allows exactly this sale and this reason first.
  function takeBack(x) {
    if (!state.scope || !on('cancel_order') || x.returns.length) return null;
    // What was asked comes back with the sale, so a closed page forgets nothing. The server says who can finish it and whether the approval counts.
    const q=draft.back ? null : x.requests.find(a=>a.mine) ?? x.requests[0];
    if (q) return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.takeBack')}),el('span',{className:'ap-chip',text:t('ap.desk.asked.'+q.state)}),el('p',{text:q.return.reason}),
      q.approver_involved ? el('p',{className:'ap-note',text:t('ap.sale.approverInvolved')}) : q.can_finish ? submit(t('ap.sale.takeBack'),()=>go('cancel_order',q.return,state.scope))
        : el('p',{className:'ap-card-note',text:t(q.mine ? 'ap.desk.waitingWhy' : 'ap.desk.askerFinishes')}),
      q.can_finish ? null : button('ap.desk.checkApproval',()=>void work(()=>voucher.load())),
      mayAsk('request_sale_return_approval',x) ? button('ap.desk.askNew',()=>{ Object.assign(draft,{back:true,reason:q.return.reason,paper:''}); state.done=state.error=null; draw(); }) : null);
    if (!mayAsk('request_sale_return_approval',x)) return null;
    if (!draft.back) return button('ap.sale.takeBack',()=>{ draft.back=true; delete draft.reason; delete draft.paper; state.done=null; draw(); });
    return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.takeBack')}),el('p',{text:t('ap.sale.takeBackWhy')}),
      reasonField(),paperField(x),
      submit(t('ap.desk.ask'),()=>{
        const reason=draft.reason?.trim();
        if (!reason) return say('ap.sale.reasonRule');
        askReturn(x,'request_sale_return_approval',{order_id:x.id,reason});
      }),button('ap.back',()=>{ delete draft.back; state.error=null; draw(); }));
  }
  // What the customer had paid goes out of an open drawer, each payment whole.
  function giveBack(x) {
    const c=x.cancellation, {picker,canPay,choice}=refundDrawer(c);
    return el('section',{className:'ap-card'},el('strong',{text:t('ap.sale.takenBack')}),facts([['ap.sale.takenBackAt',stamp(c.cancelled_at)+' · '+t('ap.dhaka')],['ws.field.reason',c.reason],['ap.sale.slipNo',code(c.paper_no)]]),
      ...!c.give_back.length ? [] : [el('strong',{text:t('ap.sale.giveBack')}),picker,
        ...c.give_back.map(p=>el('div',{className:'ap-report-row'},el('div',{},el('strong',{text:money(p.amount,p.currency)}),el('small',{className:'ap-card-note',text:stamp(p.paid_at)})),
          canPay ? submit(t('ap.sale.giveNow',{n:money(p.amount,p.currency)}),()=>confirmRefund(choice,c,p)) : null))]);
  }

  const after={
    async open_return_slip(receipt,{expires_at,...said},scope) { await step('register_return_slip',{...said,intent_id:receipt.intent_id,captured_at:clock()},scope); },
    async register_return_slip({artifact_id},{paper_no,intent_id,captured_at,...said}) {
      await step(...said.return_lines ? ['request_part_return_approval',{...said,evidence_ids:[artifact_id],valid_until:clock(86400000)},ws.scope_id]
        : ['request_sale_return_approval',{...said,evidence_id:artifact_id,valid_until:clock(86400000)},ws.scope_id]);
    },
    async request_sale_return_approval() { delete draft.back; delete draft.reason; delete draft.paper; await voucher.load(); },
    async request_part_return_approval() { delete draft.part; delete draft.reason; delete draft.paper; await voucher.load(); },
    async accept_return() { state.done='PART'; await voucher.load(); },
    async cancel_order() { delete draft.back; delete draft.reason; state.done='BACK'; await voucher.load(); },
    async b04_record_verified_refund() { state.done=page==='money' ? {given:true} : 'GIVEN'; delete draft.advance; await PAGES[page].load(); },
    async use_customer_advance(receipt,input) { state.done={...draft.bill,amount:input.amount}; for (const k of ['bill','amount','given','keep']) delete draft[k]; await PAGES[page].load(); },
    async request_advance_refund_approval() { delete draft.asking; await moneyPage.load(); },
    async commit_order(receipt) {
      const cash=draft.cash, bill={order_id:receipt.order_id,order_code:receipt.order_code,net:receipt.net_amount,currency:state.book.price_list.currency};
      Object.assign(draft,{basket:[],cash:false,find:'',customer:undefined,who:''});
      if (whole(receipt.net_amount)===0n || !cash) { state.done=bill; await counter.load(); return; }
      draft.sold=receipt.order_id;
      delete draft.amount; delete draft.given;
      await counter.load();
    },
    async b04_record_cash_tender(receipt,input) {
      state.done={...draft.bill,amount:input.amount};
      for (const k of ['bill','amount','given','sold','keep','leave']) delete draft[k];
      draft.pick='';
      await PAGES[page].load();
    },
    async prepare_price_list(receipt) { delete draft.edit; delete draft.from; draft.shown=receipt.price_rule_id; state.done='prepared'; await setupRead(draft.shown); },
    async approve_price() { delete draft.shown; delete draft.from; state.done='published'; await setupRead(); },
    async set_sales_settings() { delete draft.want; state.done=true; await setupRead(); },
    async open_cash_sheet(receipt,input,scope) { await step('register_cash_sheet',{...draft.facts,intent_id:receipt.intent_id,captured_at:clock()},scope); },
    async register_cash_sheet(receipt,input,scope) { await step('b04_manage_cash_shift',{...draft.facts,sheet_id:receipt.artifact_id},scope); },
    async b04_manage_cash_shift(receipt,input) { for (const k of ['facts','count','closing']) delete draft[k]; state.done=input.action; await drawer.load(); },
    async open_handover_sheet(receipt,input,scope) { await step('register_handover_sheet',{...draft.facts,intent_id:receipt.intent_id,captured_at:clock()},scope); },
    async register_handover_sheet(receipt,input,scope) { await step('b04_record_cash_handover',{...draft.facts,sheet_id:receipt.artifact_id},scope); },
    async request_cash_difference_approval() { state.done='OFF_ASKED'; await drawer.load(); },
    async b04_post_cash_difference() { state.done='OFF_POSTED'; await drawer.load(); },
    async b04_record_cash_handover() { delete draft.facts; delete draft.hand; delete draft.unsure; state.done='HAND'; await drawer.load(); }
  };
  const PAGES={counter,money:moneyPage,prices,choices,drawer,day,voucher};

  // Last of all, when every step above is known: a button of these views may run any of them.
  if (state.loading) return wrap(el('p',{role:'status',text:t('ap.loading')}));
  if (state.error) {
    alert.append(el('p',{className:'ap-note'},t(state.error.word),state.error.ref?info(state.error.ref):null));
    if (state.error.read && !draft.pending) return wrap(button('ap.retry',()=>{ state.error=null; void work(()=>PAGES[page].load()); }));
  }
  if (draft.unsure && !state.error) alert.append(el('p',{className:'ap-note',text:t('ap.sale.handUnsure')}));
  if (page==='voucher' && r.record && state.ready && voucherMemory().pending) return recoverRefund(voucherMemory());
  if (draft.pending) {
    const {op,input,scope}=draft.pending;
    // An unknown result is never permission to prepare or publish another list.
    // Let the editor inspect current lists and refresh without discarding the attempt.
    if (op==='prepare_price_list' && draft.pending.inspect) {
      if (!state.setup || state.error?.read) return wrap(t('ap.sale.no.price'),
        button('ap.again',()=>void work(()=>prices.load())));
      return prices.view(true);
    }
    return wrap(state.error?null:el('p',{className:'ap-note',text:t('ap.desk.unknown')}),submit(t('ap.sale.sendAgain'),()=>{
      if (op==='prepare_price_list') {
        if (draft.pending?.input===input && draft.edit) void work(()=>savePrices(draft.edit,input));
      } else go(op,input,scope);
    }));
  }
  if (!state.ready) {
    if (!state.error) queueMicrotask(()=>void work(()=>PAGES[page].load()));
    return wrap(el('p',{role:'status',text:t('ap.loading')}));
  }
  if (page==='prices' && state.inspect && draft.edit) return prices.view(true);
  return PAGES[page].view();
}
