// AcceptReturn, some goods of a sale come back, and the customer's cash for them (migrations 184 and 185 PLACEHOLDER; Master C-043, C-262; H-20.3, H-21.2a, H-21.34),
// receipt key b05_part_return_postgres. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Bills by CommitOrder (177),
// money in by RecordCashTender (178), approvals by request_effect_approval and cast_review, the drawers by the private shift engine of 150.
//   PB-01  structure: the command, K-1, K-5, the two tables, the second lines, what stays private.
//   PB-02  some goods back to stock: movement, cost, income, discount and bill in one transaction; one receipt, one audit row; the result of C-043.
//   PB-03  goods thrown away: no stock moves, their cost goes from the cost of goods to waste; without a waste account nothing is written.
//   PB-04  shares: uneven money and uneven cost, piece by piece; after the last piece every account stands where it stood before the sale.
//   PB-05  lots: in the order they went out, across two lots, each to its own; sold in boxes, back in boxes.
//   PB-06  what comes back: more than was sold (what is left in DETAIL), the same line twice in one return, a line of another sale, another unit, half a piece, damaged goods for sale.
//   PB-07  whole or in parts, not both; at the same moment only one of the two.
//   PB-08  the approval: of exactly this, by nobody who had a hand in the sale.
//   PB-09  authorization before field refusal; every malformed request, with the member in DETAIL; what is HELD.
//   PB-10  replay, changed payload, another actor; the last piece twice at once.
//   PB-11  the bill: owed goes down, no money beyond what is left; a customer paying at the same moment.
//   PB-12  the customer's cash: only what was paid beyond the goods they keep; exact, once, several returns and several payments.
//   PB-13  who gives the cash: not the approver, not out of the approver's drawer; not before the return.
//   PB-14  walls: append-only, no other producer, no line beyond the sale by hand, no refund by hand beyond what is owed, tenant isolation.
//   PB-15  the goods come back at what they cost then, not at today's average.
//   PB-16  the books of a closed month take no return; without the live synthetic marker nothing is written.
//   PB-17  at the end: income, discount, cost, waste, goods, receivable and drawers agree with the sales, the returns and the money.
//   PB-18  the reads give no other tenant anything, and the day of the report is the balance of the ledger.
// Usage: node tests/b05-part-return-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05pb',['boss','mina','kash','kash2','nob','rina','other']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05pb');
const WRITES=['com.return_case','com.return_line','com.order_cancellation','pay.tender','fin.open_item_allocation','fin.cost_layer','fin.journal','fin.journal_line','inv.movement','ops.command_receipt','ops.occurrence','aud.audit_record'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='',INVALID='23514:accept_return_request_invalid',HELDA='C1E01:enforcement_held:APPROVAL_INVALID';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','nob','rina'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),whole:await H.routePolicy(o.a,'CancelOrder'),part:await H.routePolicy(o.a,'AcceptReturn'),out:await H.routePolicy(o.a,'RecordVerifiedRefund')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId,POLP=worlds.extra.part.policyVersionId,{sell,tender,cancel,refund,accept,takePart,takeBack,approveReturn,askReturn,vote}=F;

await test('PB-01',async(o,ok)=>{
  ok(F.isPublic(await F.fn('api.accept_return(text,uuid,jsonb,text)')),'definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const s of ['api._accept_return_request(jsonb)','api._accept_return_plan(uuid,jsonb)'])ok(F.isPrivate(await F.fn(s)),s+': private');
  for(const s of ['com.bill_returned(uuid,uuid)','com.return_owed_back(uuid,uuid)','com.check_return_line()','com.check_sale_comes_back_one_way()']){const f=await F.fn(s);ok(!f.def&&!f.pub&&!f.app&&!f.reader,s+': no way in from outside');}
  const k=o.k1=await F.k1('AcceptReturn');ok(k.s==='SUPPORTED'&&k.sk==='MONETARY'&&k.h==='accept_return'&&!k.f&&k.k5==='MANDATORY:{accept_return}','K-1 SUPPORTED MONETARY, no default grant, K-5');
  for(const t of ['com.return_case','com.return_line']){const x=o[t]=await F.table(t,t==='com.return_case'?['check_return_in_time:O','check_return_slip_no:O','check_sale_comes_back_one_way:O']:['check_return_line:O']);ok(x.good,t+': row security, guards, policies, indexes');}
  o.trg=(await admin`SELECT tgrelid::regclass||':'||tgname n FROM pg_trigger WHERE tgname IN ('check_return_line','check_sale_comes_back_one_way') AND tgenabled='O' ORDER BY 1`).map(r=>r.n);
  ok(o.trg.join()==='com.order_cancellation:check_sale_comes_back_one_way,com.return_case:check_sale_comes_back_one_way,com.return_line:check_return_line','the second lines');
  const [i]=await admin`SELECT pg_get_indexdef('pay.tender_one_whole_refund'::regclass) d`;ok(i.d.includes('UNIQUE')&&i.d.endsWith('WHERE (return_id IS NULL)'),'a sale taken back whole gives each payment back once');
});

await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const X of [A,B])for(const a of ['CreateSite','CreateLocation'])await X.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);
for(const k of ['mina','kash'])for(const a of ['CancelOrder','AcceptReturn'])await A.grant(k,a);for(const k of ['kash','kash2'])await A.grant(k,'ReviewAction');   // the wrong people may vote too: it must not count
const pcs=await F.unit(A,'PCS','COUNT',0),box=await F.unit(A,'BOX','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL});
const I={};for(const k of ['cake','milk','avg','odd'])I[k]=await F.item('boss',A,'Synthetic '+k,pcs);await F.conv('boss',A,box,pcs,'12','1',{item_id:I.cake});
for(const k of Object.keys(I))await F.profile('boss',A,X.B,I[k],pcs,k==='milk'?{tracking_mode:'LOT',expiry_required:true}:{});await sleep(400);
const day=n=>new Date(Date.now()+6*3600e3+n*864e5).toISOString().slice(0,10),LT={soon:await F.lot(A,I.milk,'M-soon',day(1)),late:await F.lot(A,I.milk,'M-late',day(9))};
await X.stock(I.cake,pcs,1000,5000);await X.stock(I.milk,pcs,3,30,{lot_id:LT.soon});await X.stock(I.milk,pcs,20,240,{lot_id:LT.late});await X.stock(I.avg,pcs,10,100);await X.stock(I.odd,pcs,7,'22.22');
await X.publish([[I.cake,pcs,'10.50'],[I.cake,box,'120'],[I.milk,pcs,'60'],[I.avg,pcs,'25'],[I.odd,pcs,'3.33']]);await X.set({max_discount_percent:'100',customer_credit_allowed:true});
for(const k of ['kash','kash2','rina'])for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund'])await F.grantAt(A,k,a,X.S.scope);for(const k of ['mina','kash'])for(const a of ['CancelOrder','AcceptReturn'])await F.grantAt(A,k,a,X.S.scope);
const SH=await F.openShift(A,X.S,'kash',X.a.CASH),SH2=await F.openShift(A,X.S,'kash2',X.a.CASH),RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');
const bill=(ls,{who='kash',shift=SH,...over}={})=>sell(who,A,X.order(shift,ls.map(([i,q,p,u])=>[I[i],u??pcs,String(q),...(p===undefined?[]:[p])]),{customer_id:RAHIM,...over})).then(r=>r.order_id);
const pay=(order_id,amount,who='kash')=>tender(who,A,{cash_shift_id:who==='kash'?SH:SH2,amount:String(amount),currency:'XTS',order_id}).then(r=>r.result_id);
const row=id=>admin`SELECT * FROM com.customer_order WHERE id=${id}`.then(r=>r[0]),due=async id=>F.owed(A,(await row(id)).open_item_id),line=(id,n=1)=>admin`SELECT * FROM com.order_line WHERE order_id=${id} AND line_no=${n}`.then(r=>r[0]);
// some of the lines of a sale: [line number, how much, what becomes of it]
const some=async(order_id,ls,over={})=>({order_id,reason:'Synthetic: brought back',return_lines:await Promise.all(ls.map(async([n,q,d='RESTOCK',c=d==='RESTOCK'?'GOOD':'DAMAGED'])=>{const l=await line(order_id,n);return {original_line_id:l.id,qty:String(q),uom_id:l.uom_id,condition:c,disposition:d};})),...over});
const part=async(order_id,ls,voters)=>takePart('mina',A,await some(order_id,ls),voters);
const give=(refund_id,original_tender_id,amount,over={})=>({refund_id,original_tender_id,amount:String(amount),currency:'XTS',cash_shift_id:SH,...over});
const ACC=['CASH','INVENTORY','CUSTOMER_RECEIVABLE','SALES_REVENUE','SALES_DISCOUNT','COST_OF_GOODS'],books=async()=>(await Promise.all(ACC.map(k=>F.balance(X.a[k])))).join('|');
const lots=()=>admin`SELECT a.lot_id l, trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END))::text q FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) WHERE a.item_id=${I.milk} GROUP BY 1`.then(r=>[LT.soon,LT.late].map(l=>r.find(z=>z.l===l)?.q??'0').join());
const paper=async(Y=A)=>(await H.seedEvidence(Y.T,Y.R,Y.vf,{key:'paper-'+uuid().slice(0,8),body:JSON.stringify({synthetic_return:uuid()})})).artifact;
const no=ok=>async(label,want,f,detail)=>{const x=await nw(f),d=await withDetail(f),w=want+(detail===undefined?'':' ['+detail+']');ok(d===w&&effect(x.changed)===NONE,label+': '+w+(d===w?'':' (got '+d+' '+effect(x.changed)+')'));return d;};
const moved=async f=>{const a=(await books()).split('|');const r=await f(),b=(await books()).split('|');return {r,by:Object.fromEntries(ACC.map((k,i)=>[k,String(Math.round((+b[i]-+a[i])*1e8)/1e8)]))};};

await test('PB-02',async(o,ok)=>{
  const s=await bill([['cake',4,'9'],['milk',1]]),before=JSON.stringify(await row(s)),q=await some(s,[[1,1]],{evidence_ids:[await paper()]}),c0=await F.onHand(I.cake,X.L);await approveReturn('mina',A,q);
  let r;const x=await nw(async()=>{const m=await moved(()=>accept('mina',A,q));r=m.r;o.by=m.by;});o.out=x.out;o.changed=effect(x.changed);
  ok(x.out==='OK'&&o.changed==='return_case:1,return_line:1,cost_layer:1,journal:2,journal_line:5,movement:1,command_receipt:1,occurrence:1,audit_record:1','one movement with its journal, the income journal, one of the rest; no money');
  ok(r.amount==='9'&&r.order_id===s&&!r.replayed,'one of four at 9');ok(JSON.stringify(o.by)===JSON.stringify({CASH:'0',INVENTORY:'5',CUSTOMER_RECEIVABLE:'-9',SALES_REVENUE:'10.5',SALES_DISCOUNT:'-1.5',COST_OF_GOODS:'-5'}),'goods and cost 5, income 10.50 less discount 1.50, 9 off the bill');
  ok(+await F.onHand(I.cake,X.L)===+c0+1&&JSON.stringify(await row(s))===before,'the piece lies in the shop again; the sale stays as it was sold');
  const [z]=await admin`SELECT * FROM com.return_case WHERE id=${r.return_id}`,[l]=await admin`SELECT line_no, trim_scale(qty)::text q, condition c, disposition d, trim_scale(gross_amount)::text g, trim_scale(net_amount)::text n, trim_scale(cost_amount)::text k, original_line_id=${(await line(s)).id} same FROM com.return_line WHERE parent_id=${r.return_id}`;
  ok(z.returned_by===P.mina&&z.approver_id===P.rev2&&z.state==='ACCEPTED'&&z.reason===q.reason&&z.evidence_id===q.evidence_ids[0]&&z.currency==='XTS','who, why, who approved');ok(l.same&&[l.q,l.c,l.d,l.g,l.n,l.k].join()==='1,GOOD,RESTOCK,10.5,9,5','how much of what, and its shares');
  const js=await admin`SELECT effect_slot e, policy_version_id=${POLP} p, original_journal_id l, id FROM fin.journal WHERE occurrence_id=${z.occurrence_id} ORDER BY 1`;o.slots=js.map(j=>j.e);ok(js.length===2&&js.every(j=>j.p&&j.l===null)&&js.some(j=>j.e==='com.sale_returned'&&j.id===z.journal_id),'new journals under the policy of the return');
  const [c]=await admin`SELECT result_projection p, scope_id=${X.S.scope} s FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;o.p=c.p;
  ok(c.s&&Object.keys(c.p).sort().join()==='journal_ids,movement_ids,return_id'&&c.p.return_id===r.return_id&&c.p.movement_ids.length===1&&c.p.journal_ids.length===2,'the result of C-043');
});

let WASTE;
await test('PB-03',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',3]]),q=await some(s,[[1,2,'DISCARD']]);await approveReturn('mina',A,q);
  o.none=await n('no waste account yet','55000:HELD: ACCOUNT_ROLE_UNASSIGNED: STOCK_WASTE has no account at that date; re-entry SetAccountRole for the legal entity or the business',()=>accept('mina',A,q),'STOCK_WASTE');
  WASTE=await F.account(A,X.E,'1055','EXPENSE');await F.role('boss',A,X.E,'STOCK_WASTE',WASTE,{business_id:X.B.id,effective_from:iso(300)});await sleep(400);
  const c0=await F.onHand(I.cake,X.L);let r;const x=await nw(async()=>{const m=await moved(()=>accept('mina',A,q));r=m.r;o.by=m.by;});o.changed=effect(x.changed);
  ok(o.changed==='return_case:1,return_line:1,journal:2,journal_line:4,command_receipt:1,occurrence:1,audit_record:1','no movement');ok(await F.onHand(I.cake,X.L)===c0&&o.by.INVENTORY==='0','what is thrown away does not lie in the shop');
  ok(o.by.COST_OF_GOODS==='-10'&&await F.balance(WASTE)==='10'&&o.by.CUSTOMER_RECEIVABLE==='-21'&&r.amount==='21','the loss is waste, not a cost of a sale');
  const g=await part(s,[[1,1,'DISCARD','GOOD']]);ok(g.amount==='10.5'&&await F.balance(WASTE)==='15','good goods may be thrown away too');
  const t=await bill([['cake',4]]),m=await moved(()=>part(t,[[1,1],[1,2,'DISCARD']]));o.both=m.by;ok(m.by.INVENTORY==='5'&&m.by.COST_OF_GOODS==='-15'&&await F.balance(WASTE)==='25'&&m.r.amount==='31.5','one line: one piece to stock and two thrown away');
});

await test('PB-04',async(o,ok)=>{
  const b0=await books(),h0=await F.onHand(I.odd,X.L),s=await bill([['odd',7,'3.175']]),seen=[];o.sold=(await row(s)).net_amount;
  for(const q of [1,1,2,1,1,1]){const m=await moved(()=>part(s,[[1,q]]));seen.push([m.r.amount,m.by.INVENTORY]);}o.seen=seen;
  o.books=[b0,await books()];ok(o.books[0]===o.books[1]&&await F.onHand(I.odd,X.L)===h0,'after the last piece every account stands where it stood before the sale');
  const [t]=await admin`SELECT sum(l.net_amount)=o.net_amount n, sum(l.gross_amount)=o.gross_amount g FROM com.return_line l JOIN com.return_case r ON r.id=l.parent_id JOIN com.customer_order o ON o.id=r.order_id WHERE o.id=${s} GROUP BY o.net_amount,o.gross_amount`;ok(t.n&&t.g,'the shares together are the bill');ok(await due(s)==='0','nothing owed');
  const u=await bill([['cake',3,'0']]),m=await moved(()=>part(u,[[1,1]]));ok(m.r.amount==='0'&&m.by.CUSTOMER_RECEIVABLE==='0'&&m.by.SALES_REVENUE==='10.5'&&m.by.SALES_DISCOUNT==='-10.5'&&m.by.INVENTORY==='5','goods given away come back too: no money');
});

await test('PB-05',async(o,ok)=>{
  // PB-02 sold one of the lot that ends first
  const l0=o.start=await lots();ok(l0==='2,20','what is there');const s=await bill([['milk',5]]);o.sold=await lots();ok(o.sold==='0,17','the first lot runs out');
  const at=[],[c]=await admin`SELECT sum(c.base_value)::text v FROM fin.cost_layer c JOIN inv.movement m ON m.id=c.movement_id WHERE m.occurrence_id=${(await row(s)).occurrence_id}`;let back=0;for(const q of [1,2,2]){const m=await moved(()=>part(s,[[1,q]]));at.push(await lots());back+=+m.by.INVENTORY;}o.at=[at,back,c.v];
  ok(at.join(' ')==='1,17 2,18 2,20','each piece in the lot it came from');ok(back.toFixed(8)===(+c.v).toFixed(8),'and all that went out has come back in value');
  const b=await bill([['cake',3,'120',box]]),c0=await F.onHand(I.cake,X.L),m=await moved(()=>part(b,[[1,2]]));ok(+await F.onHand(I.cake,X.L)===+c0+24&&m.r.amount==='240'&&m.by.INVENTORY==='120','two boxes are 24 pieces');
});

await test('PB-06',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',3],['milk',1]]),t=await bill([['cake',1]]),q=await some(s,[[1,1]]),L=q.return_lines[0],w=(...ls)=>({...q,return_lines:ls}),go=x=>()=>accept('mina',A,x);
  o.more=await n('four of three','23514:return_more_than_sold',go(w({...L,qty:'4'})),'line 1: 3');o.twice=await n('two and two of three','23514:return_more_than_sold',go(w({...L,qty:'2'},{...L,qty:'2'})),'line 2: 1');
  await part(s,[[1,2]]);o.left=await n('two more','23514:return_more_than_sold',go(w({...L,qty:'2'})),'line 1: 1');
  o.other=await n('a line of another sale','23503:return_line_unknown',go(w({...L,original_line_id:(await line(t)).id})),'line 1');o.unknown=await n('no such line','23503:return_line_unknown',go(w(L,{...L,original_line_id:uuid()})),'line 2');
  o.unit=await n('another unit','23514:return_unit_mismatch',go(w({...L,uom_id:box})),'line 1');o.half=await n('half a piece','23514:return_qty_precision',go(w({...L,qty:'0.5'})),'line 1');
  o.damaged=await n('damaged goods for sale again','23514:return_damaged_not_sold_again',go(w({...L,condition:'DAMAGED'})),'line 1');
  o.paper=await n('a paper that is not there','23503:return_evidence_unknown',go({...q,evidence_ids:[uuid()]}));o.foreign=await n('another tenant\'s paper','23503:return_evidence_unknown',go({...q,evidence_ids:[await paper(B)]}));
});

await test('PB-07',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',2]]),t=await bill([['cake',2]]),why=id=>({order_id:id,reason:'Synthetic: all of it'}),q=await some(t,[[1,1]]);await approveReturn('mina',A,q);await part(s,[[1,1]]);
  o.whole=await n('whole, after a part','23514:order_partly_returned',()=>cancel('mina',A,why(s)));await takeBack('mina',A,why(t));o.part=await n('a part, after the whole','23505:order_already_cancelled',()=>accept('mina',A,q));
  o.race=[];for(let i=0;i<6;i++){const u=await bill([['cake',2]]),p=await some(u,[[1,1]]);await approveReturn('mina',A,p);await approveReturn('mina',A,why(u));
    const r=(await Promise.all([sleep((i%3)*15).then(()=>refusal(()=>accept('mina',A,p))),sleep(i<3?15:0).then(()=>refusal(()=>cancel('mina',A,why(u))))])).join('/');o.race.push(r);ok(r==='OK/23514:order_partly_returned'||r==='23505:order_already_cancelled/OK','at once: one of the two ('+r+')');}
});

await test('PB-08',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',4]]),q=await some(s,[[1,1]]);await pay(s,'5','kash2');o.none=await n('no approval',HELDA,()=>accept('mina',A,q));const id=await askReturn('mina',A,q);o.asked=await n('asked, not yet approved',HELDA,()=>accept('mina',A,q));
  o.own=await refusal(()=>vote('mina',A,id));ok(o.own!=='OK','who asks does not vote');
  for(const [k,v] of [['the seller and holder of the drawer','kash'],['who took the money','kash2']]){const u=await bill([['cake',2]]),z=await some(u,[[1,1]]);await pay(u,'10.5','kash2');await approveReturn('mina',A,z,[v,'rev1']);o[k]=await n(k,'23514:accept_return_same_person',()=>accept('mina',A,z),'approval');
    await approveReturn('mina',A,z);ok(await refusal(()=>accept('mina',A,z))==='OK','approved again by others: taken back');}
  {const u=await bill([['cake',1]],{shift:SH2}),z=await some(u,[[1,1]]);await approveReturn('mina',A,z,['kash2','rev1']);o.keeper=await n('the holder of the drawer, who did not sell','23514:accept_return_same_person',()=>accept('mina',A,z),'approval');}
  for(const v of ['rev1','rev2'])if((await vote(v,A,id)).request_state==='APPROVED')break;
  const L=q.return_lines[0];for(const [k,x] of [['two instead of one',{...q,return_lines:[{...L,qty:'2'}]}],['thrown away instead of kept',{...q,return_lines:[{...L,disposition:'DISCARD'}]}],['another reason',{...q,reason:'Another'}],['with a paper nobody saw',{...q,evidence_ids:[await paper()]}]])o[k]=await n(k,HELDA,()=>accept('mina',A,x));
  const [ov]=await admin`SELECT d.id FROM pol.review_decision d WHERE d.request_id<>${id} AND d.decision='APPROVE' LIMIT 1`;o.review=await n('another vote named','23514:accept_return_review_mismatch',()=>accept('mina',A,{...q,review_id:ov.id}));
  const [d]=await admin`SELECT id FROM pol.review_decision WHERE request_id=${id} ORDER BY reviewed_at LIMIT 1`;ok(await refusal(()=>accept('mina',A,{...q,review_id:d.id}))==='OK','the approving vote named: taken back');
  o.again=await n('the same once more needs its own approval',HELDA,()=>accept('mina',A,q));
  o.seller=await refusal(async()=>takePart('kash',A,await some(s,[[1,1]])));ok(o.seller==='OK','the seller may take back what they sold, with somebody else\'s approval');
});

await test('PB-09',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',2]]),q=await some(s,[[1,1]]),L=q.return_lines[0],wrong={order_id:s,x:1};
  for(const [k,f,want] of [['unbound',()=>unbound(tx=>tx`SELECT * FROM api.accept_return(${S('mina')},${A.T}::uuid,${tx.json(q)},${key('u')})`),UNBOUND],['no_grant',()=>accept('rina',A,wrong),AUTH],['a_boss_without_a_grant',()=>accept('boss',A,q),AUTH],['a_seller_without_a_grant',()=>accept('kash2',A,q),AUTH],
    ['unknown_sale',()=>accept('mina',A,{...q,order_id:uuid()}),AUTH],['foreign_tenant',()=>accept('other',A,q),AUTH]]){const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want+' (got '+x.out+')');}
  await F.grantAt(A,'nob','AcceptReturn',X.S.scope);await approveReturn('mina',A,q);o.person=await n('who may at the shop but not at the root',AUTH,()=>accept('nob',A,q));
  const cut=(x,k)=>{const z={...x};delete z[k];return z;},w=(...ls)=>({...q,return_lines:ls});
  for(const [k,v,d] of [['no sale',cut(q,'order_id'),'order_id'],['a sale by code',{...q,order_id:'S-1'},'order_id'],['no lines',cut(q,'return_lines'),'return_lines'],['an empty list',w(),'return_lines'],['lines that are not a list',{...q,return_lines:L},'return_lines'],['no reason',cut(q,'reason'),'reason'],['an empty reason',{...q,reason:' \n'},'reason'],
    ['a long reason',{...q,reason:'x'.repeat(4001)},'reason'],['papers by name',{...q,evidence_ids:['x']},'evidence_ids'],['papers said as null',{...q,evidence_ids:null},'evidence_ids'],['a vote by name',{...q,review_id:'x'},'review_id'],['an unknown member',{...q,qty:'1'},'qty'],['a line that is no object',w('x'),'line 1'],
    ...['original_line_id','qty','uom_id','condition','disposition'].map(m=>['a line without '+m,w(L,cut(L,m)),'line 2: '+m]),['qty zero',w({...L,qty:'0'}),'line 1: qty'],['qty below zero',w({...L,qty:'-1'}),'line 1: qty'],['qty a number',w({...L,qty:1}),'line 1: qty'],['another condition',w({...L,condition:'good'}),'line 1: condition'],['an unknown member of a line',w({...L,price:'1'}),'line 1: price']])o[k]=await n(k,INVALID,()=>accept('mina',A,v),d);
  for(const v of [[],'x',null])ok((await refusal(()=>accept('mina',A,v))).startsWith(INVALID),'not an object');o.key=await n('a bad key',INVALID,()=>accept('mina',A,q,'a b'));
  for(const [k,v,m] of [['a serial number',w({...L,serial_ids:[]}),'serial_ids'],['a delivery line',w({...L,original_delivery_line_id:uuid()}),'original_delivery_line_id'],['another place for it',w({...L,disposition:'QUARANTINE'}),'disposition QUARANTINE'],['two papers',{...q,evidence_ids:[uuid(),uuid()]},'evidence_ids (more than one)']])
    o[k]=await n(k,'55000:HELD: RETURN_MEMBER_HELD: AcceptReturn r1 does not carry '+m+'; re-entry the card of that member',()=>accept('mina',A,v));
  const ask=(who,q1)=>as(who,tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S(who)},${A.T}::uuid,${A.R}::uuid,'AcceptReturn',${tx.json(q1)})`.then(r=>r[0]));const b=await ask('mina',{...q,review_id:uuid()});ok(b.amount==='10.5'&&b.currency==='XTS'&&Object.keys(b.request).sort().join()==='order_id,reason,return_lines','what an approval is asked for, without the vote');
  o.asks=[await refusal(()=>ask('rina',q)),await refusal(()=>ask('other',q))];ok(o.asks.every(z=>z===AUTH),'only who may take back asks');
});

await test('PB-10',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',3]]),q=await some(s,[[1,1]]),k=key('p');await approveReturn('mina',A,q);const a=await accept('mina',A,q,k),x=await nw(async()=>{const r=await accept('mina',A,{...q,return_lines:[{...q.return_lines[0],qty:'1.0'}]},k);ok(r.replayed&&r.return_id===a.return_id&&r.amount===a.amount&&r.command_receipt_id===a.command_receipt_id&&String(r.audit_seq)===String(a.audit_seq),'the stored result');});
  ok(x.out==='OK'&&effect(x.changed)===NONE,'a replay writes nothing');o.changed=await n('another reason under the key','23505:idempotency_key_reused_with_different_payload',()=>accept('mina',A,{...q,reason:'other'},k));o.actor=await n('another person under the key','23505:idempotency_key_reused_by_another_actor',()=>accept('kash',A,q,k));
  o.two=[];for(let i=0;i<3;i++){const u=await bill([['cake',1]]),z=await some(u,[[1,1]]);await approveReturn('mina',A,z);await approveReturn('mina',A,{...z,reason:'Synthetic: again'});
    const r=(await Promise.all([refusal(()=>accept('mina',A,z)),refusal(()=>accept('mina',A,{...z,reason:'Synthetic: again'}))])).sort().join();o.two.push(r);ok(r==='23514:return_more_than_sold,OK','the last piece twice at once: once');}
});

await test('PB-11',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',4]]);await part(s,[[1,1]]);ok(await due(s)==='31.5','three of four are owed');o.more=await n('the whole bill, though a part came back','55000:HELD: CUSTOMER_ADVANCE_HELD: more money than is owed is an advance of the customer; re-entry name what is left over in advance_amount, or give back the change and record what stays',()=>pay(s,42),'31.5');
  await pay(s,'31.5');ok(await due(s)==='0','paid');o.paid=await n('once more','23514:cash_tender_nothing_owed',()=>pay(s,1));await part(s,[[1,1]]);ok(await due(s)==='0','never below nothing');
  o.race=[];for(let i=0;i<6;i++){const u=await bill([['cake',2]]),z=await some(u,[[1,1]]);await approveReturn('mina',A,z);const [r,p]=await Promise.all([sleep(i*10).then(()=>refusal(()=>accept('mina',A,z))),refusal(()=>pay(u,21,'kash2').then(()=>undefined))]);o.race.push(r+'/'+p);
    ok(r==='OK'&&(p==='OK'||p.startsWith('55000:HELD: CUSTOMER_ADVANCE_HELD')),'a customer paying at the same moment: paid and owed back, or refused ('+r+'/'+p+')');ok(await due(u)===(p==='OK'?'0':'10.5'),'and the bill is right either way');}
  const it=(await row(s)).open_item_id;o.hand=await refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const [t]=await tx`SELECT id, occurrence_id FROM pay.tender WHERE tenant_id=${A.T} AND direction='INFLOW' LIMIT 1`;
    await tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id) VALUES (${uuid()},${A.T},1,now(),now(),${it},${t.occurrence_id},'pay.allocation:x',1,NULL,${t.id})`;}));ok(o.hand==='23514:open_item_over_allocated','no writer puts money on goods that came back ('+o.hand+')');
});

await test('PB-12',async(o,ok)=>{
  const n=no(ok),out=(q,who='kash')=>refund(who,A,q),s=await bill([['cake',4]]),t=await pay(s,42),r=(await part(s,[[1,1]])).return_id;
  for(const v of ['10.49','10.51','42'])o[v]=await n(v,'23514:cash_refund_amount_mismatch',()=>out(give(r,t,v)),'10.5');const c0=+await F.balance(X.a.CASH);let g;const x=await nw(async()=>{g=await out(give(r,t,'10.5'));});o.changed=effect(x.changed);
  ok(o.changed==='tender:1,open_item_allocation:1,journal:1,journal_line:2,command_receipt:1,occurrence:1,audit_record:1'&&+await F.balance(X.a.CASH)===c0-10.5,'one of each, out of the drawer');const [z]=await admin`SELECT return_id=${r} r, direction d, trim_scale(amount)::text a FROM pay.tender WHERE id=${g.result_id}`;ok(z.r&&z.d==='OUTFLOW'&&z.a==='10.5','the money names the return');
  o.twice=await n('twice','23514:cash_refund_nothing_owed',()=>out(give(r,t,'10.5')));const r2=(await part(s,[[1,2]])).return_id;o.cross=await n('the first return again, now that more is owed','23514:cash_refund_nothing_owed',()=>out(give(r,t,'21')));
  await out(give(r2,t,'21'));const r3=(await part(s,[[1,1]])).return_id;await out(give(r3,t,'10.5'));ok(await due(s)==='0','every piece back, every coin back');o.empty=await n('a payment that is all given back','23505:cash_refund_already_given',()=>out(give(r3,t,'10.5')));
  // half paid: the bill goes down first
  const h=await bill([['cake',4]]),a=await pay(h,'15'),b=await pay(h,'12','kash2'),p1=(await part(h,[[1,1]])).return_id;o.nothing=await n('27 paid of 42, 31.50 still to pay','23514:cash_refund_nothing_owed',()=>out(give(p1,a,'10.5')));
  const p2=(await part(h,[[1,2]])).return_id;o.share=await n('27 paid, 10.50 kept: 16.50 is owed back, 15 of it out of this payment','23514:cash_refund_amount_mismatch',()=>out(give(p2,a,'16.5')),'15');
  await out(give(p2,a,'15'));o.rest=await n('1.50 is left','23514:cash_refund_amount_mismatch',()=>out(give(p2,b,'12')),'1.5');await out(give(p2,b,'1.5'));ok(await due(h)==='0','the goods they keep are paid');o.done=await n('nothing is left','23514:cash_refund_nothing_owed',()=>out(give(p1,b,'10.5')));
  const other=await bill([['cake',1]]),ot=await pay(other,'10.5');o.payment=await n('a payment of another sale','23514:cash_refund_payment_not_of_this_sale',()=>out(give(p1,ot,'10.5')));o.unknown=await n('no such return','23503:cash_refund_unknown',()=>out(give(uuid(),a,'1')));
  o.race=[];for(let i=0;i<3;i++){const u=await bill([['cake',2]]),ut=await pay(u,21),ur=(await part(u,[[1,1]])).return_id,q=(await Promise.all([refusal(()=>out(give(ur,ut,'10.5'))),refusal(()=>out(give(ur,ut,'10.5',{cash_shift_id:SH2}),'kash2'))])).sort().join();o.race.push(q);ok(q==='23514:cash_refund_nothing_owed,OK','two drawers at once: given back once');}
});

await test('PB-13',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',2]]),t=await pay(s,21),r=(await part(s,[[1,1]],['rev1','kash2'])).return_id,[z]=await admin`SELECT approver_id a, returned_at t FROM com.return_case WHERE id=${r}`;ok(z.a===P.kash2,'approved last by the keeper of the other drawer');
  o.actor=await n('the approver at the drawer','23514:cash_refund_same_person',()=>refund('kash2',A,give(r,t,'10.5',{cash_shift_id:SH2})),'actor');await X.set({cash_only_into_own_drawer:false});
  o.keeper=await n('the approver\'s drawer','23514:cash_refund_same_person',()=>refund('rina',A,give(r,t,'10.5',{cash_shift_id:SH2})),'custodian');await X.set({cash_only_into_own_drawer:true});
  o.before=await n('before it came back','23514:cash_refund_before_cancellation',()=>refund('kash',A,give(r,t,'10.5',{actual_at:new Date(z.t.getTime()-1).toISOString()})));await refund('kash',A,give(r,t,'10.5'));
});

await test('PB-14',async(o,ok)=>{
  const s=await bill([['cake',2]]),t=await pay(s,21),r=(await part(s,[[1,1]])).return_id,[z]=await admin`SELECT * FROM com.return_case WHERE id=${r}`,[l]=await admin`SELECT * FROM com.return_line WHERE parent_id=${r}`;
  for(const q of ['com.return_case','com.return_line']){const id=q==='com.return_case'?z.id:l.id;o[q]=[await refusal(()=>admin.unsafe(`UPDATE ${q} SET net_amount=0 WHERE id='${id}'`)),await refusal(()=>admin.unsafe(`DELETE FROM ${q} WHERE id='${id}'`)),await refusal(()=>admin.unsafe(`INSERT INTO ${q} SELECT * FROM ${q} WHERE id='${id}'`))];
    ok(o[q][0]!=='OK'&&o[q][1]!=='OK'&&o[q][2]==='55000:HELD: '+q+' is produced only by its B05 command (D-30)',q+': append-only, no other producer ('+o[q].join()+')');}
  const [g]=await admin`SELECT prosrc s FROM pg_proc WHERE oid='com.guard_com_producer()'::regprocedure`,open=/current_setting\('([^']+)'/.exec(g.s)?.[1];o.open=open??'owner';
  const line2=over=>refusal(()=>F.inside(A.T,async tx=>{const v={...l,id:uuid(),line_no:'2',...over};await tx`INSERT INTO com.return_line ${tx(v)}`;throw new Error('fine');}));
  o.fits=await line2({});ok(o.fits.includes('fine'),'one more fits by hand inside the producer role (got '+o.fits+')');o.over=await line2({qty:'2'});ok(o.over.includes('return_more_than_sold'),'two more do not');
  o.sale=await line2({original_line_id:(await line(await bill([['cake',1]]))).id});ok(o.sale.includes('return_line_of_another_sale'),'nor a line of another sale');o.unit=await line2({uom_id:box});ok(o.unit.includes('return_unit_mismatch'),'nor another unit');
  const [al]=await admin`SELECT id FROM fin.open_item_allocation WHERE tender_id=${t}`,raw=over=>refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const v={id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),occurrence_id:await F.occurrence(A,'pay.tender'),tender_slot:'pay.tender',amount:'10.5',currency:'XTS',kind:'MANUAL_CASH',party_id:RAHIM,
    direction:'OUTFLOW',actual_at:new Date(),evidence_id:null,cash_shift_id:SH,actor_id:P.kash,approver_id:z.approver_id,basis_digest:'0'.repeat(64),refund_of_allocation_id:al.id,return_id:r,...over};await tx`INSERT INTO pay.tender ${tx(v)}`;throw new Error('fine');}));
  for(const [k,v,want] of [['owed',{},'fine'],['more than is owed',{amount:'10.51'},'tender_refund_mismatch'],['another approver',{approver_id:P.boss},'tender_refund_mismatch'],['no return named',{return_id:null},'tender_refund_mismatch'],['before the return',{actual_at:new Date(z.returned_at.getTime()-1)},'tender_refund_mismatch'],['no payment named',{refund_of_allocation_id:null},'tender']]){const q=o[k]=await raw(v);ok(q.includes(want),k+': '+want+' (got '+q+')');}
  const seen=await F.inside(B.T,tx=>tx`SELECT (SELECT count(*) FROM com.return_case)::int+(SELECT count(*) FROM com.return_line)::int n`);ok(seen[0].n===0,'the other tenant sees none of it');await refund('kash',A,give(r,t,'10.5'));
});

await test('PB-15',async(o,ok)=>{
  const s=await bill([['avg',4]]);await X.stock(I.avg,pcs,6,120);const m=await moved(()=>part(s,[[1,2]]));o.back=m.by;ok(m.by.INVENTORY==='20'&&m.by.COST_OF_GOODS==='-20','sold at 10, back at 10, though the average is 15 by now');
  const k=await moved(()=>bill([['avg',14]]));o.next=k.by;ok(k.by.INVENTORY==='-200','14 pieces for 60 and 120 and 20: all of it goes out');
});

await test('PB-16',async(o,ok)=>{
  const n=no(ok),s=await bill([['cake',2]]),q=await some(s,[[1,1]]);await approveReturn('mina',A,q);const [f]=await admin`SELECT id, starts_on::text s, ends_on::text e FROM fin.fiscal_period WHERE tenant_id=${A.T} AND entity_id=${X.E.E} AND (now() AT TIME ZONE 'UTC')::date BETWEEN starts_on AND ends_on`;
  const move=(a,b)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET starts_on=${a}::date, ends_on=${b}::date WHERE id=${f.id}`;});
  await move('2001-01-01','2001-01-31');try{const x=await nw(()=>accept('mina',A,q));o.closed=x.out;ok(x.out==='23514:journal_no_period_for_posted_at'&&effect(x.changed)===NONE,'no open period (got '+x.out+')');}finally{await move(f.s,f.e);}
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');let x;try{x=await nw(()=>accept('mina',A,q));}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}o.marker=x.out;ok(x.out!=='OK'&&effect(x.changed)===NONE,'the marker is not live: nothing written');
  ok(await refusal(()=>accept('mina',A,q))==='OK','with both back: the same request is carried out');
  const y=await F.outOfForce(A,'AcceptReturn',async()=>{const u=await some(s,[[1,1]]);return refusal(()=>takePart('mina',A,u));});o.ended=y.out;ok(y.ended&&y.out!=='OK','its approval setting has ended: nothing comes back ('+y.out+')');
});

await test('PB-17',async(o,ok)=>{
  const [t]=await admin`SELECT trim_scale(sum(o.net_amount))::text net, trim_scale(sum(o.gross_amount))::text gross, trim_scale(sum(o.discount_amount))::text disc FROM com.customer_order o WHERE o.tenant_id=${A.T} AND NOT EXISTS (SELECT FROM com.order_cancellation c WHERE c.order_id=o.id)`;
  const [r]=await admin`SELECT trim_scale(sum(net_amount))::text net, trim_scale(sum(gross_amount))::text gross, trim_scale(sum(cost_amount) FILTER (WHERE disposition='DISCARD'))::text waste FROM com.return_line WHERE tenant_id=${A.T}`,[c]=await admin`SELECT trim_scale(sum(net_amount))::text net, trim_scale(sum(gross_amount))::text gross FROM com.return_case WHERE tenant_id=${A.T}`;
  const [m]=await admin`SELECT trim_scale(sum(CASE direction WHEN 'INFLOW' THEN amount ELSE -amount END))::text cash FROM pay.tender WHERE tenant_id=${A.T}`,b=Object.fromEntries(await Promise.all(ACC.map(async k=>[k,+await F.balance(X.a[k])]))),same=(x,y)=>x.toFixed(6)===y.toFixed(6);o.sum={sold:t,back:r,m,b};
  ok(c.net===r.net&&c.gross===r.gross,'a return is the sum of its lines');ok(same(-b.SALES_REVENUE,+t.gross-r.gross)&&same(b.SALES_DISCOUNT,+t.disc-(r.gross-r.net)),'income and discount of the goods the customers kept');
  ok(same(b.CASH,+m.cash)&&same(b.CUSTOMER_RECEIVABLE,+t.net-r.net-m.cash),'the receivable is the bills less the returns less the money');ok(same(+await F.balance(WASTE),+r.waste),'waste is what was thrown away');
  const [g]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN c.base_value ELSE -c.base_value END))::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) WHERE m.tenant_id=${A.T}`;ok(+g.v===b.INVENTORY,'the goods are worth what the ledger says');
  const at=[+(await F.position(A,SH)).expected,+(await F.position(A,SH2)).expected];ok(same(at[0]+at[1]-200,b.CASH),'the drawers hold the cash');
});

await test('PB-18',async(o,ok)=>{
  for(const s of ['api.ui_sales_counter(text,uuid,uuid,uuid,uuid,text)','api.ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)','api.ui_sale(text,uuid,uuid,uuid)','api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)']){const f=await F.fn(s);ok(f.def&&f.owner==='c10_definer'&&f.cfg.includes('search_path=pg_catalog, pg_temp')&&f.app&&!f.pub,s+': definer-owned, pinned search_path');}
  const report=(who,T,scope)=>as(who,tx=>tx`SELECT api.ui_sales_report(${S(who)},${T}::uuid,${scope}::uuid,${X.B.id}::uuid,NULL::uuid,'daily_sales',NULL::timestamptz,0,NULL::text) r`).then(r=>r[0].r),sale=(who,T,scope,id)=>as(who,tx=>tx`SELECT api.ui_sale(${S(who)},${T}::uuid,${scope}::uuid,${id}::uuid) r`).then(r=>r[0].r);
  const rows=(await report('boss',A.T,X.B.scope)).rows,sum=k=>rows.reduce((n,r)=>n+Math.round(+r[k]*10000),0)/10000;o.day=rows;const [c]=await admin`SELECT count(*)::int n FROM com.return_case WHERE tenant_id=${A.T}`,[v]=await admin`SELECT trim_scale(sum(v))::text v FROM (SELECT net_amount v FROM com.return_case WHERE tenant_id=${A.T} UNION ALL SELECT amount FROM com.order_cancellation WHERE tenant_id=${A.T}) z`;
  ok(sum('back_parts')===c.n&&sum('back_net')===+v.v&&(sum('owed')-sum('to_give_back')).toFixed(4)===(+await F.balance(X.a.CUSTOMER_RECEIVABLE)).toFixed(4),'what came back is what was taken back; owed less what is still to give back is the balance of the ledger');
  const [z]=await admin`SELECT order_id FROM com.return_case WHERE tenant_id=${A.T} LIMIT 1`;ok((await sale('mina',A.T,X.S.scope,z.order_id)).returns.length>0,'the voucher says it');
  o.foreign=[await refusal(()=>report('other',B.T,B.R)),await refusal(()=>report('other',A.T,X.B.scope)),await refusal(()=>sale('other',B.T,B.R,z.order_id))];ok(o.foreign.every(x=>/^42501/.test(x)),'another tenant reads nothing, by its own place or by this one');
});

await F.integrity({'B5-8-INT-01':['PB-02','PB-17'],'B5-8-INT-02':['PB-10'],'B5-8-INT-03':['PB-14'],'B5-8-INT-04':['PB-16'],'B5-8-INT-05':['PB-02','PB-14'],'B5-8-INT-06':['PB-02','PB-16'],'B5-8-INT-07':['PB-05','PB-06'],'B5-8-INT-10':['PB-01','PB-14'],'B5-8-INT-11':['PB-09'],
  'B5-8-INT-12':['PB-02','PB-10'],'B5-8-INT-13':['PB-16'],'B5-8-INT-14':['PB-04','PB-15'],'B5-8-INT-15':['PB-16'],'B5-8-INT-16':['PB-18'],'B5-8-INT-17':['PB-18'],'B5-8-INT-18':['PB-17','PB-18']});
await finish('b05_part_return_postgres');
