// CancelOrder, a whole counter sale is taken back (migration 179 PLACEHOLDER; Master C-268; H-20.3, H-21.2, H-21.34), receipt key b05_sale_return_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Bills are made by CommitOrder (176), money by RecordCashTender
// (177), the drawers by the private shift engine of 150.
//   SR-01  structure: the command, the private helpers, K-1 and K-5, the table, the second line on a bill.
//   SR-02  an unpaid sale with a discount and two lots: goods, cost, income, discount and bill go back, each by link; the sale stays as it was sold.
//   SR-03  a paid sale and one paid in part: no money moves; what was paid is told; the bill owes nothing and takes nothing any more.
//   SR-04  a free sale.
//   SR-05  the approval: none, asked only, of another reason, of another paper, of another sale, by the seller, by who took the money, by the drawer's holder.
//   SR-06  who may: authorization before field refusal; every malformed request, with the member in DETAIL; a paper that is not there.
//   SR-07  replay, changed payload, another actor; twice at once; a customer paying at the same moment.
//   SR-08  the moving average, a worked example: goods come back at the cost they left with, after the average has moved.
//   SR-09  walls: append-only, no other producer, no new money on the bill by any writer, tenant isolation, the goods' movement cannot be reversed twice.
//   SR-10  the walk-in customer: a sale taken back does not stop the next one.
//   SR-11  what is asked: only by who may take back; not for a sale that is taken back already.
//   SR-12  without an open period nothing is written.
//   SR-13  at the end the books agree with the sales that stand, account by account, and nothing is owed on a sale taken back.
//   SR-14  without the live synthetic marker nothing is written.
//   SR-15  the reads: definer-owned, nothing for another tenant, and their totals are those of the ledger.
//   B5-7-INT-*  the items of H-21.5 this card owes, each with the cases that prove it.
// Usage: node tests/b05-sale-return-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05sr',['boss','mina','kash','kash2','nob','rina','other']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05sr');
const WRITES=['com.order_cancellation','com.customer_order','fin.cost_layer','fin.journal','fin.journal_line','fin.open_item','fin.open_item_allocation','inv.movement','ops.command_receipt','ops.occurrence','aud.audit_record','pay.tender'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='',INVALID='23514:cancel_order_request_invalid',HELDA='C1E01:enforcement_held:APPROVAL_INVALID';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','nob','rina'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),back:await H.routePolicy(o.a,'CancelOrder')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId,POLB=worlds.extra.back.policyVersionId,{sell,tender,cancel,askReturn,vote,approveReturn,takeBack}=F;

await test('SR-01',async(o,ok)=>{
  ok(F.isPublic(await F.fn('api.cancel_order(text,uuid,jsonb,text)')),'definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const s of ['api._cancel_order_request(jsonb)','api._cancel_order_plan(uuid,jsonb)','api._order_unpaid(uuid,uuid)'])ok(F.isPrivate(await F.fn(s)),s+': private');
  for(const s of ['fin.open_item_taken_back(uuid,uuid)','fin.check_open_item_not_taken_back()']){const f=await F.fn(s);ok(!f.def&&!f.pub&&!f.app&&!f.reader,s+': no way in from outside');}
  const k=o.k1=await F.k1('CancelOrder');ok(k.s==='SUPPORTED'&&k.sk==='MONETARY'&&k.h==='cancel_order'&&!k.f&&k.k5==='MANDATORY:{cancel_order}','K-1 SUPPORTED MONETARY, no default grant, K-5');
  const x=o.table=await F.table('com.order_cancellation',['check_return_in_time:O','check_return_slip_no:O','check_sale_comes_back_one_way:O']);ok(x.good&&x.fks===10,'row security, guards, policies, indexes');
  o.trg=(await admin`SELECT tgenabled e, tgrelid::regclass::text t FROM pg_trigger WHERE tgname='guard_open_item_not_taken_back'`)[0];ok(o.trg.e==='O'&&o.trg.t==='fin.open_item_allocation','the second line');
});

await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const X of [A,B])for(const a of ['CreateSite','CreateLocation'])await X.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);
for(const k of ['mina','kash'])await A.grant(k,'CancelOrder');for(const k of ['kash','kash2'])await A.grant(k,'ReviewAction');   // the wrong people may vote too: it must not count
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL});
const I={};for(const k of ['cake','milk','avg'])I[k]=await F.item('boss',A,'Synthetic '+k,pcs);
for(const k of Object.keys(I))await F.profile('boss',A,X.B,I[k],pcs,k==='milk'?{tracking_mode:'LOT',expiry_required:true}:{});await sleep(400);
const day=n=>new Date(Date.now()+6*3600e3+n*864e5).toISOString().slice(0,10),LT={soon:await F.lot(A,I.milk,'M-soon',day(1)),late:await F.lot(A,I.milk,'M-late',day(9))};
await X.stock(I.cake,pcs,1000,5000);await X.stock(I.milk,pcs,3,30,{lot_id:LT.soon});await X.stock(I.milk,pcs,20,240,{lot_id:LT.late});await X.stock(I.avg,pcs,10,100);
await X.publish([[I.cake,pcs,'10.50'],[I.milk,pcs,'60'],[I.avg,pcs,'25']]);await X.set({max_discount_percent:'100',customer_credit_allowed:true});
for(const k of ['kash','kash2'])for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,k,a,X.S.scope);for(const k of ['mina','kash'])await F.grantAt(A,k,'CancelOrder',X.S.scope);   // the right at the shop and at the root (K-157)
const SH=await F.openShift(A,X.S,'kash',X.a.CASH),SH2=await F.openShift(A,X.S,'kash2',X.a.CASH),RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');
const bill=(ls,{who='kash',shift=SH,...over}={})=>sell(who,A,X.order(shift,ls.map(([i,q,p])=>[I[i],pcs,String(q),...(p===undefined?[]:[p])]),{customer_id:RAHIM,...over}));
const pay=(order_id,amount,who='kash')=>tender(who,A,{cash_shift_id:who==='kash'?SH:SH2,amount:String(amount),currency:'XTS',order_id});
const row=id=>admin`SELECT * FROM com.customer_order WHERE id=${id}`.then(r=>r[0]),back=id=>admin`SELECT * FROM com.order_cancellation WHERE order_id=${id}`.then(r=>r[0]),due=async id=>F.owed(A,(await row(id)).open_item_id);
const ACC=['CASH','INVENTORY','CUSTOMER_RECEIVABLE','SALES_REVENUE','SALES_DISCOUNT','COST_OF_GOODS'],books=async()=>(await Promise.all(ACC.map(k=>F.balance(X.a[k])))).join('|');
const paper=async(Y=A)=>(await H.seedEvidence(Y.T,Y.R,Y.vf,{key:'paper-'+uuid().slice(0,8),body:JSON.stringify({synthetic_return:uuid()})})).artifact;
const PAPER=await paper(),FOREIGN=await paper(B);
const why=(order_id,over={})=>({order_id,reason:'Synthetic: rung up by mistake',...over});
const lots=()=>admin`SELECT coalesce(a.lot_id::text,'-') l, trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END))::text q FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) WHERE a.item_id=${I.milk} GROUP BY 1 ORDER BY 1`.then(r=>JSON.stringify(r));
const no=ok=>async(label,want,f,detail)=>{const x=await nw(f),d=await withDetail(f),w=want+(detail===undefined?'':' ['+detail+']');ok(d===w&&effect(x.changed)===NONE,label+': '+w+(d===w?'':' (got '+d+' '+effect(x.changed)+')'));return d;};

await test('SR-02',async(o,ok)=>{
  const b0=await books(),l0=await lots(),c0=await F.onHand(I.cake,X.L),s=await bill([['cake',4,'9'],['milk',5]]),before=JSON.stringify(await row(s.order_id));
  ok(await books()!==b0&&await lots()!==l0,'the sale moved goods and books');const q=why(s.order_id,{evidence_id:await paper()});await approveReturn('mina',A,q);
  let r;const x=await nw(async()=>{r=await cancel('mina',A,q);});o.out=x.out;o.changed=effect(x.changed);
  ok(x.out==='OK'&&o.changed==='order_cancellation:1,cost_layer:3,journal:4,journal_line:9,movement:3,command_receipt:1,occurrence:1,audit_record:1','three movements (one per lot), their journals and the income journal, one of the rest; no money');
  ok(r.amount==='336'&&r.paid_amount==='0'&&r.order_id===s.order_id&&!r.replayed,'36 and 300, nothing paid');
  o.books=[b0,await books()];ok(o.books[0]===o.books[1]&&await lots()===l0&&await F.onHand(I.cake,X.L)===c0,'every account and every lot stands where it stood');
  ok(await due(s.order_id)==='0'&&JSON.stringify(await row(s.order_id))===before,'nothing owed; the sale stays as it was sold');
  const m=await admin`SELECT m.original_movement_id IS NOT NULL AND m.to_account_id=p.from_account_id AND m.qty=p.qty AND c.base_value=d.base_value AS mirror FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.movement p ON p.id=m.original_movement_id JOIN fin.cost_layer d ON d.movement_id=p.id
    JOIN com.order_cancellation z ON z.occurrence_id=m.occurrence_id WHERE z.id=${r.cancellation_id}`;ok(m.length===3&&m.every(z=>z.mirror),'each movement by link, to the same place, at its own value');
  const z=await back(s.order_id);const [j]=await admin`SELECT original_journal_id=${(await row(s.order_id)).journal_id} l, policy_version_id=${POLB} p, effect_slot e FROM fin.journal WHERE id=${z.journal_id}`;ok(j.l&&j.p&&j.e==='com.sale_cancelled','the income journal by link');
  ok(z.cancelled_by===P.mina&&z.approver_id===P.rev2&&z.reason===q.reason&&z.evidence_id===q.evidence_id&&z.currency==='XTS','who, why, who approved');
  const [c]=await admin`SELECT result_projection p, scope_id=${X.S.scope} s FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;o.p=c.p;
  ok(c.s&&Object.keys(c.p).sort().join()==='effect_refs,evidence_ids,state,subject_ref'&&c.p.subject_ref===s.order_id&&c.p.state==='CANCELLED'&&c.p.evidence_ids.join()===q.evidence_id&&c.p.effect_refs.length===5&&c.p.effect_refs[0]===r.cancellation_id&&c.p.effect_refs.every(e=>/^[0-9a-f-]{36}$/.test(e)),'the result of C-268');
});

await test('SR-03',async(o,ok)=>{
  const n=no(ok),a=await bill([['cake',2]]),b=await bill([['cake',2]]);await pay(a.order_id,21);await pay(b.order_id,'5.25','kash2');const cash=await F.balance(X.a.CASH),ps=JSON.stringify([await F.position(A,SH),await F.position(A,SH2)]);
  const ra=await takeBack('mina',A,why(a.order_id)),rb=await takeBack('mina',A,why(b.order_id));o.paid=[ra.paid_amount,rb.paid_amount];ok(o.paid.join()==='21,5.25','what the customer had paid is told');
  ok(await F.balance(X.a.CASH)===cash&&JSON.stringify([await F.position(A,SH),await F.position(A,SH2)])===ps,'no drawer moved');ok(await due(a.order_id)==='0'&&await due(b.order_id)==='0','nothing to pay on either');
  o.pay=await n('money for a sale taken back','23514:cash_tender_nothing_owed',()=>pay(b.order_id,1));
});

await test('SR-04',async(o,ok)=>{
  const c0=await F.onHand(I.cake,X.L),b0=await books(),s=await bill([['cake',3,'0']]),r=await takeBack('mina',A,why(s.order_id));ok(r.amount==='0'&&r.paid_amount==='0'&&await F.onHand(I.cake,X.L)===c0&&await books()===b0,'a sale given away comes back too');
});

await test('SR-05',async(o,ok)=>{
  const n=no(ok),s=(await bill([['cake',1]])).order_id,t=(await bill([['cake',1]])).order_id,q=why(s);await pay(s,'10.5','kash2');
  o.none=await n('no approval',HELDA,()=>cancel('mina',A,q));const id=await askReturn('mina',A,q);o.asked=await n('asked, not yet approved',HELDA,()=>cancel('mina',A,q));
  o.own=await refusal(()=>vote('mina',A,id));ok(o.own!=='OK','who asks does not vote');
  for(const [k,v] of [['the seller and holder of the drawer','kash'],['who took the money','kash2']]){const u=(await bill([['cake',1]])).order_id,z=why(u);await pay(u,'10.5','kash2');await approveReturn('mina',A,z,[v,'rev1']);o[k]=await n(k,'23514:cancel_order_same_person',()=>cancel('mina',A,z),'approval');
    await approveReturn('mina',A,z);ok(await refusal(()=>cancel('mina',A,z))==='OK','approved again by others: taken back');}
  // sold into the drawer of somebody else and not paid: the seller and the keeper of the drawer are two people here, and neither may approve
  for(const [k,v] of [['the seller, into another\'s drawer','kash'],['the holder of the drawer, who did not sell','kash2']]){const u=(await bill([['cake',1]],{shift:SH2})).order_id,z=why(u);await approveReturn('mina',A,z,[v,'rev1']);
    o[k]=await n(k,'23514:cancel_order_same_person',()=>cancel('mina',A,z),'approval');await approveReturn('mina',A,z);ok(await refusal(()=>cancel('mina',A,z))==='OK','approved again by others: taken back');}
  for(const v of ['rev1','rev2'])if((await vote(v,A,id)).request_state==='APPROVED')break;
  o.reason=await n('another reason',HELDA,()=>cancel('mina',A,{...q,reason:'Another one'}));o.paper=await n('with a paper nobody saw',HELDA,()=>cancel('mina',A,{...q,evidence_id:PAPER}));
  o.sale=await n('another sale',HELDA,()=>cancel('mina',A,why(t)));await F.grantAt(A,'nob','CancelOrder',X.S.scope);
  o.person=await n('another person, who may at the shop but not at the workspace\'s root',AUTH,()=>cancel('nob',A,q));
  const [ov]=await admin`SELECT d.id FROM pol.review_decision d WHERE d.request_id<>${id} AND d.decision='APPROVE' LIMIT 1`;o.review=await n('another vote named','23514:cancel_order_review_mismatch',()=>cancel('mina',A,{...q,review_id:ov.id}));
  const [d]=await admin`SELECT id FROM pol.review_decision WHERE request_id=${id} ORDER BY reviewed_at LIMIT 1`;await pay(t,'10.5');
  o.right=await refusal(()=>cancel('mina',A,{...q,review_id:d.id}));ok(o.right==='OK','the approving vote named: taken back');
  o.seller=await refusal(()=>takeBack('kash',A,why(t)));ok(o.seller==='OK','the seller may take back what they sold, with somebody else\'s approval');
});

await test('SR-06',async(o,ok)=>{
  const n=no(ok),s=(await bill([['cake',1]])).order_id,q=why(s),wrong={order_id:s,x:1};
  for(const [k,f,want] of [['unbound',()=>unbound(tx=>tx`SELECT * FROM api.cancel_order(${S('mina')},${A.T}::uuid,${tx.json(q)},${key('u')})`),UNBOUND],['no_grant',()=>cancel('rina',A,wrong),AUTH],['a_boss_without_a_grant',()=>cancel('boss',A,q),AUTH],['a_seller_without_a_grant',()=>cancel('kash2',A,q),AUTH],
    ['unknown_sale',()=>cancel('mina',A,why(uuid())),AUTH],['foreign_tenant',()=>cancel('other',A,q),AUTH]]){const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want+' (got '+x.out+')');}
  for(const [k,v,d] of [['no sale',{reason:'x'},'order_id'],['a sale by code',{order_id:'S-1',reason:'x'},'order_id'],['no reason',{order_id:s},'reason'],['an empty reason',why(s,{reason:' \n'}),'reason'],['a reason that is a number',why(s,{reason:5}),'reason'],['a long reason',why(s,{reason:'x'.repeat(4001)}),'reason'],
    ['a paper by name',why(s,{evidence_id:'x'}),'evidence_id'],['no paper said as null',why(s,{evidence_id:null}),'evidence_id'],['a vote by name',why(s,{review_id:'x'}),'review_id'],['an unknown member',why(s,{qty:'1'}),'qty']])o[k]=await n(k,INVALID,()=>cancel('mina',A,v),d);
  for(const v of [[],'x',null])ok((await refusal(()=>cancel('mina',A,v))).startsWith(INVALID),'not an object');o.key=await n('a bad key',INVALID,()=>cancel('mina',A,q,'a b'));
  o.paper=await n('a paper that is not there','23503:cancel_order_evidence_unknown',()=>cancel('mina',A,why(s,{evidence_id:uuid()})));o.foreign=await n('another tenant\'s paper','23503:cancel_order_evidence_unknown',()=>cancel('mina',A,why(s,{evidence_id:FOREIGN})));
  await pay(s,'10.5');
});

await test('SR-07',async(o,ok)=>{
  const n=no(ok),s=(await bill([['cake',1]])).order_id,q=why(s),k=key('c');await approveReturn('mina',A,q);const a=await cancel('mina',A,q,k),x=await nw(async()=>{const r=await cancel('mina',A,{reason:q.reason,order_id:s},k);ok(r.replayed&&r.cancellation_id===a.cancellation_id&&r.command_receipt_id===a.command_receipt_id&&String(r.audit_seq)===String(a.audit_seq),'the stored result');});
  ok(x.out==='OK'&&effect(x.changed)===NONE,'a replay writes nothing');o.changed=await n('another reason under the key','23505:idempotency_key_reused_with_different_payload',()=>cancel('mina',A,{...q,reason:'other'},k));o.actor=await n('another person under the key','23505:idempotency_key_reused_by_another_actor',()=>cancel('kash',A,q,k));
  o.again=await n('a new key','23505:order_already_cancelled',()=>cancel('mina',A,q));
  const t=(await bill([['cake',1]])).order_id,z=why(t);await approveReturn('mina',A,z);o.two=(await Promise.all([1,2].map(()=>refusal(()=>cancel('mina',A,z))))).sort();ok(o.two.join()==='23505:order_already_cancelled,OK','twice at once: once');
  o.race=[];for(let i=0;i<6;i++){const u=(await bill([['cake',1]])).order_id,y=why(u);await approveReturn('mina',A,y);const [c,p]=await Promise.all([sleep(i*12).then(()=>cancel('mina',A,y)).then(r=>r.paid_amount,fmt),refusal(()=>pay(u,'10.5','kash2'))]);o.race.push(c+'/'+p);
    ok((c==='10.5'&&p==='OK')||(c==='0'&&p==='23514:cash_tender_nothing_owed'),'a customer paying at the same moment: paid and owed back, or not taken ('+c+'/'+p+')');}
});

await test('SR-08',async(o,ok)=>{
  const inv=()=>F.balance(X.a.INVENTORY),v=async f=>{const a=+await inv();await f();return (+await inv()-a).toFixed(2);};
  let s;o.out=await v(async()=>{s=await bill([['avg',4]]);});await X.stock(I.avg,pcs,6,120);const q=why(s.order_id);await approveReturn('mina',A,q);o.back=await v(()=>cancel('mina',A,q));
  ok(o.out==='-40.00'&&o.back==='40.00','four went out at 10 and come back at 10, though the average is 15 by now');
  o.next=await v(()=>bill([['avg',8]]));ok(o.next==='-110.00','then 16 pieces are worth 220: eight go out for 110');
});

await test('SR-09',async(o,ok)=>{
  const s=(await bill([['cake',1]])).order_id,r=await takeBack('mina',A,why(s)),z=await back(s),it=(await row(s)).open_item_id;
  o.edit=await refusal(()=>admin`UPDATE com.order_cancellation SET reason='x' WHERE id=${z.id}`);o.del=await refusal(()=>admin`DELETE FROM com.order_cancellation WHERE id=${z.id}`);ok(o.edit!=='OK'&&o.del!=='OK','append-only');
  o.hand=await refusal(()=>admin`INSERT INTO com.order_cancellation SELECT * FROM com.order_cancellation WHERE id=${z.id}`);ok(o.hand==='55000:HELD: com.order_cancellation is produced only by its B05 command (D-30)','no other producer');
  o.money=await refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const [t]=await tx`SELECT id, occurrence_id FROM pay.tender WHERE tenant_id=${A.T} LIMIT 1`;
    await tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id) VALUES (${uuid()},${A.T},1,now(),now(),${it},${t.occurrence_id},'pay.allocation:x',1,NULL,${t.id})`;}));ok(o.money==='23514:open_item_allocation_taken_back','no writer puts money on it');
  const mv=(await admin`SELECT id FROM inv.movement WHERE occurrence_id=${(await row(s)).occurrence_id}`)[0].id,oc=await F.occurrence(A,'inv.movement_reversal');
  o.twice=await refusal(()=>admin`SELECT api._post_stock_movement(${A.T}::uuid,${oc}::uuid,'reversal',${POL}::uuid,now(),NULL::jsonb,${mv}::uuid)`);ok(o.twice==='23505:stock_movement_already_reversed','the goods come back once');
  const seen=await F.inside(B.T,tx=>tx`SELECT count(*)::int n FROM com.order_cancellation`);ok(seen[0].n===0,'the other tenant sees none of it');
});

await test('SR-10',async(o,ok)=>{
  const s=await bill([['cake',1]],{customer_id:X.walkIn});o.stop=await refusal(()=>bill([['cake',1]],{customer_id:X.walkIn}));ok(o.stop==='23514:sale_unpaid_before_next','unpaid: no next sale');
  await takeBack('mina',A,why(s.order_id));const t=await bill([['cake',1]],{customer_id:X.walkIn});ok(!!t.order_id,'taken back: the next customer is served');await pay(t.order_id,'10.5');
});

await test('SR-11',async(o,ok)=>{
  const s=(await bill([['cake',1]])).order_id,ask=(who,X,q)=>as(who,tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S(who)},${X.T}::uuid,${X.R}::uuid,'CancelOrder',${tx.json(q)})`.then(r=>r[0]));
  const b=await ask('mina',A,why(s,{review_id:uuid()}));ok(b.amount==='10.5'&&b.currency==='XTS'&&JSON.stringify(Object.keys(b.request).sort())==='["order_id","reason"]','the amount and what is asked, without the vote');
  o.nob=await refusal(()=>ask('nob',A,why(s)));o.other=await refusal(()=>ask('other',A,why(s)));ok(o.nob===AUTH&&o.other===AUTH,'only who may take back');o.unknown=await refusal(()=>ask('mina',A,why(uuid())));ok(o.unknown==='23503:cancel_order_unknown','an unknown sale');
  o.bad=await withDetail(()=>ask('mina',A,{order_id:s}));ok(o.bad===INVALID+' [reason]','a request without a reason');await takeBack('mina',A,why(s));o.done=await refusal(()=>ask('mina',A,why(s)));ok(o.done==='23505:order_already_cancelled','nobody is asked twice');
});

await test('SR-12',async(o,ok)=>{
  // the month of today is moved away by hand (nothing closes a period here) and put back afterwards
  const n=no(ok),s=(await bill([['cake',1]])).order_id,q=why(s);await approveReturn('mina',A,q);const [f]=await admin`SELECT id, starts_on::text s, ends_on::text e FROM fin.fiscal_period WHERE tenant_id=${A.T} AND entity_id=${X.E.E} AND (now() AT TIME ZONE 'UTC')::date BETWEEN starts_on AND ends_on`;
  const move=(a,b)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET starts_on=${a}::date, ends_on=${b}::date WHERE id=${f.id}`;});
  await move('2001-01-01','2001-01-31');try{o.closed=await n('no open period','23514:journal_no_period_for_posted_at',()=>cancel('mina',A,q));}finally{await move(f.s,f.e);}
  ok(await refusal(()=>cancel('mina',A,q))==='OK','with the period back: taken back');
});

await test('SR-13',async(o,ok)=>{
  const [t]=await admin`SELECT trim_scale(sum(o.net_amount))::text net, trim_scale(sum(o.gross_amount))::text gross, trim_scale(sum(o.discount_amount))::text disc FROM com.customer_order o WHERE o.tenant_id=${A.T} AND NOT EXISTS (SELECT FROM com.order_cancellation c WHERE c.order_id=o.id)`;
  const [m]=await admin`SELECT trim_scale(sum(amount))::text paid FROM pay.tender WHERE tenant_id=${A.T}`,b=Object.fromEntries(await Promise.all(ACC.map(async k=>[k,+await F.balance(X.a[k])])));o.sum={...t,...m,...b};
  ok(-b.SALES_REVENUE===+t.gross&&b.SALES_DISCOUNT===+t.disc&&b.CASH===+m.paid&&b.CUSTOMER_RECEIVABLE.toFixed(4)===(+t.net-m.paid).toFixed(4),'income and discount of the sales that stand; the receivable is their bills less all the money taken');
  const [g]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN c.base_value ELSE -c.base_value END))::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) WHERE m.tenant_id=${A.T}`;ok(+g.v===b.INVENTORY,'the goods are worth what the ledger says');
  const w=await admin`SELECT o.id, o.open_item_id i FROM com.customer_order o JOIN com.order_cancellation c ON c.order_id=o.id WHERE o.tenant_id=${A.T} AND o.open_item_id IS NOT NULL`;let sum=0;for(const z of w)sum+=+await F.owed(A,z.i);ok(w.length>9&&sum===0,'nothing is owed on a sale taken back');
});

await test('SR-14',async(o,ok)=>{
  const s=(await bill([['cake',1]])).order_id,q=why(s);await approveReturn('mina',A,q);await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');let x;try{x=await nw(()=>cancel('mina',A,q));}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.out=x.out;ok(x.out!=='OK'&&effect(x.changed)===NONE,'the marker is not live: nothing written');ok(await refusal(()=>cancel('mina',A,q))==='OK','live again: the same request is carried out');
});

await test('SR-15',async(o,ok)=>{
  for(const s of ['api.ui_sales_counter(text,uuid,uuid,uuid,uuid,text)','api.ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)','api.ui_sale(text,uuid,uuid,uuid)','api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)']){const f=await F.fn(s);ok(f.def&&f.owner==='c10_definer'&&f.cfg.includes('search_path=pg_catalog, pg_temp')&&f.app&&!f.pub,s+': definer-owned, pinned search_path');}
  const report=(who,T,scope)=>as(who,tx=>tx`SELECT api.ui_sales_report(${S(who)},${T}::uuid,${scope}::uuid,${X.B.id}::uuid,NULL::uuid,'daily_sales',NULL::timestamptz,0,NULL::text) r`).then(r=>r[0].r),sale=(who,T,scope,id)=>as(who,tx=>tx`SELECT api.ui_sale(${S(who)},${T}::uuid,${scope}::uuid,${id}::uuid) r`).then(r=>r[0].r);
  const rows=(await report('boss',A.T,X.B.scope)).rows,sum=k=>rows.reduce((n,r)=>n+Math.round(+r[k]*10000),0)/10000;o.day=rows;const [c]=await admin`SELECT count(*)::int n, trim_scale(sum(amount))::text v FROM com.order_cancellation WHERE tenant_id=${A.T}`;
  ok(sum('back_orders')===c.n&&sum('back_net')===+c.v&&(sum('owed')-sum('to_give_back')).toFixed(4)===(+await F.balance(X.a.CUSTOMER_RECEIVABLE)).toFixed(4),'what came back is what was taken back; owed less what is still to give back is the balance of the ledger');
  const [z]=await admin`SELECT order_id FROM com.order_cancellation WHERE tenant_id=${A.T} LIMIT 1`;ok((await sale('mina',A.T,X.S.scope,z.order_id)).cancellation!==null,'the voucher says it');
  o.foreign=[await refusal(()=>report('other',B.T,B.R)),await refusal(()=>report('other',A.T,X.B.scope)),await refusal(()=>sale('other',B.T,B.R,z.order_id))];ok(o.foreign.every(x=>/^42501/.test(x)),'another tenant reads nothing, by its own place or by this one');
});

await F.integrity({'B5-7-INT-01':['SR-02','SR-13'],'B5-7-INT-02':['SR-07'],'B5-7-INT-03':['SR-09'],'B5-7-INT-04':['SR-12'],'B5-7-INT-05':['SR-02','SR-09'],'B5-7-INT-06':['SR-02','SR-12'],'B5-7-INT-10':['SR-01','SR-09'],'B5-7-INT-11':['SR-06'],
  'B5-7-INT-12':['SR-02','SR-07'],'B5-7-INT-13':['SR-14'],'B5-7-INT-14':['SR-08'],'B5-7-INT-15':['SR-12'],'B5-7-INT-16':['SR-15'],'B5-7-INT-17':['SR-15'],'B5-7-INT-18':['SR-13','SR-15']});
await finish('b05_sale_return_postgres');
