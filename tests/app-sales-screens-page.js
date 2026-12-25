// The browser side of tests/app-sales-screens.test.mjs: a scripted server and the steps a person takes. Each step is an entry of `steps`; a step
// that ends on a page worth a look returns its name, and the driver then checks that page in every width and language with `check`.
export async function start(words) {
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,BS,B,S,SS,WALK,RAHIM,PCS]=[1,2,3,4,5,6,7,8,9].map(u);
  const id=n=>'a'+n.repeat(7)+'-'+n.repeat(4)+'-4'+n.repeat(3)+'-8'+n.repeat(3)+'-'+n.repeat(12);
  const [CAKE,BUN,LIST,PROOF,TILL,ME,OTHER,RECEIPT,SHELF,BACK]=['0','1','2','3','4','5','6','7','8','9'].map(id);
  const SALE=n=>`b0000000-0000-4000-8000-00000000000${n}`;
  const LINE=n=>`c0000000-0000-4000-8000-00000000000${n}`;
  const ids={T,E,BS,B,S,SS,WALK,RAHIM,PCS,CAKE,BUN,LIST,PROOF,TILL,ME,OTHER,RECEIPT,SHELF,BACK};
  const at='2026-12-24T10:00:00.000Z',w=(key,p={})=>Object.entries(p).reduce((s,[k,v])=>s.replaceAll('{'+k+'}',v),words[key].BN);
  const world=window.world={me:ME,settings:null,lists:[],drawers:[],sales:[],drop:null,refuse:{},releasable:false,advances:[]}, sent=window.sent=[], asked=[];
  const ok=receipt=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:RECEIPT,...receipt}}}), no=(status,code,reason)=>({status,body:{code,reason}});
  const lines=()=>world.lists.find(x=>x.state==='IN_FORCE')?.lines ?? [];
  const label={[CAKE]:'Synthetic cake',[BUN]:'T20 bun'}, people={[WALK]:'Synthetic walk-in',[RAHIM]:'Rahim_2'};
  // A long list of customers: the server leaves Rahim out, says so, and finds him by name.
  const crowd=(find,rows)=>{ const found=find ? rows.filter(x=>x.label.toLowerCase().includes(find.toLowerCase())) : world.crowd ? rows.filter(x=>x.id!==RAHIM) : rows; return {customers:found,customers_more:find ? 0 : rows.length-found.length}; };
  const missing=()=>[...(world.settings?[]:['SALES_SETTINGS_MISSING']),...(lines().length?[]:['PRICE_LIST_MISSING']),...(world.noRole?['ACCOUNT_ROLE_UNASSIGNED:SALES_REVENUE']:[])];
  const drawers=()=>world.drawers.filter(d=>d.state!=='CLOSED').map(d=>({cash_shift_id:d.cash_shift_id,mine:d.custodian_id===world.me,opened_at:at,currency:'BDT',state:d.state}));
  const ADVANCE=n=>`d0000000-0000-4000-8000-00000000000${n}`, CASH=n=>`e0000000-0000-4000-8000-00000000000${n}`, OWES=n=>`f0000000-0000-4000-8000-00000000000${n}`;
  const keep=(party,amount)=>{ const n=world.advances.length+1; world.advances.push({id:ADVANCE(n),tender_id:CASH(n),customer_id:party,customer_label:people[party],taken_at:at,currency:'BDT',amount,left:amount,requests:[]}); };
  const bill=x=>({order_id:x.id,order_code:x.order_code,open_item_id:OWES(x.id.at(-1)),named:x.customer_id!==WALK,customer_id:x.customer_id,customer_label:people[x.customer_id],sold_at:at,on_credit:x.on_credit,cash_shift_id:TILL,currency:'BDT',net:x.net,owed:x.owed});
  const unit=()=>'pcs';
  const row=x=>({id:x.id,returned:x.returned ?? '0',business_id:B,site_id:S,site_label:'North WH-1',order_code:x.order_code,customer_id:x.customer_id,customer_label:people[x.customer_id],sold_at:at,on_credit:x.on_credit,
    currency:'BDT',gross:x.gross,discount:'0',net:x.net,paid:x.paid,owed:x.owed,state:x.back?'CANCELLED':x.owed==='0'?'PAID':x.paid==='0'?'UNPAID':'PARTIAL'});
  const list=(input,rows)=>({as_of:at,snapshot:'f'.repeat(64),page:0,next_page:null,complete:true,business_id:input.business_id,site_id:input.site_id??null,rows});
  const commands={set_sales_settings:'SetSalesSettings',prepare_price_list:'PreparePriceList',approve_price:'ApprovePrice',commit_order:'CommitOrder',b04_record_cash_tender:'RecordCashTender',
    open_cash_sheet:'OpenEvidenceIntent',register_cash_sheet:'RegisterCashCountEvidence',b04_manage_cash_shift:'ManageCashShift',
    open_return_slip:'OpenEvidenceIntent',register_return_slip:'RegisterSaleReturnEvidence',request_sale_return_approval:'CancelOrder',cancel_order:'CancelOrder',request_part_return_approval:'AcceptReturn',accept_return:'AcceptReturn',b04_record_verified_refund:'RecordVerifiedRefund',
    use_customer_advance:'AllocateOpenItem',request_advance_refund_approval:'RecordVerifiedRefund'};
  const shift={}, owedBack=()=>world.sales.filter(x=>x.back?.left);
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:BS,scope_kind:'BUSINESS',label:'Bakery',entity_id:E,business_id:B},{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'North WH-1',entity_id:E,business_id:B,site_id:S}]}),
    sales_setup:input=>{ const shown=world.lists.find(x=>x.price_rule_id===(input.price_rule_id ?? world.lists.find(y=>y.state==='IN_FORCE')?.price_rule_id ?? world.lists[0]?.price_rule_id));
      return {as_of:at,complete:true,business_id:B,business_label:'Bakery',price_scope_id:BS,currency:'BDT',shown:shown?.price_rule_id ?? null,
        lists:world.lists.map(({lines,...x})=>({...x,line_count:lines.length,prepared_by_me:x.by===world.me})),
        lines:(shown?.lines ?? []).map(x=>({...x,item_label:label[x.item_id],unit:'pcs',...(world.noCost?{}:{cost:x.item_id===CAKE?'10.76923077':'2.5',below_cost:x.item_id===CAKE})})),
        items:[CAKE,BUN].map(item_id=>({item_id,item_label:label[item_id],units:[{uom_id:PCS,unit:'pcs',usual:true}]})),items_more:world.items_more ?? 0,
        settings:{revision:world.settings?1:0,walk_in_customer_id:null,max_discount_percent:'0',customer_credit_allowed:false,walk_in_unpaid_stops_next_sale:true,cash_only_into_own_drawer:true,price_needs_second_person:false,sale_below_cost_stops:false,return_paper_required:false,customer_advance_allowed:true,return_days_limit:null,
          ...world.settings,walk_in_customer_label:people[world.settings?.walk_in_customer_id] ?? null,sites:[{site_id:S,site_label:'North WH-1',location_id:world.from ?? SHELF,chosen:!!world.from,locations:[{location_id:SHELF,location_code:'SHELF-1'},{location_id:BACK,location_code:'BACK-2'}]}],
          ...crowd(input.find,[{id:WALK,label:people[WALK]},{id:RAHIM,label:people[RAHIM]}])}}; },
    sales_counter:input=>({as_of:at,complete:true,business_id:B,site_id:S,site_label:'North WH-1',missing:missing(),settings:world.settings,walk_in:world.settings?{id:WALK,label:people[WALK]}:null,sells_from:SHELF,
      price_list:lines().length?{id:LIST,effective_from:at,currency:'BDT',lines:lines().map(x=>({...x,item_label:label[x.item_id],unit:'pcs',on_sale:true}))}:null,
      ...crowd(input.find,[{id:RAHIM,label:people[RAHIM],credit:!world.noCredit}]),drawers:drawers(),unpaid_count:world.sales.filter(x=>x.owed!=='0').length,unpaid:world.sales.filter(x=>x.owed!=='0').map(bill),
      advance_missing:world.noAdvanceRole?['ACCOUNT_ROLE_UNASSIGNED:CUSTOMER_ADVANCE']:[],advances_count:world.advances.filter(x=>x.left!=='0').length,advances:world.advances.filter(x=>x.left!=='0'),
      give_back_count:owedBack().length,give_back:owedBack().map(x=>({order_id:x.id,order_code:x.order_code,customer_label:people[x.customer_id],cancelled_at:at,currency:'BDT',amount:x.back.left}))}),
    cash_drawers:()=>({as_of:at,complete:true,business_id:B,site_id:S,site_label:'North WH-1',my_id:world.me,currency:'BDT',missing:[],
      drawers:world.drawers.map(d=>({...d,mine:d.custodian_id===world.me,can_release:d.state==='HELD' && world.releasable,unpaid_sales:d.state==='CLOSED'?null:world.sales.filter(x=>x.owed!=='0' && !x.on_credit).length}))}),
    sales:input=>list(input,world.sales.map(row)),
    customer_dues:input=>list(input,world.sales.filter(x=>x.owed!=='0').map(row)),
    customer_payments:input=>list(input,[...world.advances.map(x=>({id:x.tender_id,business_id:B,site_id:S,site_label:'North WH-1',kind:'ADVANCE',order_id:null,order_code:null,customer_id:x.customer_id,customer_label:x.customer_label,currency:'BDT',amount:x.amount,paid_at:at})),
      ...world.sales.filter(x=>x.paid!=='0').map(x=>({id:RECEIPT,kind:'BILL',business_id:B,site_id:S,site_label:'North WH-1',order_id:x.id,order_code:x.order_code,customer_id:x.customer_id,customer_label:people[x.customer_id],
      currency:'BDT',amount:x.paid,paid_at:at}))]),
    daily_sales:input=>list(input,[{day:'2026-12-24',business_id:B,site_id:S,site_label:'North WH-1',currency:'BDT',orders:2,gross:'34.5',discount:'0.5',net:'34',received:'24',owed:'10',cost:'14',back_orders:1,back_net:'24',given_back:'9',to_give_back:'15',back_cost:'4',back_parts:1,back_waste:'1.25',advance_in:'7',advance_back:'2',from_advance:'5'}]),
    below_cost:input=>list(input,[{id:RECEIPT,order_id:SALE(1),order_code:'BK-1',sold_at:at,day:'2026-12-24',item_id:CAKE,item_label:label[CAKE],qty:'1',unit:'pcs',net:'8',cost:'10.5',loss:'2.5',business_id:B,site_id:S,site_label:'North WH-1',currency:'BDT'}]),
    sale:input=>{ const x=world.sales.find(y=>y.id===input.order_id); return {as_of:at,complete:true,...row(x),business_label:'Bakery',returned:x.returned ?? '0',return_rules:world.rules ?? {paper_required:false,days_limit:null,last_day:null,too_late:false},
      returns:x.parts ?? [],refund:x.refund ? {return_id:SHELF,tender_id:RECEIPT,paid_at:at,currency:'BDT',cash_only_from_own_drawer:true,drawers:drawers(),...x.refund} : null,
      return_requests:world.partAsked?.order_id===x.id ? [{request_id:PROOF,state:world.partState ?? 'SUBMITTED',mine:true,asked_at:at,valid_until:'2099-01-01T00:00:00Z',can_finish:world.partState==='APPROVED' && !world.partOld,approver_involved:false,outdated:!!world.partOld,return:world.partAsked}] : [],
      lines:x.lines.map((l,i)=>({id:LINE(i+1),line_no:i+1,precision:0,left:String(l.qty-(l.back ?? 0)),returned:String(l.back ?? 0),item_id:l.item_id,item_label:label[l.item_id],
      uom_id:PCS,unit:'pcs',qty:l.qty,unit_price:'10.5',discount:'0',net:x.net})),payments:x.paid==='0'?[]:[{id:RECEIPT,amount:x.paid,paid_at:at,from_advance:!!x.fromAdvance}],
      cancellation:x.back?{id:BACK,cancelled_at:at,reason:x.back.reason,paper_no:x.back.paper_no ?? null,paid:x.paid,cash_only_from_own_drawer:true,drawers:drawers(),give_back:x.back.left?[{tender_id:RECEIPT,paid_at:at,amount:x.back.left,currency:'BDT'}]:[]}:null,
      requests:x.back || !world.returnAsked ? [] : [{request_id:PROOF,state:world.approved?'APPROVED':'SUBMITTED',mine:world.mineAsked!==false,asked_at:at,valid_until:'2099-01-01T00:00:00Z',can_finish:!!world.approved && !world.involved,
        approver_involved:!!world.involved,return:world.returnAsked}]}; },
    open_return_slip:()=>ok({intent_id:RECEIPT}),register_return_slip:()=>ok({artifact_id:PROOF}),
    request_sale_return_approval:({valid_until,...input})=>{ world.returnAsked=input; return ok({approval_request_id:PROOF}); },
    cancel_order:input=>{ if (!world.approved) return no(409,'not_approved','APPROVAL_INVALID'); const x=world.sales.find(y=>y.id===input.order_id); Object.assign(x,{back:{reason:input.reason,paper_no:input.evidence_id && last('register_return_slip').input.paper_no,left:x.paid==='0'?null:x.paid},owed:'0'}); return ok({cancellation_id:BACK}); },
    request_part_return_approval:({valid_until,...input})=>{ world.partAsked=input; world.partOld=false; world.partState='SUBMITTED'; return ok({approval_request_id:PROOF}); },
    accept_return:input=>{ const x=world.sales.find(y=>y.id===input.order_id); for (const l of input.return_lines) { const y=x.lines[Number(l.original_line_id.at(-1))-1]; y.back=(y.back ?? 0)+Number(l.qty); }
      Object.assign(x,{returned:'24',refund:{all:'24',amount:'20'},parts:[{id:SHELF,returned_at:at,reason:input.reason,paper_no:input.evidence_ids ? last('register_return_slip').input.paper_no : null,net:'24',lines:input.return_lines.map((l,i)=>({line_no:i+1,item_label:label[x.lines[i].item_id],qty:l.qty,unit:'pcs',condition:l.condition,disposition:l.disposition,net:i?'3':'21'}))}]});
      delete world.partAsked; return ok({return_id:SHELF,amount:'24'}); },
    request_advance_refund_approval:({valid_until,...refund})=>{ world.advances.find(x=>x.id===refund.refund_id).requests=[{request_id:PROOF,state:'SUBMITTED',mine:true,asked_at:at,valid_until,can_finish:false,outdated:false,approver_involved:false,refund}]; return ok({request_id:PROOF}); },
    use_customer_advance:input=>{ const x=world.sales.find(y=>OWES(y.id.at(-1))===input.open_item_id), a=world.advances.find(y=>y.tender_id===input.tender_id); a.left=String(Number(a.left)-Number(input.amount)); x.owed=String(Number(x.owed)-Number(input.amount)); x.paid=String(Number(x.paid)+Number(input.amount)); x.fromAdvance=true; return ok({}); },
    b04_record_verified_refund:input=>{ const mine=world.advances.find(x=>x.id===input.refund_id); if (mine) { mine.left='0'; return ok({}); } const part=world.sales.find(x=>x.refund); if (input.refund_id===SHELF) { part.refund=input.amount==='20' ? {all:'4',amount:'4'} : null; return ok({}); } delete world.sales.find(x=>x.back?.left===input.amount).back.left; return ok({}); },
    set_sales_settings:input=>{ const {business_id,expected_revision,sell_from,...rest}=input; world.settings={walk_in_customer_id:null,max_discount_percent:'0',customer_credit_allowed:false,walk_in_unpaid_stops_next_sale:true,
      cash_only_into_own_drawer:true,price_needs_second_person:false,sale_below_cost_stops:false,return_paper_required:false,customer_advance_allowed:true,return_days_limit:null,...world.settings,...rest}; if (sell_from) world.from=sell_from[0].location_id; return ok({revision:1}); },
    prepare_price_list:input=>{ world.lists.unshift({price_rule_id:LIST,state:'DRAFT',revision:null,effective_from:null,effective_to:null,currency:'BDT',note:input.note ?? null,replaces_waiting:input.replaces_waiting===true,proof_id:PROOF,prepared_at:at,by:world.me,lines:input.lines});
      return ok({price_rule_id:LIST,proof_id:PROOF}); },
    approve_price:input=>{ Object.assign(world.lists[0],{state:'IN_FORCE',revision:1,effective_from:input.effective_from}); return ok({}); },
    commit_order:input=>{ const n=world.sales.length+1, net=n===1?'24':'10.5';
      world.sales.push({id:SALE(n),order_code:'BK-'+n,customer_id:input.customer_id,on_credit:input.customer_id!==WALK,gross:net,net,paid:'0',owed:net,lines:input.order_lines});
      return ok({order_id:SALE(n),order_code:'BK-'+n,net_amount:net}); },
    b04_record_cash_tender:input=>{ const x=world.sales.find(y=>y.id===input.order_id), kept=Number(input.advance_amount ?? 0); if (kept) keep(input.party_id ?? x.customer_id,input.advance_amount); if (x) { x.paid=String(Number(input.amount)-kept); x.owed=String(Number(x.owed)-Number(input.amount)+kept); } return ok({}); },
    open_cash_sheet:()=>ok({intent_id:RECEIPT}),register_cash_sheet:()=>ok({artifact_id:PROOF}),
    b04_manage_cash_shift:input=>{ const open=world.drawers.find(d=>d.state!=='CLOSED');
      if (input.action==='OPEN') world.drawers.unshift({cash_shift_id:world.drawers.length ? RECEIPT : TILL,custodian_id:input.custodian_id,opened_at:at,currency:'BDT',state:'OPEN',held_for:null,closed_at:null});
      else if (input.action==='CLOSE' && world.withinLimit) Object.assign(open,{state:'CLOSED',closed_at:at,counted:input.counted_amount,expected:'100',difference:'-1'});
      else if (input.action==='CLOSE') Object.assign(open,{state:'HELD',held_for:'CLOSE_COUNT',counted:input.counted_amount,expected:'124',difference:'-4'});
      else if (input.action==='HOLD') Object.assign(open,{state:'HELD',held_for:'HOLD'});
      else Object.assign(open,{state:'CLOSED',held_for:null,closed_at:at,can_release:false});
      return ok({}); }};
  const reads=Object.keys(answers).filter(x=>!commands[x]);
  const catalog=()=>({ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
    screens:Object.fromEntries(['sales_setup','sales_counter','cash_drawers','b04_tenders','sale_return','customer_advance','b04_bank'].map(x=>[x,{ops:Object.keys(commands),authority:Object.values(commands)}])),explore:{ops:{}}});
  const post=async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:catalog()};
    asked.push({op,scope_id});
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    if (world.refuse[op]) { const x=world.refuse[op]; delete world.refuse[op]; return no(...x); }
    if (world.drop===op) { world.drop=null; answers[op](input,scope_id); throw Error('connection lost'); }
    if (!answers[op]) return {status:200,body:{rows:[]}};
    const answer=answers[op](input ?? {},scope_id);
    return answer.status ? answer : {status:200,body:answer};
  };
  // The words come packed, as the signed-in shell gives them: those of the sales pages arrive with the pages.
  const pack=await import('/app-text.js'),unpack=async text=>new Response(new Blob([Uint8Array.from(atob(text),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  const app=window.front=mountApp(document.querySelector('#app'),{staticAssets:async()=>[await unpack(pack.default),await unpack(pack.layout)]});
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post});

  // ---- hands and eyes
  const root=document.querySelector('#app'), text=()=>root.innerText, pause=ms=>new Promise(r=>setTimeout(r,ms));
  const same=(got,want,why='')=>{ const a=JSON.stringify(got),b=JSON.stringify(want); if (a!==b) throw Error(`${why}\n got ${a}\nwant ${b}`); };
  const until=async(test,why)=>{ for (let i=0;i<200;i++) { try { if (test()) return; } catch {} await pause(25); } throw Error(`${why} did not come: ${text()}`); };
  const sees=(key,p)=>until(()=>text().includes(w(key,p)),key), says=what=>until(()=>text().includes(what),what);
  const hides=key=>{ if (text().includes(w(key))) throw Error(key+' is shown: '+text()); };
  const named=key=>[...root.querySelectorAll('button')].find(b=>b.innerText.trim()===w(key) && !b.disabled);
  const tap=async key=>{ await until(()=>named(key),key+' button'); named(key).click(); await pause(0); };
  const tap2=async(key,p)=>{ const find=()=>[...root.querySelectorAll('button')].find(x=>x.innerText.trim()===w(key,p) && !x.disabled); await until(find,key); find().click(); await pause(0); };
  const fill=async(field,value)=>{ await until(()=>document.getElementById(field),field); const x=document.getElementById(field); x.value=value; x.dispatchEvent(new Event(x.tagName==='SELECT'?'change':'input',{bubbles:true})); await pause(0); };
  const go=async hash=>{ location.hash='#/o'; await pause(30); location.hash=hash; await pause(30); };
  const goods=async name=>{ await until(()=>[...root.querySelectorAll('.ap-goods button')].some(b=>b.innerText.includes(name)),name); [...root.querySelectorAll('.ap-goods button')].find(b=>b.innerText.includes(name)).click(); };
  const last=op=>sent.filter(x=>x.op===op).at(-1), count=op=>sent.filter(x=>x.op===op).length;
  const b='#/b/'+B, s=b+'/s/'+S;

  window.check=name=>{
    if (document.documentElement.scrollWidth>innerWidth) return name+' is wider than the screen';
    const small=[...document.querySelectorAll('.ap-desk button:not([hidden]),.ap-desk a,.ap-desk select,.ap-desk input,.ap-report button,.ap-report a')].filter(e=>e.offsetParent && e.getBoundingClientRect().height<44).map(e=>e.textContent.slice(0,30));
    if (small.length) return name+' has small targets: '+small;
    // Every word on a pressed card can be read: its colour stands out from the card (WCAG 4.5).
    const light=c=>{ const [r,g,b]=c.match(/[\d.]+/g).map(Number).map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4); return .2126*r+.7152*g+.0722*b; };
    for (const card of document.querySelectorAll('button.ap-row')) for (const e of [card,...card.querySelectorAll('*')]) if (card.offsetParent && e.textContent.trim()) {
      const [x,y]=[light(getComputedStyle(e).color),light(getComputedStyle(card).backgroundColor)].sort((p,q)=>q-p);
      if ((x+.05)/(y+.05)<4.5) return name+' cannot be read: '+e.textContent.slice(0,40);
    }
    const bad=[...Object.values(ids),'UTC','undefined','null','NaN','ap.','CLOSE_COUNT','IN_FORCE','HELD'].filter(x=>text().includes(x));
    return bad.length ? name+' shows '+bad+': '+text() : null;
  };
  window.steps=[
    // Nothing is set up: the counter says what is missing and where to do it, and sells nothing.
    async()=>{ world.noRole=true; await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.lack.title'); await sees('ap.sale.lack.settings'); await sees('ap.sale.lack.price');
      await sees('ap.sale.lack.role',{name:w('ap.role.SALES_REVENUE')}); if (named('ap.sale.cash')) throw Error('it sells'); same(root.querySelector('.ap-desk a[href*="B32"]')?.getAttribute('href'),b+'/sales/B32'); world.noRole=false; return 'counter-empty'; },
    // B32, choices: only what was changed is sent, at the business's own place.
    async()=>{ await go(b+'/sales/B32/f/set_sales_settings'); await tap('ap.desk.save'); await sees('ap.sale.walkInRule'); same(count('set_sales_settings'),0);
      await fill('walkIn',WALK); await fill('discount','১০০.৫'); await tap('ap.desk.save'); await sees('ap.sale.percentRule'); await fill('discount','১০'); await fill('customer_credit_allowed','true');
      await fill('price_needs_second_person','true'); await fill('sale_below_cost_stops','true'); await fill('return_paper_required','true'); for (const x of ['৪০০০','1.5']) { await fill('returnDays',x); await tap('ap.desk.save'); await sees('ap.sale.daysRule'); } await fill('returnDays','৭'); await fill('from-'+S,BACK); return 'choices'; },
    async()=>{ await tap('ap.desk.save'); await sees('ap.desk.saved'); const x=last('set_sales_settings'); same(x.scope_id,BS);
      same(x.input,{business_id:B,expected_revision:0,walk_in_customer_id:WALK,max_discount_percent:'10',customer_credit_allowed:true,price_needs_second_person:true,sale_below_cost_stops:true,return_paper_required:true,return_days_limit:7,sell_from:[{site_id:S,location_id:BACK}]});
      await tap('ap.desk.save'); await sees('ap.sale.no.unchanged'); same(count('set_sales_settings'),1); },
    // A server that does not know a choice yet: the page does not ask about it, and does not send it.
    async()=>{ const now=answers.sales_setup; answers.sales_setup=input=>{ const x=now(input); for (const k of ['sale_below_cost_stops','return_paper_required','customer_advance_allowed','return_days_limit']) delete x.settings[k]; return x; };
      await go(b+'/sales/B32'); await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.sale.opt.price_needs_second_person'); for (const k of ['opt.sale_below_cost_stops','opt.return_paper_required','opt.customer_advance_allowed','returnDays']) hides('ap.sale.'+k);
      answers.sales_setup=now; await go(b+'/sales/B32'); await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.sale.opt.sale_below_cost_stops');
      // An empty limit is no limit, and it is sent as that.
      same(document.getElementById('returnDays').value,'৭'); await fill('returnDays',''); await tap('ap.desk.save'); await sees('ap.desk.saved'); same(last('set_sales_settings').input,{business_id:B,expected_revision:1,return_days_limit:null}); },
    // B32, prices: a product without a price stays off the list; the person who prepared it does not start it where the business asks for two.
    async()=>{ await go(b+'/sales/B32/f/prepare_price_list'); await sees('ap.sale.noList'); await tap('ap.sale.firstList'); await tap('ap.sale.saveList'); await sees('ap.sale.oneprice');
      await fill(`price-${CAKE}-${PCS}`,'০'); await tap('ap.sale.saveList'); await sees('ap.sale.badPrice',{name:'Synthetic cake'}); await fill(`price-${CAKE}-${PCS}`,'১০.৫০'); await fill(`price-${BUN}-${PCS}`,'3'); await fill('note','Synthetic list'); return 'prices-form'; },
    async()=>{ await tap('ap.sale.saveList'); await sees('ap.sale.prepared'); const x=last('prepare_price_list'); same(x.scope_id,BS);
      same(x.input,{scope_id:BS,expected_revision:0,lines:[{item_id:CAKE,uom_id:PCS,unit_price:'10.50'},{item_id:BUN,uom_id:PCS,unit_price:'3'}],note:'Synthetic list'});
      await sees('ap.sale.secondPerson'); if (named('ap.sale.publish')) throw Error('the same person starts it'); return 'prices-draft'; },
    async()=>{ world.me=OTHER; await go(b+'/sales/B32/f/approve_price'); await sees('ap.sale.startHint'); world.refuse.approve_price=[409,'conflict','price_list_changed_since_prepared']; await tap('ap.sale.publish'); await sees('ap.sale.no.price');
      same([last('approve_price').input.price_rule_id,last('approve_price').input.proof_id,last('approve_price').scope_id],[LIST,PROOF,BS]);
      const from=Date.parse(last('approve_price').input.effective_from)-Date.parse(at); if (!(from>=0 && from<60000)) throw Error('the first list starts now, by the time of the server: '+from);
      await tap('ap.sale.publish'); await sees('ap.sale.published'); await sees('ap.sale.list.IN_FORCE'); await says(w('ap.sale.cost')+' ৳১০.৭৭'); await says(w('ap.sale.cost')+' ৳২.৫'); same(text().split(w('ap.sale.belowCost')).length,2); world.me=ME; return 'prices'; },
    // B32: a list with a wrong date waits. The next one either follows it or, said in plain words, takes its place.
    async()=>{ world.lists.unshift({...world.lists[0],price_rule_id:RECEIPT,state:'SCHEDULED',revision:2,effective_from:'2027-12-20T04:00:00.000Z',lines:[{item_id:CAKE,uom_id:PCS,unit_price:'99'}]}); await go(b+'/sales/B32/f/prepare_price_list'); await sees('ap.sale.list.SCHEDULED');
      await tap('ap.sale.newList'); await until(()=>document.getElementById(`price-${CAKE}-${PCS}`)?.value==='৯৯','an ordinary next list follows the waiting one'); if (/বাদ যাবে/.test(text())) throw Error('it replaces nothing'); [...root.querySelectorAll('.ap-sheet button')].filter(x=>x.innerText.trim()==='ফিরে যান').at(-1).click();
      world.items_more=3; await tap('ap.sale.replaceList'); await until(()=>document.getElementById(`price-${CAKE}-${PCS}`)?.value.startsWith('১০.৫'),'made from the prices of today'); await says('বাদ যাবে'); await sees('ap.sale.moreItems',{n:'৩'}); return 'prices-replace'; },
    async()=>{ await tap('ap.sale.saveList'); await sees('ap.sale.prepared'); same([last('prepare_price_list').input.replaces_waiting,last('prepare_price_list').input.expected_revision],[true,2]); await says('বাদ যাবে'); return 'prices-replace-draft'; },
    async()=>{ world.lists=world.lists.filter(x=>x.state!=='DRAFT'); world.lists[0].state='REPLACED'; world.items_more=0; await go(b+'/sales/B31'); await go(b+'/sales/B32/f/prepare_price_list'); await sees('ap.sale.list.REPLACED'); await until(()=>!named('ap.sale.replaceList'),'nothing waits'); world.lists.shift(); },
    // S13: no sale without a drawer; it is opened with counted money, in three steps that carry the very same facts.
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.noDrawer'); if (named('ap.sale.cash')) throw Error('it sells without a drawer'); await go(s+'/money/S13/f/b04_manage_cash_shift');
      await tap('ap.sale.do.OPEN'); await sees('ap.sale.countRule'); await fill('count','১০০'); await tap('ap.sale.do.OPEN'); await sees('ap.sale.sure.OPEN'); same(sent.filter(x=>/cash_/.test(x.op)).length,0); return 'drawer-sure'; },
    async()=>{ world.drop='register_cash_sheet'; await tap('ap.sale.do.OPEN'); await sees('ap.desk.unknown'); same(count('b04_manage_cash_shift'),0); await tap('ap.sale.sendAgain'); await sees('ap.sale.did.OPEN');
      const [a,c]=sent.filter(x=>x.op==='register_cash_sheet'); same([c.key,c.input],[a.key,a.input],'the same step again'); same(count('open_cash_sheet'),1);
      const facts=({site_id,custodian_id,action,actual_at,counted_amount,currency})=>({site_id,custodian_id,action,actual_at,counted_amount,currency}), want=facts(last('open_cash_sheet').input);
      same({...want,actual_at:0},{site_id:S,custodian_id:ME,action:'OPEN',actual_at:0,counted_amount:'100',currency:'BDT'}); same(facts(c.input),want); same(facts(last('b04_manage_cash_shift').input),want);
      same([c.input.intent_id,last('b04_manage_cash_shift').input.sheet_id,c.scope_id],[RECEIPT,PROOF,SS]); hides('ap.sale.difference'); return 'drawer-open'; },
    // S12: the basket; the total is exact, a lower price is sent only where it was written.
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await tap('ap.sale.cash'); await sees('ap.sale.empty'); await goods('Synthetic cake'); await goods('Synthetic cake'); await goods('bun'); await says('৳২৪'); return 'counter'; },
    async()=>{ await fill('line-1-price','২.৭'); await says('৳২৩.৭'); await fill('line-1-price',''); await says('৳২৪'); await fill('line-0-qty','0'); await tap('ap.sale.cash'); await sees('ap.qtyRule'); await fill('line-0-qty','২');
      world.refuse.commit_order=[409,'conflict','stock_negative_not_allowed']; await tap('ap.sale.cash'); await sees('ap.sale.no.stock'); same(last('commit_order').scope_id,SS);
      same(last('commit_order').input,{customer_id:WALK,price_version_id:LIST,cash_shift_id:TILL,currency:'BDT',channel:'COUNTER',delivery_method:'HAND_OVER',
        order_lines:[{line_key:'1',item_id:CAKE,uom_id:PCS,qty:'2'},{line_key:'2',item_id:BUN,uom_id:PCS,qty:'1'}]}); await says('bun');
      // This business stops a sale below cost: the seller reads that in plain words, and the basket stays.
      world.refuse.commit_order=[422,'rejected','sale_below_cost']; await tap('ap.sale.cash'); await sees('ap.sale.no.cost'); await says('bun'); return 'counter-refused'; },
    // The answer of the sale is lost: nothing but the same sale can be sent, and it is made once.
    async()=>{ world.drop='commit_order'; await tap('ap.sale.cash'); await sees('ap.desk.unknown'); if (root.querySelector('.ap-goods')) throw Error('a new sale is possible'); const key=last('commit_order').key;
      const answer=answers.commit_order; answers.commit_order=()=>ok({order_id:SALE(1),order_code:'BK-1',net_amount:'24'}); await tap('ap.sale.sendAgain'); await sees('ap.sale.payNow'); answers.commit_order=answer;
      same(last('commit_order').key,key); same(world.sales.length,1); await fill('given','২০'); await tap('ap.sale.take'); await sees('ap.sale.givenRule'); await fill('given','৫০'); await says(w('ap.sale.change')+' ৳২৬'); return 'pay'; },
    async()=>{ await fill('amount','২৪.০১'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); same(count('b04_record_cash_tender'),0); await fill('amount','২৪'); await tap('ap.sale.take'); await sees('ap.sale.paid',{code:'BK-১'}); await says('৳২৬');
      const {input,scope_id}=last('b04_record_cash_tender'); same([input,scope_id],[{cash_shift_id:TILL,order_id:SALE(1),amount:'24',currency:'BDT'},SS],'the server dates the money'); return 'paid'; },
    // A named customer buys on credit, and pays a part of it from the list of dues.
    async()=>{ await goods('Synthetic cake'); if (named('ap.sale.credit')) throw Error('no credit without a name'); await fill('customer',RAHIM); await until(()=>named('ap.sale.credit'),'credit');
      world.noCredit=true; await fill('customer',WALK); await go(b+'/sales/B31'); await go(s+'/sales/S12/f/commit_order'); await goods('Synthetic cake'); await fill('customer',RAHIM); if (named('ap.sale.credit')) throw Error('no credit for who once stood for the walk-in customers');
      world.noCredit=false; await fill('customer',WALK); world.crowd=true; await go(b+'/sales/B31'); await go(s+'/sales/S12/f/commit_order'); await goods('Synthetic cake'); await sees('ap.sale.moreCustomers',{n:'১'}); if (document.querySelector(`#customer option[value="${RAHIM}"]`)) throw Error('he is on the list'); return 'counter-crowd'; },
    async()=>{ await fill('who','rahim'); await tap('ap.screen.O28'); await until(()=>document.querySelector(`#customer option[value="${RAHIM}"]`),'found by name'); await fill('customer',RAHIM); await fill('who',''); await tap('ap.screen.O28');
      await until(()=>document.getElementById('customer')?.value===RAHIM && text().includes(w('ap.sale.moreCustomers',{n:'১'})),'who was chosen stays chosen'); world.crowd=false; await tap('ap.sale.credit'); await sees('ap.sale.soldOnCredit',{code:'BK-২'}); same(last('commit_order').input.customer_id,RAHIM);
      await go(b+'/sales/B37'); await says('Rahim_২'); await says('৳১০.৫'); return 'dues'; },
    async()=>{ root.querySelector('a[href*="b04_record_cash_tender"]').click(); await fill('amount','২'); return 'money'; },
    async()=>{ await tap('ap.sale.take'); await sees('ap.sale.paid',{code:'BK-২'}); same([last('b04_record_cash_tender').input.order_id,last('b04_record_cash_tender').input.amount],[SALE(2),'2']); return 'money-list'; },
    // The day and one voucher.
    async()=>{ await go(b+'/sales/B31'); await says('BK-১'); await sees('ap.sale.onCredit'); return 'sales'; },
    async()=>{ await tap('ap.report.daily_sales'); await sees('ap.sale.cost'); await says('৳১৪'); await says(w('ap.sale.takenBack')+' ৳২৪'); await says(w('ap.sale.did.GIVEN')+' ৳৯'); await says(w('ap.sale.waste')+' ৳১.২৫'); for (const [k,n] of [['ADVANCE','৭'],['ADVANCE_BACK','২'],['FROM_ADVANCE','৫']]) await says(w('ap.sale.kind.'+k)+' ৳'+n); return 'days'; },
    async()=>{ await tap('ap.report.below_cost'); await says(w('ap.sale.loss')+' ৳২.৫'); await says(w('ap.sale.soldFor')+' ৳৮'); await says('BK-১'); same(root.querySelector('.ap-report a[href*="/f/sale/"]').getAttribute('href').includes(SALE(1)),true); return 'below-cost'; },
    async()=>{ await go(b+'/money/B40'); await says('৳২৪'); root.querySelector('a[href*="/f/sale/"]').click(); await sees('ap.sale.got'); await says('BK-১'); await sees('ap.sale.nothingOwed'); return 'voucher'; },
    // The whole sale comes back: a reason, the approval of another person, the goods, and then the money out of the person's own drawer.
    async()=>{ await tap('ap.sale.takeBack'); await sees('ap.sale.takeBackWhy'); await tap('ap.desk.ask'); await sees('ap.sale.reasonRule'); same(count('request_sale_return_approval'),0); await fill('reason',' Synthetic wrong cake '); return 'return-form'; },
    async()=>{ await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED'); const {input,scope_id}=last('request_sale_return_approval'); same([input.order_id,input.reason,scope_id],[SALE(1),'Synthetic wrong cake',T]);
      const ends=Date.parse(input.valid_until)-Date.parse(at); if (!(ends>=86400000 && ends<86460000)) throw Error('one day: '+ends); await tap('ap.desk.checkApproval'); await sees('ap.desk.asked.SUBMITTED');
      if (named('ap.sale.takeBack')) throw Error('nothing to press before the approval'); return 'return-waiting'; },
    // The page was closed: the question comes back from the server. An approval by somebody who had a part in the sale does not count, and another person's question waits for that person.
    async()=>{ await go(b+'/sales/B31'); world.approved=world.involved=true; await go(b+'/money/B40'); root.querySelector('a[href*="/f/sale/"]').click(); await sees('ap.sale.approverInvolved'); await says('Synthetic wrong cake'); if (named('ap.sale.takeBack')) throw Error('it would be refused');
      await tap('ap.desk.askNew'); await sees('ap.sale.takeBackWhy'); same(document.getElementById('reason').value,'Synthetic wrong cake'); await tap('ap.back'); await sees('ap.sale.approverInvolved');
      Object.assign(world,{involved:false,approved:false,mineAsked:false}); await tap('ap.desk.checkApproval'); await sees('ap.desk.asked.SUBMITTED'); await sees('ap.desk.askerFinishes'); world.mineAsked=true; return 'return-kept'; },
    async()=>{ world.approved=true; await tap('ap.desk.checkApproval'); await sees('ap.desk.asked.APPROVED'); await tap('ap.sale.takeBack'); await sees('ap.sale.did.BACK'); await sees('ap.sale.giveBack');
      same([last('cancel_order').input,last('cancel_order').scope_id],[{order_id:SALE(1),reason:'Synthetic wrong cake'},SS]); return 'taken-back'; },
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.owedBack',{n:'১'}); return 'counter-owes'; },
    async()=>{ [...root.querySelectorAll('.ap-desk a[href*="/f/sale/"]')][0].click(); await tap2('ap.sale.giveNow',{n:'৳২৪'}); await sees('ap.sale.did.GIVEN'); hides('ap.sale.giveBack');
      same([last('b04_record_verified_refund').input,last('b04_record_verified_refund').scope_id],[{refund_id:BACK,original_tender_id:RECEIPT,cash_shift_id:TILL,amount:'24',currency:'BDT'},SS]); if (named('ap.sale.takeBack')) throw Error('it is taken back once');
      await go(b+'/sales/B31'); await tap('ap.sale.byBill'); await sees('ap.sale.takenBack'); hides('ap.design.CancelOrder'); return 'sales-back'; },
    // Some goods of a paid sale come back: how much of each, good or spoiled, the approval of another person, and then the money in the steps the server names.
    async()=>{ world.sales.push({id:SALE(3),order_code:'BK-3',customer_id:WALK,on_credit:false,gross:'37.5',net:'37.5',paid:'37.5',owed:'0',lines:[{item_id:CAKE,qty:'3'},{item_id:BUN,qty:'2'}]}); await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(3)); await tap('ap.sale.partBack'); await sees('ap.sale.partWhy');
      if (named('ap.sale.takeBack')) throw Error('one thing at a time'); await tap('ap.desk.ask'); await sees('ap.sale.partNone'); await fill('back-1','৪'); await tap('ap.desk.ask'); await sees('ap.sale.partRule',{name:'Synthetic cake',n:'৩ '+unit()}); await fill('back-1','1.5'); await tap('ap.desk.ask'); await sees('ap.sale.partRule',{name:'Synthetic cake',n:'৩ '+unit()});
      await fill('back-1','২'); await fill('back-2','1'); await fill('back-2-goes','DISCARD'); await tap('ap.desk.ask'); await sees('ap.sale.reasonRule'); same(count('request_part_return_approval'),0); await fill('reason',' Synthetic too many '); return 'part-form'; },
    async()=>{ await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED'); const {input,scope_id}=last('request_part_return_approval'), {valid_until,...rest}=input; same(scope_id,T); if (named('ap.sale.partNow')) throw Error('nothing to press before the approval');
      same(rest,{order_id:SALE(3),reason:'Synthetic too many',return_lines:[{original_line_id:LINE(1),qty:'2',uom_id:PCS,condition:'GOOD',disposition:'RESTOCK'},{original_line_id:LINE(2),qty:'1',uom_id:PCS,condition:'DAMAGED',disposition:'DISCARD'}]});
      await sees('ap.sale.goes.DISCARD'); return 'part-waiting'; },
    // Another part came back in between: what was approved is no longer this return.
    async()=>{ world.partOld=true; await tap('ap.desk.checkApproval'); await sees('ap.sale.partOutdated'); if (named('ap.sale.partNow')) throw Error('it would be refused'); await tap('ap.desk.askNew'); same(document.getElementById('reason').value,'Synthetic too many'); await tap('ap.back'); Object.assign(world,{partOld:false,partState:'APPROVED'});
      await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(3)); await sees('ap.desk.asked.APPROVED'); await tap('ap.sale.partNow'); await sees('ap.sale.did.PART'); await sees('ap.sale.partTaken'); await sees('ap.sale.giveSteps'); same([last('accept_return').input.return_lines.length,last('accept_return').scope_id],[2,SS]);
      if (named('ap.sale.takeBack')) throw Error('the whole cannot come back any more'); await until(()=>named('ap.sale.partBack'),'the rest may come back'); return 'part-back'; },
    async()=>{ await tap2('ap.sale.giveNow',{n:'৳২০'}); await tap2('ap.sale.giveNow',{n:'৳৪'}); await until(()=>!text().includes(w('ap.sale.giveBack')),'all is given back'); same(last('b04_record_verified_refund').input,{refund_id:SHELF,original_tender_id:RECEIPT,cash_shift_id:TILL,amount:'4',currency:'BDT'});
      await go(b+'/sales/B31'); await tap('ap.sale.byBill'); await says(w('ap.sale.takenBack')+' ৳২৪'); return 'sales-part'; },
    // The business asks for the customer's slip and sets a last day. The slip is written first, in the words of the request, at the shop; a lost answer sends the same step again.
    async()=>{ world.returnAsked=null; world.approved=false; world.rules={paper_required:true,days_limit:7,last_day:'2099-01-05',too_late:false}; world.sales.push({id:SALE(4),order_code:'BK-4',customer_id:RAHIM,on_credit:true,gross:'31.5',net:'31.5',paid:'0',owed:'31.5',lines:[{item_id:CAKE,qty:'3'}]});
      await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(4)); await sees('ap.sale.returnUntil',{date:'৫ জানুয়ারি, ২০৯৯'}); await tap('ap.sale.takeBack'); await fill('reason','Synthetic slip'); await tap('ap.desk.ask'); await sees('ap.sale.paperRule');
      same([count('open_return_slip'),count('request_sale_return_approval')],[0,1]); await fill('paper',' R-17 '); return 'slip-form'; },
    async()=>{ world.drop='register_return_slip'; await tap('ap.desk.ask'); await sees('ap.desk.unknown'); same(count('request_sale_return_approval'),1); await tap('ap.sale.sendAgain'); await sees('ap.desk.asked.SUBMITTED');
      const [x,y]=sent.filter(z=>z.op==='register_return_slip'),{expires_at,...open}=last('open_return_slip').input,{captured_at,...filed}=y.input,{valid_until,...asks}=last('request_sale_return_approval').input; same([y.key,y.input],[x.key,x.input],'the same step again'); same(count('open_return_slip'),1);
      same([open,filed,asks],[{order_id:SALE(4),reason:'Synthetic slip',paper_no:'R-17'},{order_id:SALE(4),reason:'Synthetic slip',paper_no:'R-17',intent_id:RECEIPT},{order_id:SALE(4),reason:'Synthetic slip',evidence_id:PROOF}]);
      same([last('open_return_slip').scope_id,y.scope_id,last('request_sale_return_approval').scope_id],[SS,SS,T]); return 'slip-asked'; },
    async()=>{ await tap('ap.sale.partBack'); await fill('back-1','1'); await fill('reason','Synthetic one'); await tap('ap.desk.ask'); await sees('ap.sale.paperRule'); await fill('paper','R-18'); await tap('ap.desk.ask'); await sees('ap.sale.goes.RESTOCK');
      const {valid_until,...asks}=last('request_part_return_approval').input,return_lines=[{original_line_id:LINE(1),qty:'1',uom_id:PCS,condition:'GOOD',disposition:'RESTOCK'}]; same(asks,{order_id:SALE(4),reason:'Synthetic one',return_lines,evidence_ids:[PROOF]}); same(last('open_return_slip').input.return_lines,return_lines); },
    // After the last day nobody can ask, but what was asked in time is still finished.
    async()=>{ world.rules.too_late=true; world.partState='APPROVED'; world.returnAsked=null; await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(4)); await sees('ap.sale.returnOver',{date:'৫ জানুয়ারি, ২০৯৯'}); if (named('ap.sale.takeBack') || named('ap.desk.askNew')) throw Error('it would be refused');
      world.refuse.accept_return=[422,'invalid_request','return_paper_required']; await tap('ap.sale.partNow'); await sees('ap.sale.no.paper'); world.refuse.accept_return=[409,'conflict','return_slip_no_used']; await tap('ap.sale.partNow'); await sees('ap.sale.no.paperTwice'); if (named('ap.sale.slipNo')) throw Error('nothing came back yet');
      await tap('ap.sale.partNow'); await sees('ap.sale.did.PART'); await sees('ap.sale.slipNo'); await until(()=>/R-(18|১৮)/.test(text()),'the number'); if (named('ap.sale.partBack')) throw Error('it would be refused'); world.rules=null; return 'slip-late'; },
    // More money than the bill: the person says it stays in the customer's name, and only then it is sent. Nobody without a name can leave money.
    async()=>{ for (const x of world.sales) x.owed='0'; const owe=(n,customer_id,net)=>world.sales.push({id:SALE(n),order_code:'BK-'+n,customer_id,on_credit:customer_id!==WALK,gross:net,net,paid:'0',owed:net,lines:[{item_id:CAKE,qty:'1'}]});
      owe(5,RAHIM,'10'); owe(6,WALK,'4'); owe(7,RAHIM,'3'); const n=count('b04_record_cash_tender'), at6=s+'/sales/S12/f/b04_record_cash_tender/'+SALE(6), at5=s+'/sales/S12/f/b04_record_cash_tender/'+SALE(5);
      await go(at6); await fill('amount','৬'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); await tap('ap.back'); await sees('ap.sale.advances',{n:'০'}); await sees('ap.sale.leave');
      world.settings.customer_advance_allowed=false; await go(b+'/sales/B31'); await go(at5); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); await tap('ap.back'); hides('ap.sale.leave');
      world.settings.customer_advance_allowed=true; world.noAdvanceRole=true; await go(b+'/sales/B31'); await go(at5); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); await tap('ap.back'); await sees('ap.sale.lack.role',{name:w('ap.role.CUSTOMER_ADVANCE')}); if (named('ap.sale.leave')) throw Error('it would be refused');
      world.noAdvanceRole=false; await go(b+'/sales/B31'); await go(at5); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.keepAsk',{n:'৳৫'}); await tap('ap.back'); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.keepAsk',{n:'৳৫'}); same(count('b04_record_cash_tender'),n); return 'keep-ask'; },
    async()=>{ world.refuse.b04_record_cash_tender=[422,'invalid_request','cash_tender_bills_owed']; await tap('ap.sale.keepYes'); await sees('ap.sale.no.owes'); await tap('ap.sale.take'); await tap('ap.sale.keepYes'); await sees('ap.sale.paid',{code:'BK-৫'}); await sees('ap.sale.kind.ADVANCE'); await sees('ap.sale.advances',{n:'১'});
      same([last('b04_record_cash_tender').input,last('b04_record_cash_tender').scope_id],[{cash_shift_id:TILL,order_id:SALE(5),amount:'15',currency:'BDT',advance_amount:'5'},SS]); return 'keep-done'; },
    // The next bill of the same customer takes it, also while no drawer is open: no cash moves. Another customer's bill is not offered it.
    async()=>{ const d=world.drawers; await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender/'+SALE(6)); await sees('ap.sale.take'); hides('ap.sale.advance'); world.drawers=[]; await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender/'+SALE(7)); await sees('ap.sale.noDrawer'); await until(()=>text().includes(w('ap.sale.useAdvance',{n:'৳৩'})),'use'); world.drawers=d; return 'use-ask'; },
    async()=>{ world.refuse.use_customer_advance=[409,'conflict','customer_advance_used_up']; await tap2('ap.sale.useAdvance',{n:'৳৩'}); await sees('ap.sale.no.advance'); await tap2('ap.sale.useAdvance',{n:'৳৩'}); await sees('ap.sale.paid',{code:'BK-৭'}); await sees('ap.sale.kind.FROM_ADVANCE');
      same([last('use_customer_advance').input,last('use_customer_advance').scope_id],[{open_item_id:OWES(7),tender_id:CASH(1),amount:'3',currency:'BDT'},SS]); return 'use-done'; },
    // Money before any sale needs a name and an amount.
    async()=>{ await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender'); await tap('ap.sale.leave'); await tap('ap.sale.take'); await sees('ap.sale.whoRule'); await fill('customer',RAHIM); await fill('amount','০'); await tap('ap.sale.take'); await sees('ap.sale.amountRule'); await fill('amount','২০'); return 'leave-form'; },
    async()=>{ await tap('ap.sale.take'); await sees('ap.sale.kept',{name:'Rahim_২'}); same(last('b04_record_cash_tender').input,{cash_shift_id:TILL,party_id:RAHIM,amount:'20',currency:'BDT',advance_amount:'20'}); await sees('ap.sale.advances',{n:'২'}); return 'leave-done'; },
    // What is left goes back whole, after another person has allowed exactly that.
    async()=>{ await until(()=>[...root.querySelectorAll('.ap-order')].some(x=>x.innerText.includes('৳২০')),'the advance'); [...root.querySelectorAll('.ap-order')].find(x=>x.innerText.includes('৳২০')).click(); await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED');
      const {input,scope_id}=last('request_advance_refund_approval'),{valid_until,...asks}=input; same([asks,scope_id],[{refund_id:ADVANCE(2),original_tender_id:CASH(2),amount:'20',currency:'BDT'},T]); if (text().includes(w('ap.sale.giveNow',{n:'৳২০'}))) throw Error('nobody has approved'); return 'advance-waiting'; },
    async()=>{ const q=world.advances[1].requests[0]; Object.assign(q,{state:'APPROVED',approver_involved:true}); await tap('ap.desk.checkApproval'); await sees('ap.sale.advanceInvolved'); Object.assign(q,{approver_involved:false,outdated:true}); await tap('ap.desk.checkApproval'); await sees('ap.sale.advanceOutdated'); if (text().includes(w('ap.sale.giveNow',{n:'৳২০'}))) throw Error('it would be refused');
      await tap('ap.desk.askNew'); await sees('ap.sale.advanceBackWhy'); await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED'); same(count('request_advance_refund_approval'),2); Object.assign(world.advances[1].requests[0],{state:'APPROVED',can_finish:true}); await tap('ap.desk.checkApproval'); await sees('ap.sale.giveNow',{n:'৳২০'}); return 'advance-approved'; },
    async()=>{ await tap2('ap.sale.giveNow',{n:'৳২০'}); await sees('ap.sale.did.GIVEN'); await sees('ap.sale.advances',{n:'১'}); same([last('b04_record_verified_refund').input,last('b04_record_verified_refund').scope_id],[{refund_id:ADVANCE(2),original_tender_id:CASH(2),amount:'20',currency:'BDT',cash_shift_id:TILL},SS]); return 'advance-given'; },
    async()=>{ await go(b+'/money/B40'); await sees('ap.sale.kind.ADVANCE'); await go(b+'/sales/B31/f/sale/'+SALE(7)); await sees('ap.sale.kind.FROM_ADVANCE'); for (const x of world.sales) x.owed='0'; return 'voucher-advance'; },
    // The drawer is counted before anything about it is told; a difference holds it until another person has looked.
    async()=>{ await go(s+'/money/S13/f/b04_manage_cash_shift'); await sees('ap.sale.countHint.CLOSE'); if (/গোনার আগে দেখে নিন/.test(text())) throw Error('nothing is unpaid'); hides('ap.sale.difference'); await fill('count','১২০'); await tap('ap.sale.do.CLOSE'); await sees('ap.sale.sure.CLOSE'); await tap('ap.sale.do.CLOSE');
      await sees('ap.sale.held.CLOSE_COUNT'); await says('−৳৪'); await sees('ap.sale.otherReleases'); if (named('ap.sale.do.RELEASE')) throw Error('its own keeper releases it'); return 'drawer-held'; },
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.drawerHeld'); world.me=OTHER; world.releasable=true; await go(s+'/money/S13/f/b04_manage_cash_shift'); await tap('ap.sale.do.RELEASE'); await sees('ap.sale.did.RELEASE');
      const {input}=last('b04_manage_cash_shift'); same([input.action,input.cash_shift_id,input.custodian_id,'counted_amount' in input],['RELEASE',TILL,ME,false]); return 'drawer-released'; },
    // A small difference closes the drawer, and the person sees it at once, not only in the list of earlier drawers.
    async()=>{ world.me=ME; world.withinLimit=true; await go(s+'/money/S13/f/b04_manage_cash_shift'); await fill('count','100'); await tap('ap.sale.do.OPEN'); await tap('ap.sale.do.OPEN'); await sees('ap.sale.did.OPEN');
      await fill('count','99'); await tap('ap.sale.do.CLOSE'); await tap('ap.sale.do.CLOSE'); await sees('ap.sale.did.CLOSE'); const told=root.querySelector('.ap-desk-done').innerText;
      for (const x of [w('ap.sale.difference'),'−৳১','৳৯৯']) if (!told.includes(x)) throw Error('the note does not say '+x+': '+told); return 'drawer-closed'; },
    // Another place than the person's own, and a read the server refuses.
    async()=>{ answers.grant_places=()=>({rows:[]}); await go(b+'/sales/S12/f/commit_order'); await sees('ap.desk.noPlace'); answers.sales_setup=()=>no(403,'not_authorized'); await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.denied'); }
  ];
  return window.steps.length;
}
