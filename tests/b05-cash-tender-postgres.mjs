// RecordCashTender, cash from a customer (migration 178 PLACEHOLDER; Master C-260; H-20.3, H-21.2a, H-21.34), receipt key b05_cash_tender_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. The bills are made by CommitOrder (177), the drawers by
// the private shift engine of 150 (its public command is C10-PURCHASE's).
//   CT-01  structure: the command kept its signature, K-1 by the K-130 path, K-5; the constraints of a tender; the two triggers.
//   CT-02  a sale is paid: tender, journal, allocation, one receipt, one audit row; the drawer holds more, the customer owes nothing, the next sale starts.
//   CT-03  a part, then the rest; more than owed is HELD with the amount owed; nothing owed; a free sale.
//   CT-04  a named customer pays what is owed, the oldest bill first, at this shop only; the walk-in customer must name the sale.
//   CT-13  no time given: the server's own; who was once the walk-in customer must name the sale too.
//   CT-05  the drawer: not one's own (both sides of the setting), on hold, closed, another currency; the moment: future, before the last event, before the sale.
//   CT-06  the paper: needed without a sale, unknown, another tenant's, used twice, in and out.
//   CT-07  every malformed request, with the member in DETAIL.
//   CT-08  authorization before field refusal.
//   CT-09  replay, changed payload, another actor; one bill at two drawers at once; one key three times; a drawer that is being closed.
//   CT-10  what it needs first: settings, a policy.
//   CT-11  walls: a customer's money cannot go back as a supplier's advance; no tender of a wrong shape; tenant isolation.
//   CT-12  at the end: receivable, cash and drawers agree, and a counted drawer closes without a difference.
// Usage: node tests/b05-cash-tender-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05ct',['boss','kash','kash2','rina','nob','other','cash3']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05ct');
const WRITES=['pay.tender','fin.open_item_allocation','fin.open_item','fin.journal','fin.journal_line','inv.movement','ops.command_receipt','ops.occurrence','aud.audit_record'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='',INVALID='23514:record_cash_tender_request_invalid';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','kash','kash2','rina','nob'],b:[...ROUTE_MEMBERS,'other','cash3']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),b:await H.routePolicy(o.b,'CommitOrder')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId,POLC=worlds.extra.cash.policyVersionId,{sell,tender}=F;

await test('CT-01',async(o,ok)=>{
  o.fn=await F.fn('api.record_cash_tender(text,uuid,jsonb,text)');ok(F.isPublic(o.fn),'definer-owned, pinned search_path, EXECUTE for the application writer only');
  o.ret=(await admin`SELECT pg_get_function_result('api.record_cash_tender(text,uuid,jsonb,text)'::regprocedure) r`)[0].r;ok(o.ret==='TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)','the result it always promised');
  ok(F.isPrivate(await F.fn('api._cash_tender_request(jsonb)')),'the request helper is private');
  const k=o.k1=await F.k1('RecordCashTender');ok(k.s==='SUPPORTED'&&k.sk==='MONETARY'&&k.h==='record_cash_tender'&&!k.f&&k.k5==='MANDATORY:{record_cash_tender}','K-1 SUPPORTED MONETARY, no default grant, K-5');
  o.hist=(await admin`SELECT from_state||'>'||to_state||':'||from_migration h FROM iam.grantable_action_history WHERE action_key='RecordCashTender'`).map(r=>r.h);ok(o.hist.join()==='HELD>SUPPORTED:074','promoted by the K-130 path');
  o.held=(await admin`SELECT string_agg(action_key,',' ORDER BY action_key) h FROM iam.grantable_action WHERE state='HELD' AND action_key='SplitTender'`)[0].h;ok(o.held==='SplitTender','its neighbour SplitTender stays HELD');
  o.trg=(await admin`SELECT tgrelid::regclass||':'||tgname n FROM pg_trigger WHERE tgname IN ('tender_fits_its_drawer','check_customer_cash_reversal') AND tgenabled='O' ORDER BY 1`).map(r=>r.n);ok(o.trg.join()==='fin.open_item_allocation:check_customer_cash_reversal,pay.tender:tender_fits_its_drawer','the second lines');
});

await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const X of [A,B])for(const a of ['CreateSite','CreateLocation'])await X.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty']){await A.grant('boss',a);await B.grant('other',a);}
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL});
const cake=await F.item('boss',A,'Synthetic cake',pcs);await F.profile('boss',A,X.B,cake,pcs);await sleep(400);await X.stock(cake,pcs,5000,5000);await X.publish([[cake,pcs,'10.50']]);
await X.set({max_discount_percent:'100',customer_credit_allowed:true});
for(const k of ['kash','kash2','rina'])for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,k,a,X.S.scope);
let SH=await F.openShift(A,X.S,'kash',X.a.CASH);const SH2=await F.openShift(A,X.S,'kash2',X.a.CASH);
const RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim'),SALMA=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Salma');
const bill=(qty,{who='kash',shift=SH,...over}={},price)=>sell(who,A,X.order(shift,[[cake,pcs,String(qty),...(price===undefined?[]:[price])]],over));
const cash=(amount,over={})=>({cash_shift_id:SH,amount:String(amount),currency:'XTS',actual_at:iso(),...over});
const paper=async(Y=A)=>(await H.seedEvidence(Y.T,Y.R,Y.vf,{key:'paper-'+uuid().slice(0,8),body:JSON.stringify({synthetic_receipt:uuid()})})).artifact;
const due=async id=>{const [r]=await admin`SELECT open_item_id i FROM com.customer_order WHERE id=${id}`;return F.owed(A,r.i);},expected=async s=>(await F.position(A,s)).expected;
const no=ok=>async(label,want,f,detail)=>{const x=await nw(f),d=await withDetail(f),w=want+(detail===undefined?'':' ['+detail+']');ok(d===w&&effect(x.changed)===NONE,label+': '+w+(d===w?'':' (got '+d+')'));return d;};
const ADV='55000:HELD: CUSTOMER_ADVANCE_HELD: more money than is owed is an advance of the customer; re-entry name what is left over in advance_amount, or give back the change and record what stays';

await test('CT-02',async(o,ok)=>{
  const s=await bill(4);o.blocked=await refusal(()=>bill(1));ok(o.blocked==='23514:sale_unpaid_before_next','the walk-in sale is not paid: no next sale');
  let r;const q=cash(42,{order_id:s.order_id}),x=await nw(async()=>{r=await tender('kash',A,q);});o.out=x.out;o.changed=effect(x.changed);
  ok(x.out==='OK'&&o.changed==='tender:1,open_item_allocation:1,journal:1,journal_line:2,command_receipt:1,occurrence:1,audit_record:1','one of each, no goods');ok(!r.replayed,'new');
  const [t]=await admin`SELECT t.*, trim_scale(t.amount)::text a FROM pay.tender t WHERE id=${r.result_id}`;
  ok(t.a==='42'&&t.kind==='MANUAL_CASH'&&t.direction==='INFLOW'&&t.party_id===X.walkIn&&t.cash_shift_id===SH&&t.actor_id===P.kash&&t.approver_id===null&&t.evidence_id===null&&t.actual_at.toISOString()===q.actual_at,'the tender');
  const l=await admin`SELECT j.effect_slot s, l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.site_id=${X.S.id} AND l.business_id=${X.B.id} AS here, j.policy_version_id=${POLC} AS pol, j.posted_at p FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id WHERE j.occurrence_id=${t.occurrence_id} ORDER BY l.line_no`;
  ok(l.map(z=>[Object.keys(X.a).find(k=>X.a[k]===z.a),z.d,z.c].join('|')).join()==='CASH|42|0,CUSTOMER_RECEIVABLE|0|42'&&l.every(z=>z.here&&z.pol&&z.s.startsWith('pay.allocation:')&&z.p.toISOString()===q.actual_at),'cash up, receivable down, at the shop, at the moment told');
  ok(await due(s.order_id)==='0'&&await expected(SH)==='142','nothing owed, the drawer 100 + 42');
  const [c]=await admin`SELECT result_projection p, scope_id=${X.S.scope} s FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;o.p=c.p;
  ok(c.s&&Object.keys(c.p).sort().join()==='effect_refs,evidence_ids,state,subject_ref'&&c.p.subject_ref===r.result_id&&c.p.state==='RECORDED'&&c.p.evidence_ids.length===0&&c.p.effect_refs.length===1&&c.p.effect_refs[0].order_id===s.order_id&&c.p.effect_refs[0].amount==='42','the result of C-260');
  o.next=await refusal(async()=>{const n=await bill(1);await tender('kash',A,cash('10.5',{order_id:n.order_id}));});ok(o.next==='OK','the next sale starts, and is paid');
});

await test('CT-03',async(o,ok)=>{
  const n=no(ok),s=await bill(10),id=s.order_id;await tender('kash',A,cash('30.25',{order_id:id}));ok(await due(id)==='74.75','a part');
  o.still=await refusal(()=>bill(1));ok(o.still==='23514:sale_unpaid_before_next','a part is not the whole');
  o.over=await n('a cent too much',ADV,()=>tender('kash',A,cash('74.76',{order_id:id})),'74.75');const p=await paper();await tender('kash',A,cash('74.75',{order_id:id,party_id:X.walkIn,evidence_id:p}));ok(await due(id)==='0','the rest, with its paper');
  o.nothing=await n('paid already','23514:cash_tender_nothing_owed',()=>tender('kash',A,cash(1,{order_id:id})));const free=await bill(1,{},'0');o.free=await n('a free sale','23514:cash_tender_nothing_owed',()=>tender('kash',A,cash(1,{order_id:free.order_id})));
});

let OTHER;const P2=await paper();
await test('CT-04',async(o,ok)=>{
  const n=no(ok),b=[];for(const q of [1,2,3])b.push((await bill(q,{customer_id:RAHIM})).order_id);const sal=(await bill(5,{customer_id:SALMA})).order_id;
  // another shop of the business, where the same customer also owes
  OTHER=await F.site(A,'owner',X.B,'Second shop');const l2=await F.location(A,'owner',OTHER);for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,'rina',a,OTHER.scope);
  const sh3=await F.openShift(A,OTHER,'rina',X.a.CASH);OTHER.shift=sh3;await X.stock(cake,pcs,50,50,{location_id:l2});const far=(await bill(4,{who:'rina',shift:sh3,customer_id:RAHIM})).order_id;
  const dues=async()=>(await Promise.all([...b,far,sal].map(due))).join();ok(await dues()==='10.5,21,31.5,42,52.5','what is owed');
  let r;const x=await nw(async()=>{r=await tender('kash',A,cash('20',{party_id:RAHIM,evidence_id:await paper()}));});o.changed=effect(x.changed);
  ok(o.changed.startsWith('tender:1,open_item_allocation:2,journal:2,journal_line:4')&&await dues()==='0,11.5,31.5,42,52.5','20: the oldest bill whole, the next in part');
  const [c]=await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;ok(c.p.effect_refs.length===2&&c.p.effect_refs.find(e=>e.order_id===b[1]).amount==='9.5','the receipt names both');
  const p=await paper();o.over=await n('more than at this shop',ADV,()=>tender('kash',A,cash('43.01',{party_id:RAHIM,evidence_id:p})),'43');
  await tender('kash',A,cash('43',{party_id:RAHIM,evidence_id:p}));ok(await dues()==='0,0,0,42,52.5','exactly all: the other shop and the other customer untouched');
  o.none=await n('nothing owed here','23514:cash_tender_nothing_owed',async()=>tender('kash',A,cash(1,{party_id:RAHIM,evidence_id:P2})));
  o.far=await n('a sale of the other shop','55000:HELD: CASH_TENDER_OTHER_SITE_HELD: this sale was made at another site than the drawer\'s, and every site\'s cash is its own (H-21.2a); re-entry the transfer rule between sites',()=>tender('kash',A,cash(1,{order_id:far})));
  o.whose=await n('a sale of another customer','23514:cash_tender_order_of_another_customer',()=>tender('kash',A,cash(1,{order_id:sal,party_id:RAHIM})));
  o.walkin=await n('the walk-in customer without a sale','23514:cash_tender_sale_not_named',()=>tender('kash',A,cash(1,{party_id:X.walkIn,evidence_id:P2})));
  o.unknown=await n('an unknown sale','23503:cash_tender_order_unknown',()=>tender('kash',A,cash(1,{order_id:uuid()})));o.nobody=await n('an unknown customer','23514:cash_tender_nothing_owed',()=>tender('kash',A,cash(1,{party_id:uuid(),evidence_id:P2})));
  o.later=await tender('kash',A,cash('52.5',{order_id:sal})).then(()=>due(sal));ok(o.later==='0','a bill on credit can be named too');
});

await test('CT-13',async(o,ok)=>{
  const n=no(ok),s=(await bill(2,{customer_id:SALMA})).order_id,q={cash_shift_id:SH,order_id:s,amount:'1',currency:'XTS'},k=key('t');
  const [{t:a}]=await admin`SELECT clock_timestamp() t`,r=await tender('kash',A,q,k),[{t:b}]=await admin`SELECT clock_timestamp() t`;
  const [t]=await admin`SELECT x.actual_at at, o.occurred_at occ, (SELECT min(j.posted_at) FROM fin.journal j WHERE j.occurrence_id=x.occurrence_id) posted FROM pay.tender x JOIN ops.occurrence o ON o.id=x.occurrence_id WHERE x.id=${r.result_id}`;ok(+t.at>=+a&&+t.at<=+b&&+t.occ===+t.at&&+t.posted===+t.at,'no time given: the server\'s, the same on the tender, the occurrence and the journal');
  await sleep(30);const again=await tender('kash',A,q,k);ok(again.replayed&&again.result_id===r.result_id,'and the same request later is the same payment');o.with=await refusal(()=>tender('kash',A,{...q,actual_at:iso()},k));ok(o.with==='23505:idempotency_key_reused_with_different_payload','with a time it is another request');
  await F.shiftAct(A,X.S,'kash','HOLD',{by:'boss'});await F.shiftAct(A,X.S,'kash','RELEASE',{by:'owner'});o.after=await refusal(()=>tender('kash',A,q));ok(o.after==='OK','straight after an event of the drawer: never too early');
  const old=X.walkIn,now=await F.party('boss',A,[{role_key:'customer'}],'Synthetic new walk-in');await X.set({walk_in_customer_id:now});o.former=await n('a former walk-in customer without a sale','23514:cash_tender_sale_not_named',async()=>tender('kash',A,cash(1,{party_id:old,evidence_id:P2})));await X.set({walk_in_customer_id:old});
});

await test('CT-05',async(o,ok)=>{
  const n=no(ok),s=(await bill(2,{customer_id:SALMA})).order_id,q=()=>cash(1,{order_id:s});
  o.not_yours=await n('another person\'s drawer','23514:cash_tender_not_your_drawer',()=>tender('kash2',A,q()));await X.set({cash_only_into_own_drawer:false});o.allowed=await refusal(()=>tender('kash2',A,q()));ok(o.allowed==='OK','the setting off: allowed');await X.set({cash_only_into_own_drawer:true});
  o.currency=await n('another currency','23514:cash_tender_currency_mismatch',()=>tender('kash',A,{...q(),currency:'XXX'}));o.future=await n('in the future','23514:cash_tender_in_future',()=>tender('kash',A,{...q(),actual_at:iso(60000)}));
  const [t]=await admin`SELECT sold_at, (SELECT opened_at FROM pay.cash_shift WHERE id=${SH}) o FROM com.customer_order WHERE id=${s}`;o.sale=await n('before the sale','23514:cash_tender_before_sale',()=>tender('kash',A,{...q(),actual_at:new Date(+t.sold_at-1).toISOString()}));
  o.early=await n('before the drawer was opened','23514:cash_tender_before_last_event',()=>tender('kash',A,{...q(),actual_at:new Date(+t.o-1000).toISOString()}));
  const before=iso();await sleep(20);await F.shiftAct(A,X.S,'kash','HOLD',{by:'boss'});o.hold=await n('on hold','23514:cash_tender_shift_state',()=>tender('kash',A,q()));await F.shiftAct(A,X.S,'kash','RELEASE',{by:'owner'});
  o.behind=await n('before the last event of the drawer','23514:cash_tender_before_last_event',()=>tender('kash',A,{...q(),actual_at:before}));
  const old=SH;await F.shiftAct(A,X.S,'kash','CLOSE',{amount:await expected(SH)});o.closed=await n('closed','23514:cash_tender_shift_state',()=>tender('kash',A,q()));SH=await F.openShift(A,X.S,'kash',X.a.CASH);
  o.next=await refusal(()=>tender('kash',A,q()));ok(old!==SH&&o.next==='OK','a later drawer takes money for an earlier sale');
});


await test('CT-06',async(o,ok)=>{
  const n=no(ok),s=(await bill(3,{customer_id:SALMA})).order_id;o.needed=await n('without a sale',INVALID,()=>tender('kash',A,cash(1,{party_id:SALMA})),'evidence_id');
  o.unknown=await n('unknown','23503:cash_tender_evidence_unknown',()=>tender('kash',A,cash(1,{order_id:s,evidence_id:uuid()})));const pb=await paper(B);o.foreign=await n('another tenant\'s','23503:cash_tender_evidence_unknown',()=>tender('kash',A,cash(1,{order_id:s,evidence_id:pb})));
  const p=await paper();await tender('kash',A,cash(1,{order_id:s,evidence_id:p}));o.twice=await n('the same paper again','23505:cash_tender_paper_used',()=>tender('kash2',A,cash(1,{cash_shift_id:SH2,order_id:s,evidence_id:p})));
  const q=await paper(),race=await Promise.all([['kash',SH],['kash2',SH2]].map(([w,h])=>refusal(()=>tender(w,A,cash(1,{cash_shift_id:h,order_id:s,evidence_id:q})))));o.race=race.sort();ok(o.race.join()==='23505:cash_tender_paper_used,OK','at two drawers at once: once');
  o.raw=await refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const id=await F.occurrence(A,'pay.tender');await tx`INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,cash_shift_id,actor_id,basis_digest)
    SELECT ${uuid()},tenant_id,1,created_at,updated_at,${id},tender_slot,amount,currency,kind,party_id,direction,now(),evidence_id,${SH2},actor_id,basis_digest FROM pay.tender WHERE evidence_id=${p}`;}));ok(o.raw.startsWith('23505:'),'the database says so too');
});

await test('CT-07',async(o,ok)=>{
  const q=cash(1,{order_id:uuid()});let i=0;
  for(const [k,r] of [['x',{...q,x:1}],['cash_shift_id',{...q,cash_shift_id:undefined}],['cash_shift_id',{...q,cash_shift_id:'a'}],['order_id',{...q,order_id:null}],['order_id',{...q,order_id:'a'}],['party_id',{...q,party_id:5}],['order_id',{...q,order_id:undefined}],['evidence_id',{...q,evidence_id:''}],
    ['amount',{...q,amount:undefined}],['amount',{...q,amount:1}],['amount',{...q,amount:'0'}],['amount',{...q,amount:'-1'}],['amount',{...q,amount:'1.001'}],['amount',{...q,amount:'1e2'}],['currency',{...q,currency:'xts'}],['actual_at',{...q,actual_at:'2026-02-30T00:00:00Z'}],['actual_at',{...q,actual_at:'2026-02-01T00:00:00'}]]){
    const d=await withDetail(()=>tender('kash',A,r));o['r'+(++i)]=d;ok(d===INVALID+' ['+k+']',i+': names '+k);}
  for(const r of [[],'x',5]){const x=await nw(()=>tender('kash',A,r));ok(x.out===INVALID&&empty(x.changed),'not a request: 23514');}
});

await test('CT-08',async(o,ok)=>{
  const s=(await bill(1,{customer_id:SALMA})).order_id,q=cash(1,{order_id:s}),wrong={cash_shift_id:SH,x:1};
  for(const [k,f,want] of [['unbound',()=>unbound(tx=>tx`SELECT * FROM api.record_cash_tender(${S('kash')},${A.T}::uuid,${tx.json(q)},${key('u')})`),UNBOUND],['no_grant',()=>tender('nob',A,wrong),AUTH],['a_boss_without_a_grant',()=>tender('boss',A,q),AUTH],['unknown_shift',()=>tender('kash',A,{...q,cash_shift_id:uuid()}),AUTH],
    ['foreign_tenant',()=>tender('other',A,q),AUTH],['another_shop',()=>tender('kash',A,{...q,cash_shift_id:OTHER.shift}),AUTH]]){const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want);}
});

await test('CT-09',async(o,ok)=>{
  const s=(await bill(1,{customer_id:SALMA})).order_id,k=key('t'),q=cash('5',{order_id:s}),a=await tender('kash',A,q,k);
  const x=await nw(async()=>{const r=await tender('kash',A,{...q,amount:'5.00',actual_at:q.actual_at.replace('Z','+00:00')},k);ok(r.replayed&&r.result_id===a.result_id&&r.command_receipt_id===a.command_receipt_id&&String(r.audit_seq)===String(a.audit_seq),'the same money told again: the stored result');});ok(x.out==='OK'&&effect(x.changed)===NONE,'and nothing moves');
  o.changed=await refusal(()=>tender('kash',A,{...q,amount:'4'},k));o.actor=await refusal(()=>tender('kash2',A,q,k));ok(o.changed==='23505:idempotency_key_reused_with_different_payload'&&o.actor==='23505:idempotency_key_reused_by_another_actor','other money or another person under the key');
  const k2=key('r'),q2=cash('5.5',{order_id:s});o.one=(await Promise.all([1,2,3].map(()=>tender('kash',A,q2,k2).then(r=>r.replayed?'replay':'new',fmt)))).sort();ok(o.one.join()==='new,replay,replay'&&await due(s)==='0','one key three times at once: once');
  const z=(await bill(1,{customer_id:SALMA})).order_id;o.two=(await Promise.all([['kash',SH],['kash2',SH2]].map(([w,h])=>refusal(()=>tender(w,A,cash('10.5',{cash_shift_id:h,order_id:z})))))).sort();ok(o.two.join()==='23514:cash_tender_nothing_owed,OK'&&await due(z)==='0','one bill at two drawers: paid once');
  const JABBAR=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Jabbar'),y=[];for(let i=0;i<4;i++)y.push((await bill(1,{customer_id:JABBAR})).order_id);const pp=await Promise.all([1,2,3,4].map(()=>paper()));
  o.dues=(await Promise.all(pp.map((e,i)=>refusal(()=>tender(i%2?'kash':'kash2',A,cash('10.5',{cash_shift_id:i%2?SH:SH2,party_id:JABBAR,evidence_id:e})))))).join();o.left=(await Promise.all(y.map(due))).join();ok(o.dues==='OK,OK,OK,OK'&&o.left==='0,0,0,0','four payments of one customer at two drawers: every bill once, no deadlock');
  // the drawer is being closed while the money is told
  const v=(await bill(1,{customer_id:SALMA})).order_id,late=cash(1,{order_id:v}),e=await expected(SH),se=F.session();let done=null,p;
  try{await se.begin(async tx=>{const oc=await F.occurrence(A);await tx`SELECT api._record_cash_shift_action(${A.T}::uuid,${oc}::uuid,${P.kash}::uuid,${tx.json({site_id:X.S.id,custodian_id:P.kash,action:'CLOSE',actual_at:iso(-1),counted_amount:e,currency:'XTS',evidence_id:await F.proof(A)})}::jsonb,'{}'::jsonb)`;
    p=tender('kash',A,late).then(()=>{done='OK';},x=>{done=fmt(x);});await F.waiting();o.early=done;});await p;}finally{await se.end();}
  o.closing=done;ok(o.early===null&&done==='23514:cash_tender_shift_state','it waits, and a closed drawer takes nothing');SH=await F.openShift(A,X.S,'kash',X.a.CASH);
});

await test('CT-10',async(o,ok)=>{
  const n=no(ok),Z=await F.business(A,X.E.E,'Synthetic third business'),sz=await F.site(A,'owner',Z);await F.location(A,'owner',sz);await F.grantAt(A,'nob','RecordCashTender',sz.scope);const cz=await F.account(A,X.E,'9000','ASSET'),shz=await F.openShift(A,sz,'nob',cz);
  o.settings=await n('no settings','55000:HELD: SALES_SETTINGS_MISSING: the business has no sales settings yet; re-entry SetSalesSettings',()=>tender('nob',A,cash(1,{cash_shift_id:shz,order_id:uuid()})));
  const W=await F.shop(B,{boss:'other',owner:'owner',policy:worlds.extra.b.policyVersionId,name:'Synthetic other tenant'}),u=await F.unit(B,'PCS','COUNT',0),it=await F.item('other',B,'Foreign cake',u);await F.profile('other',B,W.B,it,u);await sleep(400);await W.stock(it,u,5,5);await W.publish([[it,u,'5']]);
  for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(B,'cash3',a,W.S.scope);const sb=await F.openShift(B,W.S,'cash3',W.a.CASH),s=await sell('cash3',B,W.order(sb,[[it,u,'1']]));
  o.def=await F.hasDefaultRoute();const pay5=()=>tender('cash3',B,cash(5,{cash_shift_id:sb,order_id:s.order_id}));
  if(!o.def)o.policy=await n('no policy','55000:HELD: CASH_TENDER_POLICY_HELD: no approval policy is in force for RecordCashTender; re-entry its settings at the tenant root',pay5);
  else{await pay5();[o.route]=await admin`SELECT count(*)::int n, bool_and(to_jsonb(j)->>'policy_version_id' IS NULL AND to_jsonb(j)->>'default_route_id' IS NOT NULL) ok FROM fin.journal j WHERE j.tenant_id=${B.T} AND j.effect_slot LIKE 'pay.allocation:%'`;
    ok(o.route.n===1&&o.route.ok,'no setting: the cash posts under the default route of K-158 and its journal names that route');}
  // an adopted setting that is not in force: HELD, and the default route never stands in for it
  const e=await F.outOfForce(A,'RecordCashTender',()=>n('its setting has ended','55000:HELD: CASH_TENDER_POLICY_HELD: no approval policy is in force for RecordCashTender; re-entry its settings at the tenant root',()=>tender('kash2',A,cash(1,{cash_shift_id:SH2,order_id:uuid()}))));
  o.ended=e.out;ok(e.ended,'the setting was adopted and is not in force');
  o.foreign=await n('a sale of another tenant','23503:cash_tender_order_unknown',()=>tender('kash',A,cash(1,{order_id:s.order_id})));
});

await test('CT-11',async(o,ok)=>{
  const [a]=await admin`SELECT a.id, trim_scale(a.amount)::text v FROM fin.open_item_allocation a JOIN pay.tender t ON t.id=a.tender_id WHERE t.direction='INFLOW' ORDER BY a.created_at LIMIT 1`,ev=await paper(),occ=await F.occurrence(A,'pay.allocation_reversal'),adv=await F.account(A,X.E,'9100','ASSET');
  const x=await nw(()=>admin.begin(tx=>tx`SELECT api._reverse_supplier_payment_allocation(${A.T}::uuid,${occ}::uuid,${POL}::uuid,now(),${tx.json({allocation_id:a.id,allocation_kind:'FIN_OPEN_ITEM',reversal_amount:a.v,currency:'XTS',evidence_id:ev,reason:'synthetic',review_id:uuid()})}::jsonb,${tx.json({advance_account_id:adv})}::jsonb)`));
  o.back=x.out;ok(x.out.startsWith('55000:HELD: CUSTOMER_CASH_REVERSAL_HELD')&&effect(x.changed)===NONE,'the supplier\'s way back is no way back for a customer\'s money');
  o.plan=(await nw(()=>admin`SELECT api._allocation_reversal_plan(${A.T}::uuid,${admin.json({allocation_id:a.id,allocation_kind:'FIN_OPEN_ITEM',reversal_amount:a.v,currency:'XTS',evidence_id:ev,reason:'synthetic'})}::jsonb)`)).out;ok(o.plan.startsWith('55000:HELD: CUSTOMER_CASH_REVERSAL_HELD'),'nor is the command of 231 (C-263): its plan refuses before an approval is asked');
  const raw=over=>refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const id=await F.occurrence(A,'pay.tender'),r={id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),occurrence_id:id,tender_slot:'pay.tender',amount:'1',currency:'XTS',kind:'MANUAL_CASH',party_id:X.walkIn,direction:'INFLOW',actual_at:new Date(),evidence_id:ev,cash_shift_id:SH,actor_id:P.kash,approver_id:null,basis_digest:'a'.repeat(64),...over};await tx`INSERT INTO pay.tender ${tx(r)}`;throw new Error('fine');}));
  for(const [k,v,want] of [['fits',{},'fine'],['in_with_an_approver',{approver_id:P.boss},'tender_facts_of_one_source'],['out_without_an_approver',{direction:'OUTFLOW'},'tender_facts_of_one_source'],['out_without_a_paper',{direction:'OUTFLOW',approver_id:P.boss,evidence_id:null},'tender_facts_of_one_source'],['nothing',{amount:'0'},'tender_cash_positive'],
    ['no_direction',{direction:null},'tender_facts_of_one_source'],['no_person',{actor_id:null},'tender_facts_of_one_source'],['too_much_out',{direction:'OUTFLOW',approver_id:P.boss,amount:'100000'},'tender_cash_shift_mismatch'],['another_currency',{currency:'XXX'},'tender_cash_shift_mismatch']]){const r=o[k]=await raw(v);ok(r.includes(want),k+': '+want);}
  const seen=await F.inside(B.T,tx=>tx`SELECT count(*)::int n FROM pay.tender x WHERE x.tenant_id=${A.T}`);ok(seen[0].n===0,'the other tenant sees none of it');
});

await test('CT-12',async(o,ok)=>{
  const [t]=await admin`SELECT trim_scale(sum(o.net_amount))::text sold, (SELECT trim_scale(sum(t.amount))::text FROM pay.tender t WHERE t.tenant_id=${A.T}) paid FROM com.customer_order o WHERE o.tenant_id=${A.T}`,rec=await F.balance(X.a.CUSTOMER_RECEIVABLE),c=await F.balance(X.a.CASH);
  o.sum={...t,rec,cash:c};ok((+t.sold-t.paid).toFixed(2)===(+rec).toFixed(2)&&c===t.paid,'owed is sold less paid; cash is what was paid');
  const items=await admin`SELECT open_item_id i FROM com.customer_order WHERE tenant_id=${A.T} AND open_item_id IS NOT NULL`;let sum=0;for(const z of items){const v=+await F.owed(A,z.i);ok(v>=0,'no bill below zero');sum+=v;}ok(sum.toFixed(2)===(+rec).toFixed(2),'the bills say the same');
  const shifts=await admin`SELECT s.id, trim_scale(s.opening_amount)::text o, trim_scale(coalesce((SELECT sum(t.amount) FROM pay.tender t WHERE t.cash_shift_id=s.id),0))::text t FROM pay.cash_shift s WHERE s.tenant_id=${A.T}`;
  for(const z of shifts){const e=await expected(z.id);ok((+z.o+ +z.t).toFixed(2)===(+e).toFixed(2),'a drawer holds what it had and took');}
  const r=await F.shiftAct(A,X.S,'kash2','CLOSE',{amount:await expected(SH2)});o.close=r;ok(r.state==='CLOSED'&&r.difference==='0','counted, it closes without a difference');
});
await finish('b05_cash_tender_postgres');
