// Cards K-213 (C-329, lane L2, C10-PURCHASE) and K-221 (C-298, lane L1, C10-ENGINE) together: a bill is paid, some of its goods go back, the supplier's credit note comes, and then the payment
// is taken back. No migration of its own: it stands on the return (C-205), the credit note (C-298) and the way back of a payment (C-263, then C-329). Each of the four is made by its public command.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain (tests/lib-b04.mjs says what is not made by a command).
//   CRP-01 paid whole at a bank, credit note, the payment was written wrong; the credit note then pays the bill it came from   CRP-02 paid in part, the credit note closes the bill, the bank sent the money back
//   CRP-03 paid in cash, the credit note already paid another bill, the cash came back   CRP-04 the bill comes off the payment beside the credit note   CRP-05 the books at the end
// Usage: node tests/b04-pay-credit-payback-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,fmt,one,ROUTE_MEMBERS,purchaseWorld,iso,sleep,sha} from './lib-b04.mjs';

const H=await harness('b04crp',['karim','boss','payer','clerk','buyer','shop','setter','third','other']);
const {admin,P,S,key,as,test,setup,finish}=H;
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e);}};
const PAY='RecordManualBankTender',CASH='PaySupplierInCash',USE='AllocateOpenItem',OFF='ReverseTenderAllocation',BACK='ReverseSupplierPayment',RETURN='ReturnSupplierGoods',CREDIT='RecognizeSupplierCreditNote';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','boss','payer','clerk','buyer','shop','setter','third'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{for(const a of ['AuthorizePurchase',PAY,CASH,USE,OFF,BACK,RETURN,CREDIT])await H.routePolicy(o.a,a);await H.routePolicy(o.b,'AuthorizePurchase');}});
const A=worlds.a,F=await purchaseWorld(H,A,worlds.b),{MAIN,EA}=F;
await F.grantAt(A,'setter','RegisterBankAccount',EA.L);await A.grant('setter','RegisterBankAccount');await F.grantAt(A,'clerk','MatchSupplierInvoice',EA.L);await A.grant('third','ReviewAction');
for(const a of ['RegisterBankPaymentEvidence','OpenEvidenceIntent'])await F.grantAt(A,'payer',a,EA.L);
for(const a of [PAY,USE,OFF,BACK,CREDIT])for(const p of ['payer','boss','rev1','rev2','third'])await A.grant(p,a);
for(const a of [PAY,USE,OFF,BACK,CREDIT])for(const p of ['payer','boss'])await F.grantAt(A,p,a,EA.L);
for(const p of ['shop','rev1','rev2','third'])await A.grant(p,RETURN);await F.grantAt(A,'shop','RegisterStockSheetEvidence',MAIN.scope);
for(const p of ['karim','boss'])for(const a of [CASH,'RegisterExpenseEvidence','ManageCashShift','RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,MAIN.scope);
for(const p of ['boss','rev1','rev2','third'])await A.grant(p,CASH);
await H.normalMode();await F.open();
const {ACC}=F,LED=await F.account(A.T,EA.E,'1020','ASSET'),CASHACC=await F.account(A.T,EA.E,'1010','ASSET'),BANK=(await F.newBank('setter',A,F.bankReq(EA,LED))).result_id;await F.role('setter',A,EA,'CASH_ON_HAND',CASHACC);

// ---------------------------------------------------------------- the four papers and the commands
let last=0,nr=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing
const paper=async(who,scope,kind,intent_kind,target_key,version_key,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${A.T}::uuid,${tx.json({scope_id:scope,intent_kind,intent_key:'crp-'+uuid().slice(0,12),target_key,version_key,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('intent')})`.then(one));
  return (await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${A.T}::uuid,${tx.json({scope_id:scope,kind,subject_kind:intent_kind+'_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha(text),captured_at:iso(-1000),
    source_description:'SYNTHETIC paper (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64')})}::jsonb,${key('art')})`.then(one))).artifact_id;};
const asked=(who,action,p)=>F.approve(A,who,action,{amount:p.approval_amount??p.amount,currency:p.currency,digest:p.effect_digest},['rev2','third']);
const planned=async(f,r,q,...more)=>(await admin.unsafe(`SELECT ${f}($1::uuid,${r}($2::jsonb)${more.join('')}) p`,[A.T,q]))[0].p;
const call=async(who,fn,q)=>F.projection(await as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${A.T}::uuid,${tx.json(q)},${key('crp')})`.then(one)));
// a delivery of `qty` at `price`, billed whole: {item: the bill's open item, inv, il: its line, r: the receipt}
const billed=async(qty,price)=>{const d=await F.delivered({qty,price}),v=await F.match('clerk',A,d.bill());return {item:(await F.projection(v)).open_item_ids[0],inv:v.result_id,r:d.r};};
const giveBack=async(b,qty)=>{const q={receipt_id:b.r.id,return_lines:[{original_line_id:b.r.lines[0],qty:String(qty),uom_id:F.U.kg,condition:'DAMAGED',disposition:'RETURN_TO_SUPPLIER'}],reason:'Synthetic: not good',
    evidence_id:await paper('shop',MAIN.scope,'STOCK_SHEET','STOCK_SHEET','stock_sheet','e5-r1',{schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:'SR-'+(++nr),sheet_kind:'SUPPLIER_RETURN'})};
  await asked('shop',RETURN,await planned('api._supplier_return_plan','api._supplier_return_request',q,',clock_timestamp()'));
  const id=one(await as('shop',tx=>tx`SELECT * FROM api.return_supplier_goods(${S('shop')},${A.T}::uuid,${tx.json(q)},${key('sr')})`)).result_id;return {id,line:(await admin`SELECT id FROM pur.supplier_return_line WHERE return_id=${id}`)[0].id};};
const noteOf=async(b,back,qty,amount)=>{const f={supplier_id:F.MILL,supplier_credit_number:'CN-'+(++nr)+'-P',amount:String(amount),currency:'XTS',actual_at:at()},
    evidence_id=await paper('payer',EA.L,'SUPPLIER_CREDIT_NOTE','SUPPLIER_CREDIT','supplier_credit','c298-r1',{schema:'c298.supplier-credit-note.synthetic.r1',label:'SYNTHETIC credit note of a supplier (NOT OPERATIONAL)',...f});
  const q={supplier_return_id:back.id,original_supplier_document_id:b.inv,supplier_credit_number:f.supplier_credit_number,currency:'XTS',amount:f.amount,actual_at:f.actual_at,evidence_id,basis_kind:'INVOICE',credit_lines:[{return_line_id:back.line,qty:String(qty)}]};
  await asked('payer',CREDIT,await planned('api._supplier_credit_plan','api._supplier_credit_request',q));return q;};
const credited=async(b,qty,amount)=>call('payer','recognize_supplier_credit_note',await noteOf(b,await giveBack(b,qty),qty,amount));
const paid=async(pairs,o)=>{const q=await F.payment(BANK,pairs,o);await F.payApproved(q,{reviewers:['rev2','third']});return {...await F.projection(await F.pay('payer',A,q)),q};};
const offQ=async p=>{const a=p.allocations[0],q={allocation_id:a.allocation_id,reversal_amount:a.amount,currency:'XTS',reason:'Synthetic: before the payment is taken back',evidence_id:p.q.evidence_id,allocation_kind:'FIN_OPEN_ITEM'};
  await asked('boss',OFF,(await admin`SELECT api._allocation_reversal_plan(${A.T}::uuid,api._allocation_reversal_request(${admin.json({...q,review_id:uuid()})}::jsonb)-'review_id') p`)[0].p);return q;};
const off=async p=>call('boss','reverse_tender_allocation',await offQ(p));
const takenBack=async q=>{await asked('boss',BACK,await planned('api._supplier_payment_reversal_plan','api._supplier_payment_reversal_request',q));return call('boss','reverse_supplier_payment',q);};
const wrong=p=>({tender_id:p.tender_id,case:'WRITTEN_WRONG',reason:'Synthetic: the wrong amount was written',evidence_id:p.q.evidence_id});
const used=async(open_item_id,supplier_credit_id,amount)=>{const q={open_item_id,supplier_credit_id,amount:String(amount),currency:'XTS'};await F.useApproved(q,{reviewers:['rev2','third']});return F.use('payer',A,q);};
const owes=async id=>(await F.position(A,id)).outstanding;
const bal=()=>Promise.all([LED,CASHACC,ACC.a.AP,ACC.a.ADV,ACC.a.GRNI].map(F.balance)).then(r=>r.map(Number)),moved=(a,b)=>b.map((x,i)=>x-a[i]).join();   // bank, cash, payable, advance, goods received and not billed

// ======================================================================== paid whole, written wrong
await test('CRP-01',async(o,ok)=>{
  const z0=await bal(),b=await billed(10,50),p=await paid([[b.item,500]]),c=await credited(b,4,200);o.credit=c;
  ok(c.bill_amount==='0'&&c.advance_amount==='200'&&moved(z0,await bal())==='-500,0,0,200,0','500 paid, 4 of 10 went back: the supplier owes 200 | '+moved(z0,await bal()));
  o.early=await why(()=>planned('api._supplier_payment_reversal_plan','api._supplier_payment_reversal_request',wrong(p)));ok(o.early.startsWith('23514:supplier_payment_reversal_not_free'),'while the payment stands on the bill, it is not taken back | '+o.early);
  await off(p);ok(await owes(b.item)==='500'&&await owes(c.advance_open_item_id)==='200','the bill came off the payment: it asks for 500 again, and what the credit note left is untouched');
  const pl=o.plan=await planned('api._supplier_payment_reversal_plan','api._supplier_payment_reversal_request',wrong(p));ok(pl.amount==='500'&&pl.advances.length===1&&pl.advances[0].open_item_id!==c.advance_open_item_id,'the plan names the payment\'s own advance, not the one of the credit note');
  const r=await takenBack(wrong(p));ok(r.state==='TAKEN_BACK'&&moved(z0,await bal())==='0,0,-500,200,0','no money left the bank; 500 are owed to the supplier, 200 by the supplier | '+moved(z0,await bal()));
  ok(await owes(b.item)==='500'&&await owes(c.advance_open_item_id)==='200','bill and credit note stand as they did');
  o.dead=await why(()=>F.usePlan(A,{open_item_id:b.item,tender_id:p.tender_id,amount:'1',currency:'XTS'}));ok(o.dead.startsWith('23514:allocate_open_item_above_advance'),'the payment that was taken back pays nothing, not even with the credit note\'s money | '+o.dead);
  await used(b.item,c.supplier_credit_note_id,200);ok(await owes(b.item)==='300'&&await owes(c.advance_open_item_id)==='0','the credit note now pays its own bill: 300 are left, what 6 of 10 cost');
  await paid([[b.item,300]]);ok((await F.position(A,b.item)).state==='CLEARED'&&moved(z0,await bal())==='-300,0,0,0,0','the right payment closes it: 300 for the 6 that stayed, nothing is open | '+moved(z0,await bal()));
});

// ======================================================================== paid in part, the bank sent it back
await test('CRP-02',async(o,ok)=>{
  const z0=await bal(),b=await billed(10,50),p=await paid([[b.item,400]]),c=await credited(b,4,200);ok(c.bill_amount==='100'&&c.advance_amount==='100'&&await owes(b.item)==='0','400 of 500 paid: 100 of the credit note close the bill, 100 are owed by the supplier');
  const [e]=await admin`SELECT id FROM fin.open_item_allocation WHERE open_item_id=${b.item} AND supplier_credit_id=${c.supplier_credit_note_id}`;
  o.held=await why(()=>admin`SELECT api._allocation_reversal_plan(${A.T}::uuid,${admin.json({allocation_id:e.id,reversal_amount:'100',currency:'XTS',reason:'x',evidence_id:p.q.evidence_id,allocation_kind:'FIN_OPEN_ITEM'})}::jsonb)`);ok(o.held.startsWith('55000:HELD: SUPPLIER_CREDIT_REVERSAL_HELD'),'what the credit note took off is not taken back as if a payment had done it | '+o.held);
  await off(p);ok(await owes(b.item)==='400','only what the payment had paid is open again');
  const when=at();await sleep(20);const d=await paper('payer',EA.L,'BANK_RETURN_ADVICE','BANK_RETURN','bank_return','k185-r1',{schema:'k185.bank-return-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:BANK,external_ref:'IN-'+(++nr),amount:'400',currency:'XTS',actual_at:when});
  const r=await takenBack({tender_id:p.tender_id,case:'MONEY_BACK',reason:'Synthetic: the bank sent it back',bank_evidence_id:d});o.back=r.state;
  ok(r.money_tender_id!==null&&moved(z0,await bal())==='0,0,-400,100,0'&&await owes(b.item)==='400'&&await owes(c.advance_open_item_id)==='100','the 400 are in the bank again: 400 owed to the supplier, 100 by the supplier, 300 together, what 6 of 10 cost | '+moved(z0,await bal()));
});

// ======================================================================== paid in cash; the credit note already paid another bill
await test('CRP-03',async(o,ok)=>{
  const shift=async(action,n)=>{const r={site_id:MAIN.id,custodian_id:P.karim,action,actual_at:at(),currency:'XTS',...(n===undefined?{}:{counted_amount:String(n)})};return F.shift('karim',A,{...r,evidence_id:await F.sheet('karim','ManageCashShift',r)});};
  await shift('OPEN',1000);const z0=await bal(),b=await billed(10,50),b2=await billed(4,50);
  const r0={site_id:MAIN.id,custodian_id:P.karim,party_id:F.MILL,amount:'500',currency:'XTS',actual_at:at(),allocations:[{open_item_id:b.item,amount:'500'}]};
  const q={...r0,evidence_id:await paper('boss',MAIN.scope,'SUPPLIER_CASH_VOUCHER','SUPPLIER_CASH','supplier_cash_payment','k212-r1',{schema:'k212.supplier-cash-voucher.synthetic.r1',label:'SYNTHETIC supplier cash voucher (NOT OPERATIONAL)',request:r0})};
  await asked('boss',CASH,await planned('api._supplier_in_cash_plan','api._supplier_in_cash_request',q));const p={...await call('boss','pay_supplier_in_cash',q),q};
  const c=await credited(b,4,200);await used(b2.item,c.supplier_credit_note_id,200);ok(await owes(b2.item)==='0'&&await owes(c.advance_open_item_id)==='0','the 200 of the credit note paid another bill');
  await off(p);const r=await takenBack({tender_id:p.tender_id,case:'MONEY_BACK',reason:'Synthetic: the supplier gave it back',custodian_id:P.karim});o.back=r.state;
  ok(r.state==='TAKEN_BACK'&&await owes(b.item)==='500'&&await owes(b2.item)==='0'&&moved(z0,await bal())==='0,0,-500,0,0','the use of a credit note does not hold a payment: the cash is back, the first bill is open, the other one stays paid | '+moved(z0,await bal()));
});

// ======================================================================== at the same time: the bill comes off the payment, and the credit note comes
await test('CRP-04',async(o,ok)=>{
  o.runs=[];for(let k=0;k<4;k++){const z0=await bal(),b=await billed(10,50),p=await paid([[b.item,500]]),n=await noteOf(b,await giveBack(b,4),4,200),oq=await offQ(p);
    const s=await Promise.all([why(()=>call('boss','reverse_tender_allocation',oq)),why(()=>call('payer','recognize_supplier_credit_note',n))]);
    const [c]=await admin`SELECT trim_scale(bill_amount)::text b, trim_scale(advance_amount)::text a FROM pur.supplier_credit_note WHERE evidence_id=${n.evidence_id}`,open=await owes(b.item);o.runs.push([...s,c,open]);
    ok(s.join()==='OK,OK'&&((c.b==='200'&&c.a==='0'&&open==='300')||(c.b==='0'&&c.a==='200'&&open==='500')),'both are written, one after the other: the credit note is on the bill or owed by the supplier, never both | '+JSON.stringify(o.runs.at(-1)));
    await takenBack(wrong(p));ok(Number(open)-Number(c.a)===300&&moved(z0,await bal())===`0,0,${-Number(open)},${c.a},0`,'and with the payment taken back 300 are owed in the end | '+moved(z0,await bal()));}
});

// ======================================================================== the books at the end
await test('CRP-05',async(o,ok)=>{
  const open=await admin`SELECT l.account_id a, trim_scale(sum(i.original_amount-coalesce(x.n,0)))::text n, bool_or(i.original_amount<coalesce(x.n,0)) bad FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id
      LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) n FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) x ON true WHERE i.entity_id=${EA.E} AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.original_journal_id=l.journal_id) GROUP BY 1`,by=id=>Number(open.find(x=>x.a===id)?.n??0);
  const [bank,cash,ap,adv,grni]=o.balances=await bal();ok(-ap===by(ACC.a.AP)&&adv===by(ACC.a.ADV)&&open.every(x=>!x.bad),'payable account = open bills, advance account = open advances, nothing below zero | '+JSON.stringify([ap,by(ACC.a.AP),adv,by(ACC.a.ADV)]));
  const [t]=await admin`SELECT coalesce(sum(CASE WHEN t.direction='INFLOW' THEN t.amount ELSE -t.amount END) FILTER (WHERE t.bank_account_id=${BANK}),0)::float8 bank, coalesce(sum(CASE WHEN t.direction='INFLOW' THEN t.amount ELSE -t.amount END) FILTER (WHERE t.cash_shift_id IS NOT NULL),0)::float8 cash
      FROM pay.tender t WHERE NOT EXISTS (SELECT FROM pay.supplier_payment_reversal r WHERE r.payment_tender_id=t.id AND r.reversal_case='WRITTEN_WRONG')`;ok(bank===t.bank&&cash===t.cash,'bank and cash = the money that did move | '+JSON.stringify([bank,t.bank,cash,t.cash]));
  ok(grni===0,'every delivery was billed and every return was credited: the account of the deliveries is empty | '+grni);
  const [z]=await admin`SELECT count(*)::int n FROM (SELECT j.id FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id GROUP BY j.id, l.site_id HAVING sum(l.debit_base-l.credit_base)<>0) x`;ok(z.n===0,'every journal balances in its shop');
});

await finish('b04_crp_postgres');
