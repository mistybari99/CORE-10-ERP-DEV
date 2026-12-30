// L2 sale (Center H-21.4 R4, K-149, K-152, K-155, K-163): the roles, the options, the price list, a counter sale and its cash, and the four sales
// reports, for the screens B32, S12, B40, B31, B37 and B46. Throwaway synthetic database only; the restricted application login. Everything a person
// does goes through the production route.
//   * each command is listed only when the read that feeds it is deployed too;
//   * lines are whole and exact, and nothing the writers hold can be named;
//   * roles of the sale, options with their defaults, a list prepared and published; each step sent again replays;
//   * the sale is made of what the counter read gave; the price comes from the list, a lower one is refused above the ceiling;
//   * an unpaid walk-in sale stops the next one; cash pays it, never more than is owed; a regular customer buys on credit where allowed;
//   * a whole sale is taken back after two reviewers approved it, its money goes back out of the drawer, and the reports say so;
//   * sales, dues, payments and the day agree with each other and with the ledger;
//   * every read and command: the exact grant and the Owner, nobody else; another tenant; HELD without the live synthetic marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validPriceLines,validReturnLines,validSaleLines,validSellFrom} from '../src/ops-sales.ts';
import {isUuid} from '../src/contract.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {salesFixtures,sleep} from './b05-sales-fixtures.mjs';

const GROUPS=[['sales_setup','sales_setup',['set_sales_settings','prepare_price_list','approve_price']],['sales_counter','sales_counter',['commit_order']],['sales_counter','b04_tenders',['b04_record_cash_tender']],['cash_drawers','cash_drawers',['open_cash_sheet','register_cash_sheet','b04_manage_cash_shift']],
  ['sale','sale_return',['open_return_slip','register_return_slip','request_sale_return_approval','cancel_order','request_part_return_approval','accept_return']],['sale','b04_bank',['b04_record_verified_refund']],['sales_counter','customer_advance',['use_customer_advance','request_advance_refund_approval']]];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const [read,screen,ops] of GROUPS)for(const live of [false,true]){
      const probe=async()=>new Set(['status',...ops,...(live?[read]:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of ops)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens[screen]?.ops??[],live?ops:[]);
    }
  });
  test('The lines of a price list and of a sale are whole, exact and nothing else',()=>{
    const id=randomUUID(),price={item_id:id,uom_id:id,unit_price:'10.50'},line={line_key:'1',item_id:id,uom_id:id,qty:'1.5'},from={site_id:id,location_id:id};
    assert.ok(validPriceLines([price,{...price,uom_id:randomUUID(),unit_price:'0.00000001'}],isUuid));
    assert.ok(validSaleLines([line,{...line,line_key:'2',requested_price:'9.99'},{...line,line_key:'3',requested_price:'0'}],isUuid));
    const comes={original_line_id:id,uom_id:id,qty:'1.5',condition:'GOOD',disposition:'RESTOCK'};assert.ok(validReturnLines([comes,{...comes,disposition:'DISCARD'},{...comes,condition:'DAMAGED',disposition:'DISCARD'}],isUuid));
    for(const bad of [[],null,[{...comes,condition:'DAMAGED'}],[{...comes,qty:'0'}],[{...comes,qty:1}],[{...comes,disposition:'QUARANTINE'}],[{...comes,condition:'OLD'}],[{...comes,original_line_id:'x'}],[{...comes,serial_ids:[]}],[{original_line_id:id,uom_id:id,qty:'1'}]])assert.equal(validReturnLines(bad,isUuid),false,JSON.stringify(bad));
    assert.ok(validSellFrom([],isUuid)&&validSellFrom([from,{...from,site_id:randomUUID()}],isUuid));
    for(const bad of [[],null,{},[null],Array(1001).fill(price),[price,price],[price,{...price,item_id:id.toUpperCase()}],[{...price,unit_price:'0'}],[{...price,unit_price:10}],[{...price,unit_price:'1.123456789'}],[{...price,unit_price:'01'}],
      [{...price,unit_price:'-1'}],[{...price,item_id:'x'}],[{...price,requested_price:'1'}],[{item_id:id,uom_id:id}]])assert.equal(validPriceLines(bad,isUuid),false,JSON.stringify(bad)?.slice(0,90));
    for(const bad of [[],'x',[line,line],[{...line,qty:'0'}],[{...line,qty:2}],[{...line,line_key:''}],[{...line,line_key:'a b'}],[{...line,lot_id:id}],[{...line,serial_ids:[]}],[{...line,requested_price:null}],[{...line,requested_price:'-1'}],[{...line,uom_id:'x'}]])
      assert.equal(validSaleLines(bad,isUuid),false,JSON.stringify(bad));
    for(const bad of [null,[from,from],[{site_id:id}],[{...from,location_id:'x'}],[{...from,more:1}],Array(501).fill(from)])assert.equal(validSellFrom(bad,isUuid),false,JSON.stringify(bad)?.slice(0,90));
  });
  test('Prices are published, goods are sold for cash and on credit, and the day adds up, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-sales-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_sales')
        psql(run_pg.migration_sql(Path('migrations')),db='app_sales')
        subprocess.run(['node','tests/app-sales.test.mjs',str(sock),'app_sales'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.sales,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','boss','second','kash','kash2','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('sl',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const {policy,cash}=await moneyFixtures(H,A).routeMoney(['CommitOrder','RecordCashTender','CancelOrder','AcceptReturn','RecordVerifiedRefund']).then(r=>({policy:r.CommitOrder,cash:r.RecordCashTender}));assert.ok(policy&&cash);
    const F=salesFixtures({...H,seedEvidence:makeFixtures(admin,P.maker).seedEvidence},'app-sales');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;for(const X of [A,B])await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${X.T}`;});
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={},X=A)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:X.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k=key(op))=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));
      const again=await send(who,op,input,scope,k);assert.equal(again.body.status,'REPLAYED',op+' again '+JSON.stringify(again.body));return r.body.receipt;};
    const refused=async(r,status,reason,say="")=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],say+" "+JSON.stringify(x.body));};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['com.customer_order','com.price_rule','com.sales_setting','inv.movement','fin.journal','fin.open_item','pay.tender','ops.command_receipt'])assert.equal(d[t],undefined,t);};

    // ---- fixtures: one business of one shop, goods on its shelf, accounts; nothing of the sale itself yet
    await F.profileVersion();await F.profilesOn();for(const a of ['CreateSite','CreateLocation'])await A.grant('owner',a);for(const a of ['RegisterItem','RegisterParty'])await A.grant('boss',a);
    const E=await F.entity(A);await F.period(A,E,[-1,0,1]);const shop=await F.business(A,E.E,'Synthetic sweets'),S1=await F.site(A,'owner',shop),L1=await F.location(A,'owner',S1);
    for(const a of ['SetAccountRole'])await F.grantAt(A,'boss',a,E.L);for(const a of ['SetSalesSettings','PreparePriceList','ApprovePrice','SetBusinessItemProfile'])await F.grantAt(A,'boss',a,shop.scope);
    await F.grantAt(A,'second','ApprovePrice',shop.scope);for(const k of ['kash','kash2'])for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,k,a,S1.scope);
    for(const k of ['kash','kash2','second'])for(const a of ['OpenEvidenceIntent','RegisterCashCountEvidence','ManageCashShift'])await F.grantAt(A,k,a,S1.scope);
    const acc={};for(const [k,kind] of [['CASH','ASSET'],['INVENTORY','ASSET'],['CUSTOMER_RECEIVABLE','ASSET'],['EQUITY','EQUITY'],['SALES_REVENUE','INCOME'],['SALES_DISCOUNT','EXPENSE'],['COST_OF_GOODS','EXPENSE']])acc[k]=await F.account(A,E,'10'+Object.keys(acc).length,kind);
    const pcs=await F.unit(A,'PCS','COUNT',0),cake=await F.item('boss',A,'Synthetic cake',pcs),bun=await F.item('boss',A,'Synthetic bun',pcs);for(const i of [cake,bun])await F.profile('boss',A,shop,i,pcs);await sleep(400);
    const method=await F.method(A);for(const [i,q,v] of [[cake,100,400],[bun,100,100]])await F.stockIn(A,{E,B:shop,loc:L1,inv:acc.INVENTORY,eq:acc.EQUITY,uom:pcs,policy,method,item:i,qty:q,value:v});
    // a safe stands beside the one store: no goods get into it, and nobody has to say where the shop sells from (K-155, H-21.39 (2))
    const safe=await F.location(A,'owner',S1);await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE org.location SET kind='SAFE' WHERE id=${safe}`;});
    await assert.rejects(F.stockIn(A,{E,B:shop,loc:safe,inv:acc.INVENTORY,eq:acc.EQUITY,uom:pcs,policy,method,item:cake,qty:1,value:4}),{message:'stock_location_is_a_safe'});
    const walkIn=await F.party('boss',A),rahim=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');

    // ---- the accounts of the sale, then the options
    for(const role_key of ['COST_OF_GOODS','SALES_REVENUE','SALES_DISCOUNT','CUSTOMER_RECEIVABLE'])
      await done('boss','set_account_role',{entity_id:E.E,role_key,account_id:acc[role_key],expected_revision:0,effective_from:now(-2000)},E.L);
    const setup=(who='boss',scope=shop.scope,more={})=>read(who,'sales_setup',{business_id:shop.id,...more},scope);
    let s=await setup();assert.deepEqual([s.settings.revision,s.settings.walk_in_customer_id,s.lists.length,s.shown,s.items.length],[0,null,0,null,2]);
    await done('boss','set_sales_settings',{business_id:shop.id,expected_revision:0,walk_in_customer_id:walkIn},shop.scope);
    {const [x]=(await setup()).settings.sites;assert.deepEqual([x.location_id,x.chosen,x.locations.map(l=>l.location_id)],[L1,false,[L1]]);
      assert.equal((await read('kash','sales_counter',{business_id:shop.id,site_id:S1.id},S1.scope)).sells_from.id,L1);}
    await refused(send('boss','set_sales_settings',{business_id:shop.id,expected_revision:0,max_discount_percent:'5'},shop.scope),422,'sales_settings_revision_conflict');
    await done('boss','set_sales_settings',{business_id:shop.id,expected_revision:1,price_needs_second_person:true,max_discount_percent:'10',customer_credit_allowed:true,sell_from:[{site_id:S1.id,location_id:L1}]},shop.scope);
    s=await setup();assert.deepEqual([s.settings.revision,s.settings.walk_in_customer_id,s.settings.price_needs_second_person,s.settings.max_discount_percent,s.settings.sites[0].chosen],[2,walkIn,true,'10',true]);

    // ---- the price list: prepared by one person, published by another, as the business has just chosen
    const lines=s.items.map(i=>({item_id:i.item_id,uom_id:i.units[0].uom_id,unit_price:i.item_id===cake?'10.50':'3'}));
    const draft=await done('boss','prepare_price_list',{scope_id:s.price_scope_id,expected_revision:0,lines,note:'Synthetic list'},shop.scope);
    const publish={scope_id:s.price_scope_id,price_rule_id:draft.price_rule_id,proof_id:draft.proof_id,effective_from:now(-1000)};
    await refused(send('boss','approve_price',publish,shop.scope),422,'price_same_person','not by the person who prepared it');
    await done('second','approve_price',publish,shop.scope);
    s=await setup();assert.deepEqual([s.shown,s.lists[0].state,s.lines.map(l=>l.unit_price).sort()],[draft.price_rule_id,'IN_FORCE',['10.5','3']]);

    // ---- the counter: made of what the read gives
    const counter=()=>read('kash','sales_counter',{business_id:shop.id,site_id:S1.id},S1.scope);
    let c=await counter();assert.deepEqual(c.drawers,[]);assert.ok(c.missing.length>0);
    await F.timezone(A,'owner',shop);
    // the drawer: its sheet is opened and registered with the facts of the step, then the step itself
    const drawers=(who='kash')=>read(who,'cash_drawers',{business_id:shop.id,site_id:S1.id},S1.scope);
    let d=await drawers();assert.deepEqual([d.drawers.length,d.currency,d.my_id===P.kash,d.missing],[0,'XTS',true,['ACCOUNT_ROLE_UNASSIGNED:CASH_ON_HAND']]);
    await done('boss','set_account_role',{entity_id:E.E,role_key:'CASH_ON_HAND',account_id:acc.CASH,expected_revision:0,effective_from:now(-4000)},E.L);assert.deepEqual((await drawers()).missing,[]);
    const step=(custodian_id,action,counted_amount,more={})=>({site_id:S1.id,custodian_id,action,actual_at:now(-5),currency:'XTS',...(counted_amount===undefined?{}:{counted_amount}),...more});
    const sheet=async(who,facts)=>{const {intent_id}=await done(who,'open_cash_sheet',{...facts,expires_at:now(3600000)},S1.scope);return (await done(who,'register_cash_sheet',{...facts,intent_id,captured_at:now(-1)},S1.scope)).artifact_id;};
    const act=async(who,facts)=>done(who,'b04_manage_cash_shift',{...facts,sheet_id:await sheet(who,facts)},S1.scope);
    const opening=step(P.kash,'OPEN','100.00'),paper=await sheet('kash',opening);
    await refused(send('kash','b04_manage_cash_shift',{...opening,counted_amount:'90',sheet_id:paper},S1.scope),422,'cash_sheet_mismatch','another count than the sheet');
    await refused(send('kash2','b04_manage_cash_shift',{...opening,sheet_id:paper},S1.scope),422,'cash_shift_not_your_drawer','nobody opens the drawer of another person');
    const drawer=(await done('kash','b04_manage_cash_shift',{...opening,sheet_id:paper},S1.scope)).result_id;
    d=await drawers();assert.deepEqual([d.drawers[0].cash_shift_id,d.drawers[0].mine,d.drawers[0].state,d.drawers[0].expected],[drawer,true,'OPEN',undefined],'a running drawer does not tell its cash');
    c=await counter();assert.deepEqual([c.missing,c.drawers.length,c.drawers[0].mine,c.unpaid_count],[[],1,true,0]);
    const order=(ls,over={})=>({customer_id:c.walk_in.id,price_version_id:c.price_list.id,cash_shift_id:drawer,currency:c.price_list.currency,channel:'COUNTER',delivery_method:'HAND_OVER',
      order_lines:ls.map(([item_id,qty,requested_price],i)=>({line_key:String(i+1),item_id,uom_id:pcs,qty,...(requested_price?{requested_price}:{})})),...over});
    const pay=(order_id,amount)=>({cash_shift_id:drawer,order_id,amount,currency:'XTS'});   // the server dates it
    await quiet(async()=>refused(send('kash','commit_order',order([[cake,'1','5']]),S1.scope),422,'sale_discount_above_limit','above the ceiling of discount'));
    const one=await done('kash','commit_order',order([[cake,'2'],[bun,'3','2.90']]),S1.scope);assert.deepEqual([one.gross_amount,one.discount_amount,one.net_amount],['30','0.3','29.7']);
    c=await counter();assert.deepEqual([c.unpaid_count,c.unpaid[0].order_id,c.unpaid[0].owed],[1,one.order_id,'29.7']);
    await quiet(async()=>{await refused(send('kash','commit_order',order([[bun,'1']]),S1.scope),422,'sale_unpaid_before_next','the walk-in customer pays first');
      await refused(send('kash','b04_record_cash_tender',pay(one.order_id,'30'),S1.scope),409,'CUSTOMER_ADVANCE_HELD','never more than is owed');
      await refused(send('kash2','b04_record_cash_tender',pay(one.order_id,'29.7'),S1.scope),422,'cash_tender_not_your_drawer','not into the drawer of another person');});
    await done('kash','b04_record_cash_tender',pay(one.order_id,'29.7'),S1.scope);
    const two=await done('kash','commit_order',order([[cake,'4']],{customer_id:rahim}),S1.scope);await done('kash','b04_record_cash_tender',pay(two.order_id,'12'),S1.scope);
    c=await counter();assert.deepEqual([c.unpaid_count,c.unpaid[0].owed,c.unpaid[0].on_credit],[1,'30',true]);

    // ---- the end of the day: counted without being told, 0.7 short; opened tomorrow with another amount, and let go by another person
    await act('kash',step(P.kash,'CLOSE','141'));d=await drawers();assert.deepEqual([d.drawers[0].state,d.drawers[0].counted,d.drawers[0].expected,d.drawers[0].difference],['CLOSED','141','141.7','-0.7']);
    await refused(send('kash','commit_order',order([[bun,'1']],{customer_id:rahim}),S1.scope),422,'sale_shift_not_open','a closed drawer sells nothing');
    const next=(await act('kash',step(P.kash,'OPEN','140'))).result_id;d=await drawers();assert.deepEqual([d.drawers[0].cash_shift_id,d.drawers[0].state,d.drawers[0].held_for,d.drawers[0].difference,d.drawers[0].can_release],[next,'HELD','OPEN_COUNT','-1',false]);
    assert.equal((await drawers('second')).drawers[0].can_release,true);await act('second',step(P.kash,'RELEASE',undefined,{cash_shift_id:next}));assert.equal((await drawers()).drawers[0].state,'OPEN');

    // ---- the reports: each other, the voucher, the ledger
    const place={business_id:shop.id},rep=(op,who='owner',scope=A.R,input=place)=>read(who,op,input,scope);
    const sales=await rep('sales'),dues=await rep('customer_dues'),paid=await rep('customer_payments'),day=await rep('daily_sales');
    const sum=(rows,k)=>rows.reduce((n,r)=>n+Math.round(Number(r[k])*100),0)/100;
    assert.deepEqual([sales.rows.length,paid.rows.length,sum(dues.rows,'owed')],[2,2,30]);assert.equal(sum(paid.rows,'amount'),41.7);assert.equal(day.rows.length,1);assert.equal(day.rows[0].orders,2);
    assert.equal((await F.balance(acc.CUSTOMER_RECEIVABLE)),'30');assert.equal(await F.balance(acc.CASH),'41.7');assert.equal(await F.balance(acc.SALES_REVENUE),'-72');assert.equal(await F.balance(acc.COST_OF_GOODS),'27');
    const v=await read('kash','sale',{order_id:one.order_id},S1.scope);assert.equal(v.lines.length,2);assert.equal(v.payments.length,1);
    const tb=await rep('trial_balance','owner',A.R,place);assert.ok(tb.rows.length>=5);
    assert.equal((await call('owner','sales',{...place,page:1})).status,400,'a later page names its snapshot');

    // ---- the credit sale comes back: asked with a reason, approved, the goods and the bill first, then what was paid out of the drawer
    const back={order_id:two.order_id,reason:'Synthetic: the wrong cake'},owed2=v2=>v2.cancellation.give_back,voucher=()=>read('kash','sale',{order_id:two.order_id},S1.scope);
    assert.equal((await send('kash','cancel_order',back,S1.scope)).status,403);for(const scope of [S1.scope,A.R])await F.grantAt(A,'kash','CancelOrder',scope);await F.grantAt(A,'kash','RecordVerifiedRefund',S1.scope);await sleep(300);
    await quiet(async()=>refused(send('kash','cancel_order',back,S1.scope),409,'APPROVAL_INVALID','nobody has approved it [cancel_order]'));
    const asked=await send('kash','request_sale_return_approval',{...back,valid_until:now(86400000)},A.R);assert.equal(asked.status,200,JSON.stringify(asked.body));const {amount,currency,approval_request_id}=asked.body.receipt;assert.deepEqual([amount,currency],['42','XTS']);
    for(const r of ['rev1','rev2'])await F.vote(r,A,approval_request_id);
    await quiet(async()=>refused(send('kash','cancel_order',{...back,reason:'Another reason'},S1.scope),409,'APPROVAL_INVALID','another reason than the approved one'));
    assert.equal((await done('kash','cancel_order',back,S1.scope)).paid_amount,'12');await quiet(async()=>refused(send('kash','cancel_order',{...back},S1.scope),409,'order_already_cancelled','once'));
    const gone=await voucher();assert.deepEqual([gone.owed,owed2(gone).length,owed2(gone)[0].amount,gone.cancellation.drawers.map(x=>x.cash_shift_id)],['0',1,'12',[next]]);c=await counter();assert.deepEqual([c.unpaid_count,c.give_back_count,c.give_back[0].order_id,c.give_back[0].amount],[0,1,two.order_id,'12']);
    const refund={refund_id:gone.cancellation.id,original_tender_id:owed2(gone)[0].tender_id,cash_shift_id:next,amount:'12',currency:'XTS'};
    await quiet(async()=>refused(send('kash','b04_record_verified_refund',{...refund,amount:'11'},S1.scope),422,'cash_refund_amount_mismatch','each payment whole'));
    await done('kash','b04_record_verified_refund',refund,S1.scope);assert.deepEqual([owed2(await voucher()),(await counter()).give_back_count],[[],0]);
    const after=(await rep('daily_sales')).rows[0];assert.deepEqual([after.back_orders,after.back_net,after.given_back,after.to_give_back,after.owed],[1,'42','12','0','0']);
    assert.deepEqual((await rep('sales')).rows.map(x=>x.state).sort(),['CANCELLED','PAID']);assert.equal(sum((await rep('customer_payments')).rows,'amount'),29.7);assert.equal((await rep('customer_dues')).rows.length,0);
    assert.deepEqual([await F.balance(acc.CUSTOMER_RECEIVABLE),await F.balance(acc.CASH),await F.balance(acc.SALES_REVENUE)],['0','29.7','-30']);

    // ---- below cost: the business chooses whether it is stopped; what was sold so stands in a list for the Owner and the bookkeeper
    const choose=async more=>{const {revision}=(await setup()).settings;await done('boss','set_sales_settings',{business_id:shop.id,expected_revision:revision,...more},shop.scope);},cheap=order([[bun,'1'],[cake,'1','1.50']],{customer_id:rahim,cash_shift_id:next});
    assert.equal(s.settings.sale_below_cost_stops,false);assert.ok((await setup()).lines.every(l=>!('cost' in l)),'who sets the prices without the right to see costs reads none');
    assert.deepEqual((await setup('owner',A.R)).lines.map(l=>[l.unit_price,l.cost,l.below_cost]).sort(),[['10.5','4',false],['3','1',false]]);assert.equal((await rep('below_cost')).rows.length,0);
    await choose({max_discount_percent:'100',sale_below_cost_stops:true});assert.equal((await setup()).settings.sale_below_cost_stops,true);
    await quiet(async()=>refused(send('kash','commit_order',cheap,S1.scope),422,'sale_below_cost','stopped'));
    await choose({sale_below_cost_stops:false});const lost=await done('kash','commit_order',cheap,S1.scope),low=(await rep('below_cost')).rows;
    assert.deepEqual(low.map(x=>[x.order_id,x.item_id,x.qty,x.net,x.cost,x.loss]),[[lost.order_id,cake,'1','1.5','4','2.5']]);

    // ---- some goods of a paid sale come back: asked for exactly these goods, one part to stock and one thrown away, then the cash for them
    const first=()=>read('kash','sale',{order_id:one.order_id},S1.scope),bought=await first(),comes=(l,qty,ok)=>({original_line_id:l.id,qty,uom_id:l.uom_id,...(ok?{condition:'GOOD',disposition:'RESTOCK'}:{condition:'DAMAGED',disposition:'DISCARD'})});
    const [la,lb]=bought.lines,part={order_id:one.order_id,reason:'Synthetic: too many',return_lines:[comes(la,'1',true),comes(lb,'1',false)]};assert.deepEqual([bought.returns,bought.return_requests,bought.refund],[[],[],null]);
    {const x=await send('kash','accept_return',part,S1.scope);assert.equal(x.status,403,JSON.stringify(x.body));}for(const scope of [S1.scope,A.R])await F.grantAt(A,'kash','AcceptReturn',scope);await sleep(300);
    await quiet(async()=>{await refused(send('kash','accept_return',part,S1.scope),409,'APPROVAL_INVALID','nobody has approved it [accept_return]');
      await refused(send('kash','accept_return',{...part,return_lines:[comes(la,'99',true)]},S1.scope),422,'return_more_than_sold','more than was sold');});
    assert.equal((await send('kash','accept_return',{...part,return_lines:[{...comes(la,'1',true),condition:'DAMAGED'}]},S1.scope)).status,400,'what is spoiled does not go back to stock');
    const wants=await send('kash','request_part_return_approval',{...part,valid_until:now(86400000)},A.R);assert.equal(wants.status,200,JSON.stringify(wants.body));for(const r of ['rev1','rev2'])await F.vote(r,A,wants.body.receipt.approval_request_id);
    const ready=(await first()).return_requests;assert.deepEqual([ready.length,ready[0].mine,ready[0].can_finish,ready[0].outdated,ready[0].return],[1,true,true,false,part]);
    // what is thrown away needs its own account; the approval still counts after somebody has chosen one
    await quiet(async()=>refused(send('kash','accept_return',ready[0].return,S1.scope),409,'ACCOUNT_ROLE_UNASSIGNED','nowhere to put the loss'));
    acc.STOCK_WASTE=await F.account(A,E,'1055','EXPENSE');await done('boss','set_account_role',{entity_id:E.E,role_key:'STOCK_WASTE',account_id:acc.STOCK_WASTE,expected_revision:0,effective_from:now(-2000)},E.L);
    const taken=await done('kash','accept_return',ready[0].return,S1.scope),now1=await first();assert.equal(taken.amount,wants.body.receipt.amount);assert.equal(now1.returned,taken.amount);assert.equal(now1.returns.length,1);assert.deepEqual(now1.lines.map(l=>l.returned),['1','1']);
    assert.deepEqual([now1.refund.return_id,now1.refund.all,(await counter()).give_back.map(x=>[x.order_id,x.whole,x.amount])],[taken.return_id,taken.amount,[[one.order_id,false,taken.amount]]]);
    for(let left=2;left--;){const p=(await first()).refund;if(!p)break;await done('kash','b04_record_verified_refund',{refund_id:p.return_id,original_tender_id:p.tender_id,cash_shift_id:next,amount:p.amount,currency:'XTS'},S1.scope);}
    assert.deepEqual([(await first()).refund,(await first()).owed,(await counter()).give_back_count],[null,'0',0]);assert.equal((await rep('sales')).rows.find(x=>x.id===one.order_id).returned,taken.amount);const d2=(await rep('daily_sales')).rows[0];assert.deepEqual([d2.back_parts,d2.to_give_back],[1,'0']);

    // ---- more money than the bill stays in the customer's name; the next bill takes it, and the rest goes back after others allowed exactly that
    assert.deepEqual((await counter()).advance_missing,['ACCOUNT_ROLE_UNASSIGNED:CUSTOMER_ADVANCE']);acc.CUSTOMER_ADVANCE=await F.account(A,E,'1056','LIABILITY');
    await done('boss','set_account_role',{entity_id:E.E,role_key:'CUSTOMER_ADVANCE',account_id:acc.CUSTOMER_ADVANCE,expected_revision:0,effective_from:now(-2000)},E.L);assert.deepEqual((await counter()).advance_missing,[]);
    const more={cash_shift_id:next,order_id:lost.order_id,amount:'10',currency:'XTS'};await quiet(async()=>{await refused(send('kash','b04_record_cash_tender',more,S1.scope),409,'CUSTOMER_ADVANCE_HELD','what is left over is said');
      await refused(send('kash','b04_record_cash_tender',{...more,advance_amount:'5'},S1.scope),422,'cash_tender_advance_mismatch','exactly what is left over');});
    await done('kash','b04_record_cash_tender',{...more,advance_amount:'5.5'},S1.scope);const bill3=await done('kash','commit_order',order([[bun,'1']],{customer_id:rahim,cash_shift_id:next}),S1.scope);
    c=await counter();const [kept]=c.advances,owes=c.unpaid[0];assert.deepEqual([c.advances_count,kept.left,kept.customer_id,kept.requests,owes.order_id,owes.owed,owes.named],[1,'5.5',rahim,[],bill3.order_id,'3',true]);
    const takes={open_item_id:owes.open_item_id,tender_id:kept.tender_id,amount:'3',currency:'XTS'};assert.equal((await send('kash','use_customer_advance',takes,S1.scope)).status,403);await F.grantAt(A,'kash','AllocateOpenItem',S1.scope);await sleep(300);
    await quiet(async()=>refused(send('kash','use_customer_advance',{...takes,amount:'2'},S1.scope),422,'customer_advance_amount_mismatch','as much as the bill takes'));await done('kash','use_customer_advance',takes,S1.scope);
    const used=await read('kash','sale',{order_id:bill3.order_id},S1.scope);assert.deepEqual([used.owed,used.payments.map(x=>[x.amount,x.from_advance])],['0',[['3',true]]]);
    const rest={refund_id:kept.id,original_tender_id:kept.tender_id,amount:'2.5',currency:'XTS'};await quiet(async()=>refused(send('kash','b04_record_verified_refund',{...rest,cash_shift_id:next},S1.scope),409,'APPROVAL_INVALID','nobody has approved it [b04_record_verified_refund]'));
    await F.grantAt(A,'kash','RecordVerifiedRefund',A.R);await sleep(300);const askA=await send('kash','request_advance_refund_approval',{...rest,valid_until:now(86400000)},A.R);assert.equal(askA.status,200,JSON.stringify(askA.body));for(const v of ['rev1','rev2'])await F.vote(v,A,askA.body.receipt.approval_request_id);
    const [q]=(await counter()).advances[0].requests;assert.deepEqual([q.mine,q.can_finish,q.outdated,q.approver_involved,q.refund],[true,true,false,false,rest]);await done('kash','b04_record_verified_refund',{...q.refund,cash_shift_id:next},S1.scope);
    assert.deepEqual([(await counter()).advances_count,await F.balance(acc.CUSTOMER_ADVANCE)],[0,'0']);const d3=(await rep('daily_sales')).rows[0];assert.deepEqual([d3.advance_in,d3.from_advance,d3.advance_back],['5.5','3','2.5']);
    assert.deepEqual((await rep('customer_payments')).rows.filter(x=>x.kind!=='BILL'&&x.kind!=='GIVEN_BACK').map(x=>[x.kind,x.amount,!!x.order_id]).sort(),[['ADVANCE','5.5',false],['ADVANCE_BACK','-2.5',false],['FROM_ADVANCE','3',true]]);
    assert.equal(sum((await rep('customer_payments')).rows.filter(x=>x.kind!=='FROM_ADVANCE'),'amount'),Number(await F.balance(acc.CASH)),'the rows that moved cash are the cash');
    await choose({customer_advance_allowed:false});assert.equal((await setup()).settings.customer_advance_allowed,false);assert.equal((await counter()).settings.customer_advance_allowed,false);await choose({customer_advance_allowed:true});

    // ---- the customer's slip and the last day, where the business asks for them: the slip says the whole return, and the approval is asked for with it
    const sold=()=>read('kash','sale',{order_id:lost.order_id},S1.scope),gone3={order_id:lost.order_id,reason:'Synthetic: a slip'};assert.deepEqual((await sold()).return_rules,{paper_required:false,days_limit:null,last_day:null,too_late:false});
    await choose({return_paper_required:true,return_days_limit:0});const chosen=(await setup()).settings,said=(await sold()).return_rules;assert.deepEqual([chosen.return_paper_required,chosen.return_days_limit,said.paper_required,said.days_limit,said.too_late],[true,0,true,0,false]);
    for(const v of [3651,-1,'7',1.5])assert.equal((await send('boss','set_sales_settings',{business_id:shop.id,expected_revision:chosen.revision,return_days_limit:v},shop.scope)).status,400,'days '+v);
    const until={valid_until:now(86400000)};await quiet(async()=>refused(send('kash','request_sale_return_approval',{...gone3,...until},A.R),422,'return_paper_required','no slip'));
    const paperOf=async(facts,paper_no)=>{const q={...facts,paper_no},{intent_id}=await done('kash','open_return_slip',{...q,expires_at:now(3600000)},S1.scope);return (await done('kash','register_return_slip',{...q,intent_id,captured_at:now(-1)},S1.scope)).artifact_id;};
    {const {intent_id}=await done('kash','open_return_slip',{...gone3,paper_no:'R-1',expires_at:now(3600000)},S1.scope);assert.equal((await send('kash','register_return_slip',{...gone3,paper_no:'R-1',intent_id,captured_at:now(-1)},S1.scope)).status,403);}await F.grantAt(A,'kash','RegisterSaleReturnEvidence',S1.scope);await sleep(300);
    const piece=(await sold()).lines[0],some={...gone3,return_lines:[comes(piece,'1',true)]},slip1=await paperOf(gone3,'R-1'),slip2=await paperOf(some,'R-2');
    await quiet(async()=>refused(send('kash','request_sale_return_approval',{...gone3,evidence_id:slip2,...until},A.R),422,'return_slip_mismatch','the slip of some goods'));
    const askP=await send('kash','request_part_return_approval',{...some,evidence_ids:[slip2],...until},A.R);assert.equal(askP.status,200,JSON.stringify(askP.body));
    const askW=await send('kash','request_sale_return_approval',{...gone3,evidence_id:slip1,...until},A.R);assert.equal(askW.status,200,JSON.stringify(askW.body));for(const r of ['rev1','rev2'])await F.vote(r,A,askW.body.receipt.approval_request_id);
    const mine=(await sold()).requests[0];assert.deepEqual([mine.can_finish,mine.return],[true,{...gone3,evidence_id:slip1}]);await done('kash','cancel_order',mine.return,S1.scope);assert.equal((await sold()).cancellation.paper_no,'R-1');
    // the same number for another sale: the approver was told it, and the shop takes it once
    {const seen=(await read('rev1','review_subject',{request_id:askW.body.receipt.approval_request_id},A.R)).names.find(n=>n.id===slip1);assert.deepEqual([seen.kind,seen.document_kind,seen.paper_no],['DOCUMENT','SALE_RETURN_SLIP','R-1']);
      const more={order_id:one.order_id,reason:'Synthetic: again',return_lines:[comes(la,'1',true)]},slip3=await paperOf(more,'r-১');await quiet(async()=>refused(send('kash','request_part_return_approval',{...more,evidence_ids:[slip3],...until},A.R),409,'return_slip_no_used','the number of another return'));}
    await choose({return_paper_required:false,return_days_limit:null});assert.equal((await setup()).settings.return_days_limit,null);

    // ---- the end of the day: the shop's own read says what the other lists say, and nobody who only sells reads it
    {const at={...place,site_id:S1.id},day=await read('owner','shop_day',at,S1.scope),{id,day:date,business_id,site_id,site_label,entity_label,...row}=(await rep('daily_sales')).rows[0],till=(await drawers('owner')).drawers;
      assert.deepEqual([day.complete,day.day,day.today,day.site_label,day.cash_agrees],[true,date,date,site_label,true]);assert.deepEqual(day.sales,[row]);assert.deepEqual(day.drawers.map(x=>[x.cash_shift_id,x.state]).sort(),till.map(x=>[x.cash_shift_id,x.state]).sort());
      assert.equal(day.state,till.every(x=>x.state==='CLOSED')&&!day.open.some(x=>x.kind.endsWith('NOT_POSTED'))?'SETTLED':'OPEN');assert.ok(day.drawers.every(x=>x.state==='CLOSED'||!('expected' in x)),'an open drawer tells no amount');
      assert.deepEqual((await read('owner','shop_day',{...at,day:date},S1.scope)).stock,day.stock);assert.equal((await read('owner','shop_day',{...at,day:'2026-01-01'},S1.scope)).state,'NO_DRAWER');
      for(const wrong of ['24-12-2026','2026-02-30','',7])assert.equal((await call('owner','shop_day',{...at,day:wrong},S1.scope)).status,400,'day '+wrong);
      const later=await call('owner','shop_day',{...at,day:'2999-01-01'},S1.scope);assert.ok(later.status>=400&&later.status<500,'a day to come: '+later.status);for(const who of ['kash','boss'])assert.equal((await call(who,'shop_day',at,S1.scope)).status,403,who);}

    // ---- who may, and who not
    for(const [op,input] of [['sales_setup',place],['sales_counter',{...place,site_id:S1.id}],['cash_drawers',{...place,site_id:S1.id}],['shop_day',{...place,site_id:S1.id}],['sale',{order_id:one.order_id}],['sales',place],['customer_dues',place],['customer_payments',place],['daily_sales',place],['below_cost',place]]){
      assert.equal((await call('nobody',op,input,op==='sales_setup'?shop.scope:S1.scope)).status,403,op);assert.equal((await call('outsider',op,input,A.R)).status,403,op);assert.equal((await call('outsider',op,input,B.R,{},B)).status,403,op);}
    await quiet(async()=>{for(const [op,input,scope] of [['set_sales_settings',{business_id:shop.id,expected_revision:2,customer_credit_allowed:false},shop.scope],['prepare_price_list',{scope_id:shop.scope,expected_revision:1,lines},shop.scope],
      ['approve_price',publish,shop.scope],['commit_order',order([[bun,'1']]),S1.scope],['b04_record_cash_tender',pay(two.order_id,'1'),S1.scope],['open_cash_sheet',{...opening,expires_at:now(60000)},S1.scope],
      ['register_cash_sheet',{...opening,intent_id:next,captured_at:now(-1)},S1.scope],['b04_manage_cash_shift',{...opening,sheet_id:paper},S1.scope],
      ['open_return_slip',{...gone3,paper_no:'R-3',expires_at:now(60000)},S1.scope],['register_return_slip',{...gone3,paper_no:'R-3',intent_id:next,captured_at:now(-1)},S1.scope],
      ['request_sale_return_approval',{...back,valid_until:now(60000)},A.R],['cancel_order',back,S1.scope],['request_part_return_approval',{...part,valid_until:now(60000)},A.R],['accept_return',part,S1.scope],['b04_record_verified_refund',refund,S1.scope],['use_customer_advance',takes,S1.scope],['request_advance_refund_approval',{...rest,valid_until:now(60000)},A.R]])assert.equal((await send('nobody',op,input,scope)).status,403,op);
      for(const input of [order([[bun,'1']],{channel:'WEB'}),order([[bun,'1']],{delivery_method:'COURIER'}),{...order([[bun,'1']]),site_id:S1.id},order([])])assert.equal((await send('kash','commit_order',input,S1.scope)).status,400);});
    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{for(const [op,input] of [['sales_setup',place],['sales_counter',{...place,site_id:S1.id}],['cash_drawers',{...place,site_id:S1.id}],['shop_day',{...place,site_id:S1.id}],['sales',place],['daily_sales',place],['below_cost',place]])await refused(call('owner',op,input,A.R),409,'SYNTHETIC_CONTEXT_REQUIRED');
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({sales:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
