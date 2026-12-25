// A customer's advance (migrations 188, 189, 190 PLACEHOLDERS; Master C-260, C-202, C-262; H-20.3, H-21.2a, H-21.34), receipt key b05_customer_advance_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Bills, returns and approvals are made by their own commands; the drawers
// by the private shift engine of 150 (its public command is C10-PURCHASE's).
//   CA-01  structure: the signatures stayed, the helpers are private, the triggers, the columns, the role.
//   CA-02  taken: more than a sale owes, told exactly; a journal and an open item for what is left over; the receipt names it.
//   CA-03  taken without a sale: nothing owed, or the old bills first; no paper only when all of it is an advance.
//   CA-04  who and how much: no name, no customer, other bills owed, an amount that does not add up, malformed, the choice, the account, the drawer.
//   CA-05  used: no cash moves, the ledger and both open items agree, one advance over two sales, two advances on one sale.
//   CA-06  used wrongly: another customer, shop, currency, amount, nothing owed, used up, unknown, a cancelled sale; authorization before all of it.
//   CA-07  replay, another payload, another actor; one advance at two counters at once.
//   CA-08  given back: asked, approved, out of the drawer; all that is left, once.
//   CA-09  given back wrongly: no approval, one of the people in it, another amount, used in between, another drawer, too little cash, paper.
//   CA-10  a sale paid by an advance is taken back, whole and in part: the cash goes back, once.
//   CA-11  walls: the second lines behind every writer; a supplier's payment never touches a customer's advance; tenant isolation.
//   CA-13  who put the advance on the bill does not approve that the sale comes back, whole or in part (K-186 (2)).
//   CA-12  at the end: cash, receivable and the advance account agree with drawers, bills and advances.
// Usage: node tests/b05-customer-advance-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05ca',['boss','mina','kash','kash2','rina','nob','other']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05ca');
const WRITES=['pay.tender','fin.open_item_allocation','fin.open_item','fin.journal','fin.journal_line','inv.movement','ops.command_receipt','ops.occurrence','aud.audit_record'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='',INVALID='23514:record_cash_tender_request_invalid';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','rina','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),
  use:await H.routePolicy(o.a,'AllocateOpenItem'),back:await H.routePolicy(o.a,'CancelOrder'),part:await H.routePolicy(o.a,'AcceptReturn'),out:await H.routePolicy(o.a,'RecordVerifiedRefund')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId,{sell,tender,refund,useAdvance}=F;

await test('CA-01',async(o,ok)=>{
  for(const f of ['api.record_cash_tender(text,uuid,jsonb,text)','api.allocate_open_item(text,uuid,jsonb,text)','api.record_verified_refund(text,uuid,jsonb,text)','api.set_sales_settings(text,uuid,jsonb,text)','api.sales_settings(text,uuid,uuid)'])ok(F.isPublic(await F.fn(f)),f+': definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const f of ['api._customer_advance(uuid,uuid)','api._use_customer_advance(uuid,uuid,uuid,jsonb,text,char)','api._advance_refund_plan(uuid,jsonb)'])ok(F.isPrivate(await F.fn(f)),f+' is private');
  o.trg=(await admin`SELECT tgrelid::regclass||':'||tgname n FROM pg_trigger WHERE tgname IN ('check_customer_advance','tender_gives_back_an_advance') AND tgenabled='O' ORDER BY 1`).map(r=>r.n);ok(o.trg.join()==='fin.open_item:check_customer_advance,pay.tender:tender_gives_back_an_advance','the second lines');
  o.col=(await admin`SELECT is_nullable n, column_default d FROM information_schema.columns WHERE table_schema='com' AND table_name='sales_setting' AND column_name='customer_advance_allowed'`)[0];ok(o.col.n==='NO'&&o.col.d==='true','the choice, yes from the start');
  o.idx=(await admin`SELECT count(*)::int n FROM pg_indexes WHERE schemaname='pay' AND indexname='tender_refund_of_advance_id_idx'`)[0].n;ok(o.idx===1,'its foreign key has an index');
  o.held=(await admin`SELECT string_agg(action_key,',' ORDER BY action_key) h FROM iam.grantable_action WHERE state='HELD' AND action_key IN ('SplitTender','ReverseTenderAllocation')`)[0].h;ok(o.held==='ReverseTenderAllocation,SplitTender','the neighbours stay HELD');
});

await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const X of [A,B])for(const a of ['CreateSite','CreateLocation'])await X.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);
for(const a of ['CancelOrder','AcceptReturn'])await A.grant('mina',a);for(const k of ['kash','kash2'])await A.grant(k,'RecordVerifiedRefund');await A.grant('kash2','ReviewAction');
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL}),cake=await F.item('boss',A,'Synthetic cake',pcs);
await F.profile('boss',A,X.B,cake,pcs);await sleep(400);await X.stock(cake,pcs,5000,5000);await X.publish([[cake,pcs,'10.50']]);await X.set({customer_credit_allowed:true});
for(const k of ['kash','kash2','rina'])for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund','AllocateOpenItem'])await F.grantAt(A,k,a,X.S.scope);for(const a of ['CancelOrder','AcceptReturn'])await F.grantAt(A,'mina',a,X.S.scope);
let SH=await F.openShift(A,X.S,'kash',X.a.CASH);const SH2=await F.openShift(A,X.S,'kash2',X.a.CASH);
const person=name=>F.party('boss',A,[{role_key:'customer'}],'Synthetic '+name),RAHIM=await person('Rahim'),SALMA=await person('Salma'),TARA=await person('Tara');
const bill=(qty,customer_id=RAHIM,over={})=>sell('kash',A,X.order(SH,[[cake,pcs,String(qty)]],{customer_id,...over})).then(r=>r.order_id);
const cash=(amount,over={})=>({cash_shift_id:SH,amount:String(amount),currency:'XTS',...over}),pay=(amount,over)=>tender('kash',A,cash(amount,over));
const leave=(amount,party_id=RAHIM)=>pay(amount,{party_id,advance_amount:String(amount)}).then(r=>r.result_id);
const itemOf=async id=>(await admin`SELECT open_item_id i FROM com.customer_order WHERE id=${id}`)[0].i,due=async id=>F.owed(A,await itemOf(id));
const adv=t=>F.inside(A.T,tx=>tx`SELECT open_item_id id, trim_scale(amount)::text a, trim_scale(left_over)::text l FROM api._customer_advance(${A.T}::uuid,${t}::uuid)`).then(r=>r[0]),left=async t=>(await adv(t)).l;
const use=async(order,t,amount,over={})=>({open_item_id:await itemOf(order),tender_id:t,amount:String(amount),currency:'XTS',...over});
const give=async(t,amount,over={})=>({refund_id:(await adv(t)).id,original_tender_id:t,amount:String(amount),currency:'XTS',cash_shift_id:SH,...over});
const paper=async(Y=A)=>(await H.seedEvidence(Y.T,Y.R,Y.vf,{key:'paper-'+uuid().slice(0,8),body:JSON.stringify({synthetic_receipt:uuid()})})).artifact;
const expected=async s=>(await F.position(A,s)).expected,books=async()=>Promise.all(['CASH','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE'].map(k=>F.balance(X.a[k])));
const lines=async occ=>(await admin`SELECT j.effect_slot s, l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.site_id=${X.S.id} AND l.business_id=${X.B.id} AS here FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id WHERE j.occurrence_id=${occ} ORDER BY j.effect_slot, l.line_no`)
  .map(z=>[z.s.split(':')[0],Object.keys(X.a).find(k=>X.a[k]===z.a),z.d,z.c,z.here?'here':'elsewhere'].join('|'));
const no=ok=>async(label,want,f,detail)=>{const x=await nw(f),d=await withDetail(f),w=want+(detail===undefined?'':' ['+detail+']');ok((want.startsWith('55000')?d.startsWith(want):d===w)&&effect(x.changed)===NONE,label+': '+w+' (got '+d+' '+effect(x.changed)+')');return d;};
const APPROVAL='C1E01:enforcement_held:APPROVAL_INVALID';

await test('CA-02',async(o,ok)=>{
  const n=no(ok),s=await bill(4),q=cash(50,{order_id:s,advance_amount:'8',actual_at:iso()});
  o.none=await n('no account is named','55000:HELD: ACCOUNT_ROLE_UNASSIGNED',()=>tender('kash',A,q));X.a.CUSTOMER_ADVANCE=await F.account(A,X.E,'1025','LIABILITY');
  o.kind=await refusal(()=>F.role('boss',A,X.E,'CUSTOMER_ADVANCE',X.a.EQUITY,{business_id:X.B.id,effective_from:iso(300)}));ok(o.kind.startsWith('23514:'),'only a liability');
  o.own=await refusal(async()=>{const l=await F.account(A,X.E,'1026','LIABILITY');await F.role('boss',A,X.E,'SUPPLIER_PAYABLE',l,{business_id:X.B.id,effective_from:iso(300)});await sleep(350);return F.role('boss',A,X.E,'CUSTOMER_ADVANCE',l,{business_id:X.B.id,effective_from:iso(300)});});ok(o.own.startsWith('23'),'and an account for itself alone');
  await F.role('boss',A,X.E,'CUSTOMER_ADVANCE',X.a.CUSTOMER_ADVANCE,{business_id:X.B.id,effective_from:iso(300)});await sleep(350);
  q.actual_at=iso();let r;const x=await nw(async()=>{r=await tender('kash',A,q);});o.out=x.out;o.changed=effect(x.changed);
  ok(x.out==='OK'&&o.changed==='tender:1,open_item_allocation:1,open_item:1,journal:2,journal_line:4,command_receipt:1,occurrence:1,audit_record:1','one cash, two journals, one advance');
  const [t]=await admin`SELECT occurrence_id o, trim_scale(amount)::text a FROM pay.tender WHERE id=${r.result_id}`;o.lines=await lines(t.o);
  ok(t.a==='50'&&o.lines.join()==='pay.allocation|CASH|42|0|here,pay.allocation|CUSTOMER_RECEIVABLE|0|42|here,pay.customer_advance|CASH|8|0|here,pay.customer_advance|CUSTOMER_ADVANCE|0|8|here','42 for the sale, 8 owed to the customer');
  const a=await adv(r.result_id),[i]=await admin`SELECT party_id=${RAHIM} AND state='OPEN' AND currency='XTS' ok FROM fin.open_item WHERE id=${a.id}`;ok(a.a==='8'&&a.l==='8'&&i.ok,'the open item stands in the customer\'s name');
  const [c]=await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;ok(c.p.advance.open_item_id===a.id&&c.p.advance.amount==='8'&&c.p.effect_refs.length===1,'the receipt names it');
  ok(await due(s)==='0'&&await expected(SH)==='150'&&(await books()).join()==='50,0,-8','the drawer has all of it');
});

await test('CA-03',async(o,ok)=>{
  const n=no(ok),t=await leave('100.25',SALMA);ok(await left(t)==='100.25','money left ahead, nothing bought, no paper');const [e]=await admin`SELECT evidence_id e FROM pay.tender WHERE id=${t}`;ok(e.e===null,'the advance is its own paper');
  const a=await bill(1,TARA),b=await bill(2,TARA);o.paper=await n('old bills without a paper',INVALID,()=>pay(40,{party_id:TARA,advance_amount:'8.5'}),'evidence_id');
  o.all=await n('all of it an advance while bills are owed','23514:cash_tender_advance_mismatch',()=>pay(40,{party_id:TARA,advance_amount:'40'}),'31.5');
  const p=await paper(),r=await pay(40,{party_id:TARA,advance_amount:'8.5',evidence_id:p});ok(await due(a)==='0'&&await due(b)==='0'&&await left(r.result_id)==='8.5','the bills first, the rest is kept');
  const [c]=await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;ok(c.p.effect_refs.length===2&&c.p.advance.amount==='8.5'&&c.p.evidence_ids.join()===p,'the receipt: two bills, one advance, the paper');
});

await test('CA-04',async(o,ok)=>{
  const n=no(ok),w=await bill(1,X.walkIn),ADV='23514:cash_tender_advance_mismatch';
  o.walkin=await n('a sale of the walk-in customer','23514:cash_tender_advance_without_name',()=>pay(20,{order_id:w,advance_amount:'9.5'}));await pay('10.5',{order_id:w});
  o.walkin2=await n('the walk-in customer without a sale','23514:cash_tender_sale_not_named',()=>pay(5,{party_id:X.walkIn,advance_amount:'5'}));
  o.nobody=await n('an unknown customer','23514:cash_tender_not_a_customer',()=>pay(5,{party_id:uuid(),advance_amount:'5'}));const sup=await F.party('boss',A,[{role_key:'supplier'}],'Synthetic supplier');o.sup=await n('a supplier','23514:cash_tender_not_a_customer',()=>pay(5,{party_id:sup,advance_amount:'5'}));
  const a=await bill(2),b=await bill(3);o.others=await n('another sale is owed','23514:cash_tender_bills_owed',()=>pay(40,{order_id:b,advance_amount:'8.5'}),'21');await pay(21,{order_id:a});
  for(const [k,amount,advance,owed] of [['too little','40','8','31.5'],['too much','40','9','31.5'],['a sale paid in part','20','5','31.5']])o[k]=await n(k,ADV,()=>pay(amount,{order_id:b,advance_amount:advance}),owed);
  o.plain=await n('not told','55000:HELD: CUSTOMER_ADVANCE_HELD',()=>pay(40,{order_id:b}));
  for(const v of ['0','-1','1.001','41',5,null,'x',''])o['bad '+v]=await n('advance_amount '+JSON.stringify(v),INVALID,()=>pay(40,{order_id:b,advance_amount:v}),'advance_amount');
  await X.set({customer_advance_allowed:false});o.off=await n('the choice is no','55000:HELD: CUSTOMER_ADVANCE_OFF',()=>pay(40,{order_id:b,advance_amount:'8.5'}));
  o.bad=await n('the choice is not a yes or no','23514:sales_settings_request_invalid',()=>X.set({customer_advance_allowed:'yes'}),'customer_advance_allowed');o.same=await n('the same choice','23514:sales_settings_unchanged',()=>X.set({customer_advance_allowed:false}));
  const read=()=>as('boss',tx=>tx`SELECT customer_advance_allowed a FROM api.sales_settings(${S('boss')},${A.T}::uuid,${X.B.id}::uuid)`).then(r=>r[0].a),screen=()=>as('boss',tx=>tx`SELECT api.ui_sales_setup(${S('boss')},${A.T}::uuid,${X.B.scope}::uuid,${X.B.id}::uuid,NULL::uuid,NULL::text) r`).then(r=>r[0].r.settings.customer_advance_allowed);
  ok(await read()===false&&await screen()===false,'read by both');await X.set({max_discount_percent:'5'});ok(await read()===false,'another change leaves it');await X.set({customer_advance_allowed:true});ok(await read()===true&&await screen()===true,'and yes again');
  o.drawer=await n('another person\'s drawer','23514:cash_tender_not_your_drawer',()=>tender('kash2',A,cash(5,{party_id:SALMA,advance_amount:'5'})));
  await pay('31.5',{order_id:b});
});

let T1,T2;
await test('CA-05',async(o,ok)=>{
  T1=await leave(100);const a=await bill(4),b=await bill(6),before=[await books(),await expected(SH)],q=await use(a,T1,42);
  let r;const x=await nw(async()=>{r=await useAdvance('kash',A,q);});o.out=x.out;o.changed=effect(x.changed);ok(x.out==='OK'&&o.changed==='open_item_allocation:2,journal:1,journal_line:2,command_receipt:1,occurrence:1,audit_record:1'&&!r.replayed,'no cash, no goods: two allocations and a journal');
  const [z]=await admin`SELECT x.occurrence_id o, x.tender_id=${T1} AND x.original_allocation_id IS NULL ok FROM fin.open_item_allocation x WHERE id=${r.allocation_id}`;o.lines=await lines(z.o);
  ok(z.ok&&o.lines.join()==='pay.advance_use|CUSTOMER_ADVANCE|42|0|here,pay.advance_use|CUSTOMER_RECEIVABLE|0|42|here','what the business owes and what the customer owes go down together');
  const after=[await books(),await expected(SH)];ok(after[0][0]===before[0][0]&&after[1]===before[1]&&+after[0][1]===before[0][1]-42&&+after[0][2]===+before[0][2]+42,'the drawer and the cash account as before');
  ok(await due(a)==='0'&&await left(T1)==='58','the sale is paid, 58 is left');const [c]=await admin`SELECT result_projection p, scope_id=${X.S.scope} s FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;
  ok(c.s&&c.p.order_id===a&&c.p.bill_outstanding_after==='0'&&c.p.advance_left_after==='58','the receipt, at the shop');
  await useAdvance('kash2',A,await use(b,T1,58));ok(await left(T1)==='0'&&await due(b)==='5','the rest on another sale, by another cashier: it is not about a drawer');
  T2=await leave(30,RAHIM).catch(fmt);o.owing=T2;ok(T2==='23514:cash_tender_advance_mismatch','no new advance while 5 is owed');
  const d=await bill(1,SALMA),e=await leave(3,TARA),f=await leave(20,TARA),g=await bill(1,TARA);await useAdvance('kash',A,await use(g,e,3));await useAdvance('kash',A,await use(g,f,'7.5'));ok(await due(g)==='0'&&await left(e)==='0'&&await left(f)==='12.5','two advances on one sale');
  await pay(5,{order_id:b});await pay('10.5',{order_id:d});
});

await test('CA-06',async(o,ok)=>{
  const n=no(ok),t=await leave(50),s=await bill(2),go=(q,who='kash')=>()=>useAdvance(who,A,q);
  o.amount=await n('more than is owed','23514:customer_advance_amount_mismatch',go(await use(s,t,50)),'21');o.less=await n('less','23514:customer_advance_amount_mismatch',go(await use(s,t,20)),'21');
  const y=await bill(1,SALMA);o.whose=await n('another customer\'s sale','23514:customer_advance_of_another_customer',go(await use(y,t,'10.5')));o.cur=await n('another currency','23514:customer_advance_currency_mismatch',go(await use(s,t,21,{currency:'XXX'})));
  o.unknown=await n('an unknown payment','23503:customer_advance_unknown',go(await use(s,uuid(),21)));const plain=await bill(1,RAHIM),pt=(await pay('10.5',{order_id:plain})).result_id;o.plain=await n('a payment that left nothing over','23503:customer_advance_unknown',go(await use(s,pt,21)));
  o.paid=await n('a sale that is paid','23514:customer_advance_nothing_owed',go(await use(plain,t,'10.5')));
  const z=await bill(3);await F.takeBack('mina',A,{order_id:z,reason:'Synthetic: brought back'});o.gone=await n('a sale that was taken back','23514:customer_advance_nothing_owed',go(await use(z,t,'31.5')));
  await useAdvance('kash',A,await use(s,t,21));const big=await bill(9);await useAdvance('kash',A,await use(big,t,29));o.up=await n('used up','23505:customer_advance_used_up',go(await use(big,t,'65.5')));
  // the other shop of the business: neither may help the other
  const O=await F.site(A,'owner',X.B,'Second shop'),l2=await F.location(A,'owner',O);for(const a of ['CommitOrder','RecordCashTender','AllocateOpenItem'])await F.grantAt(A,'rina',a,O.scope);await X.stock(cake,pcs,50,50,{location_id:l2});
  const sh3=await F.openShift(A,O,'rina',X.a.CASH),far=await sell('rina',A,X.order(sh3,[[cake,pcs,'1']],{customer_id:SALMA})).then(r=>r.order_id),st=await leave(5,TARA),ft=await tender('rina',A,{cash_shift_id:sh3,amount:'6',currency:'XTS',party_id:TARA,advance_amount:'6'}).then(r=>r.result_id);
  await pay('65.5',{order_id:big});const near=await bill(1,TARA);o.far=await n('an advance of the other shop','55000:HELD: CUSTOMER_ADVANCE_OTHER_SITE_HELD',go(await use(near,ft,6)));ok(await left(st)==='5','5 is here');
  for(const [k,f,want] of [['unbound',async()=>{const q=await use(near,st,1);return unbound(tx=>tx`SELECT * FROM api.allocate_open_item(${S('kash')},${A.T}::uuid,${tx.json(q)},${key('u')})`);},UNBOUND],['no grant',go(await use(near,uuid(),1),'nob'),AUTH],['the boss has none',go(await use(near,st,1),'boss'),AUTH],['a sale of the other shop',go(await use(far,st,1)),AUTH],
    ['an unknown bill',go({open_item_id:uuid(),tender_id:st,amount:'1',currency:'XTS'}),AUTH],['another tenant',go(await use(near,st,1),'other'),AUTH]]){const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want+' (got '+x.out+')');}
  await pay('10.5',{order_id:y});await useAdvance('kash',A,await use(near,st,5));await pay('5.5',{order_id:near});
  const e=await F.outOfForce(A,'AllocateOpenItem',async()=>{const v=await bill(1,TARA),vt=(await admin`SELECT t.id FROM pay.tender t JOIN fin.journal j ON j.occurrence_id=t.occurrence_id AND j.effect_slot='pay.customer_advance' WHERE t.party_id=${TARA} AND t.cash_shift_id=${SH} AND t.amount=20`)[0].id,out=await n('its setting has ended','55000:HELD: CUSTOMER_ADVANCE_POLICY_HELD',go(await use(v,vt,'10.5')));await pay('10.5',{order_id:v});return out;});o.policy=e.out;ok(e.ended,'the setting was adopted and is not in force');
});

await test('CA-07',async(o,ok)=>{
  const t=await leave(21),a=await bill(1),k=key('use'),q=await use(a,t,'10.5'),r=await useAdvance('kash',A,q,k);const x=await nw(async()=>{const y=await useAdvance('kash',A,{...q,amount:'10.50'},k);ok(y.replayed&&y.allocation_id===r.allocation_id&&y.command_receipt_id===r.command_receipt_id&&String(y.audit_seq)===String(r.audit_seq),'the stored result');});ok(x.out==='OK'&&effect(x.changed)===NONE,'and nothing moves');
  o.changed=await refusal(()=>useAdvance('kash',A,{...q,amount:'10'},k));o.actor=await refusal(()=>useAdvance('kash2',A,q,k));ok(o.changed==='23505:idempotency_key_reused_with_different_payload'&&o.actor==='23505:idempotency_key_reused_by_another_actor','another amount or person under the key');
  const b=await bill(1),c=await bill(1),qs=[await use(b,t,'10.5'),await use(c,t,'10.5')];o.two=(await Promise.all([['kash',qs[0]],['kash2',qs[1]]].map(([w,z])=>refusal(()=>useAdvance(w,A,z))))).sort();ok(o.two.join()==='23505:customer_advance_used_up,OK'&&await left(t)==='0','one advance for two sales at once: once');
  const rest=await due(b)==='0'?c:b;await pay('10.5',{order_id:rest});
  const t2=await leave(10),d=await bill(1),q2=await use(d,t2,10);o.race=(await Promise.all([refusal(()=>useAdvance('kash2',A,q2)),refusal(()=>pay('10.5',{order_id:d}))])).sort();ok(['23514:cash_tender_nothing_owed','23514:customer_advance_nothing_owed','55000'].some(z=>o.race.some(y=>y.startsWith(z)))&&o.race.includes('OK'),'the advance and new cash for one sale at once: one of them ('+o.race+')');
  const u=await due(d);if(u!=='0')await pay(u,{order_id:d});ok(await due(d)==='0','never below zero');
  const k3=key('adv'),q3=cash(7,{party_id:SALMA,advance_amount:'7'});o.thrice=(await Promise.all([1,2,3].map(()=>tender('kash',A,q3,k3).then(z=>z.replayed?'replay':'new',fmt)))).sort();ok(o.thrice.join()==='new,replay,replay','one key three times: one advance');
});

await test('CA-08',async(o,ok)=>{
  const t=await leave(40),s=await bill(1);await useAdvance('kash',A,await use(s,t,'10.5'));const e=await paper(),q=await give(t,'29.5',{verified_evidence_id:e}),b=[await books(),await expected(SH)],id=await F.askReturn('kash',A,q);
  const [a]=await admin`SELECT action_key k, scope_id=${A.R} r, payload->>'amount' a FROM pol.action_request WHERE id=${id}`;ok(a.k==='RecordVerifiedRefund'&&a.r&&+a.a===29.5,'asked at the root, for the rest');
  for(const v of ['rev1','rev2'])if((await F.vote(v,A,id)).request_state==='APPROVED')break;
  let r;const x=await nw(async()=>{r=await refund('kash',A,{...q,actual_at:iso()});});o.out=x.out;o.changed=effect(x.changed);ok(x.out==='OK'&&o.changed==='tender:1,open_item_allocation:1,journal:1,journal_line:2,command_receipt:1,occurrence:1,audit_record:1','one of each');
  const [z]=await admin`SELECT t.*, trim_scale(t.amount)::text a FROM pay.tender t WHERE id=${r.result_id}`;ok(z.a==='29.5'&&z.direction==='OUTFLOW'&&z.kind==='MANUAL_CASH'&&z.party_id===RAHIM&&z.actor_id===P.kash&&[P.rev1,P.rev2].includes(z.approver_id)&&z.refund_of_advance_id===q.refund_id&&z.refund_of_allocation_id===null&&z.return_id===null&&z.evidence_id===e,'the tender names the advance, the paper and who approved');
  o.lines=await lines(z.occurrence_id);ok(o.lines.join()==='pay.advance_back|CUSTOMER_ADVANCE|29.5|0|here,pay.advance_back|CASH|0|29.5|here','the business owes it no more');
  const f=[await books(),await expected(SH)];ok(+f[0][0]===b[0][0]-29.5&&f[0][1]===b[0][1]&&+f[0][2]===+b[0][2]+29.5&&+f[1]===b[1]-29.5&&await left(t)==='0','out of this drawer');
  const n=no(ok);o.again=await n('again','23505:cash_refund_already_given',()=>refund('kash',A,{...q,verified_evidence_id:undefined}));o.ask=await n('asked again','23505:cash_refund_already_given',()=>F.askReturn('kash',A,q));const v=await bill(1);o.use=await n('used after it went back','23505:customer_advance_used_up',async()=>useAdvance('kash',A,await use(v,t,'10.5')));await pay('10.5',{order_id:v});
});

await test('CA-09',async(o,ok)=>{
  const n=no(ok),t=await leave(60),q=await give(t,60),go=(over={},who='kash')=>()=>refund(who,A,{...q,...over});
  o.none=await n('nobody was asked',APPROVAL,go());o.amount=await n('a part','23514:cash_refund_amount_mismatch',go({amount:'20'}),'60');o.askamount=await n('asked for a part','23514:cash_refund_amount_mismatch',()=>F.askReturn('kash',A,{...q,amount:'20'}),'60');
  o.unknown=await n('unknown','23503:cash_refund_unknown',go({refund_id:uuid()}));const t2=await leave(1,TARA);o.mixed=await n('the cash of another advance','23514:cash_refund_payment_not_of_this_sale',go({original_tender_id:t2}));o.askmixed=await n('asked with it','23503:cash_refund_unknown',()=>F.askReturn('kash',A,{...q,original_tender_id:t2}));
  o.asknob=await refusal(()=>F.askReturn('nob',A,q));ok(o.asknob===AUTH,'who may not ask');o.nob=await n('who may not give',AUTH,go({},'nob'));
  // one of those who had a hand in it approves with another: the approval does not serve
  // and the drawer is no part of the question: it is chosen when the money is given
  const {cash_shift_id:_drawer,...bare}=q;await F.approveReturn('kash',A,bare,['kash2','rev1','rev2']);await X.set({cash_only_into_own_drawer:false});
  o.custodian=await refusal(go({cash_shift_id:SH2}));ok(o.custodian===APPROVAL||o.custodian==='23514:cash_refund_same_person','the approver holds the drawer it comes out of ('+o.custodian+')');await X.set({cash_only_into_own_drawer:true});
  o.other=await n('another person\'s drawer','23514:cash_refund_not_your_drawer',go({cash_shift_id:SH2}));o.cur=await n('another currency','23514:cash_refund_currency_mismatch',go({currency:'XXX'}));const used=await paper();await pay(1,{party_id:TARA,advance_amount:'1',evidence_id:used});o.paper=await n('a paper that was used','23505:cash_refund_paper_used',go({verified_evidence_id:used}));
  const own=await paper();o.otherpaper=await n('a paper nobody approved',APPROVAL,go({verified_evidence_id:own}));const [m]=await admin`SELECT actual_at a FROM pay.tender WHERE id=${t}`;o.early=await n('before the money came','23514:cash_refund_before_cancellation',go({actual_at:new Date(+m.a-1).toISOString()}));
  // the one who took the money does not approve that it goes back, whoever gives it and out of whichever drawer
  const x=(await tender('kash2',A,cash(7,{cash_shift_id:SH2,party_id:TARA,advance_amount:'7',evidence_id:await paper()}))).result_id,y=await give(x,7);await F.approveReturn('kash',A,y,['kash2','rev1','rev2']);
  o.taker=await n('the one who took it approved','23514:cash_refund_same_person',()=>refund('kash',A,y),'approval');await F.approveReturn('kash',A,y);await refund('kash',A,y);ok(await left(x)==='0','two others approved');
  // used in between: what was approved is not what is left
  const s=await bill(1);await useAdvance('kash',A,await use(s,t,'10.5'));o.between=await n('used after the approval','23514:cash_refund_amount_mismatch',go(),'49.5');o.newer=await n('the new rest was not approved',APPROVAL,go({amount:'49.5'}));
  const q2={...q,amount:'49.5'};await F.approveReturn('kash',A,q2);
  const all=await expected(SH);await F.shiftAct(A,X.S,'kash','CLOSE',{amount:all});SH=await F.openShift(A,X.S,'kash',X.a.CASH,'20');o.poor=await n('not enough in the drawer','23514:cash_refund_not_enough_cash',go({...q2,cash_shift_id:SH}));await leave(200,TARA);
  const k=key('give'),q3={...q2,cash_shift_id:SH};o.two=(await Promise.all([1,2,3].map(()=>refund('kash',A,q3,k).then(z=>z.replayed?'replay':'new',fmt)))).sort();ok(o.two.join()==='new,replay,replay'&&await left(t)==='0','approved, the drawer has it: once under one key ('+o.two+')');
});

await test('CA-10',async(o,ok)=>{
  const n=no(ok),t=await leave(50),s=await bill(4);await useAdvance('kash',A,await use(s,t,42));const c=(await F.takeBack('mina',A,{order_id:s,reason:'Synthetic: brought back'})).cancellation_id,back={refund_id:c,original_tender_id:t,amount:'42',currency:'XTS',cash_shift_id:SH},b=await books();
  o.whole=await n('all of the first cash','23514:cash_refund_amount_mismatch',()=>refund('kash',A,{...back,amount:'50'}),'42');await refund('kash',A,back);const f=await books();ok(+f[0]===b[0]-42&&+f[1]===+b[1]+42&&f[2]===b[2]&&await left(t)==='8','the cash of the sale goes back, the advance keeps its 8');
  o.twice=await n('twice','23505:cash_refund_already_given',()=>refund('kash',A,back));
  const p=await bill(3);await useAdvance('kash',A,await use(p,t,8));await pay('23.5',{order_id:p});const [l]=await admin`SELECT id, uom_id FROM com.order_line WHERE order_id=${p}`,rl=(await F.takePart('mina',A,{order_id:p,reason:'Synthetic: one is bad',return_lines:[{original_line_id:l.id,qty:'1',uom_id:l.uom_id,condition:'GOOD',disposition:'RESTOCK'}]}).catch(fmt));o.part=rl;
  ok(rl?.return_id,'a part came back ('+(typeof rl==='string'?rl:'OK')+')');o.most=await n('more than that cash paid','23514:cash_refund_amount_mismatch',()=>refund('kash',A,{refund_id:rl.return_id,original_tender_id:t,amount:'10.5',currency:'XTS',cash_shift_id:SH}),'8');
  await refund('kash',A,{refund_id:rl.return_id,original_tender_id:t,amount:'8',currency:'XTS',cash_shift_id:SH});const [y]=await admin`SELECT x.tender_id t FROM fin.open_item_allocation x JOIN com.customer_order z ON z.open_item_id=x.open_item_id WHERE z.id=${p} AND x.original_allocation_id IS NULL AND x.tender_id<>${t}`;
  await refund('kash',A,{refund_id:rl.return_id,original_tender_id:y.t,amount:'2.5',currency:'XTS',cash_shift_id:SH});ok(await due(p)==='0'&&(await books())[1]===f[1],'8 from the first cash, 2.5 from the second');
});

await test('CA-13',async(o,ok)=>{
  const n=no(ok),t=await leave(50),whole=await bill(2),part=await bill(2);for(const s of [whole,part])await useAdvance('kash2',A,await use(s,t,21));
  const [l]=await admin`SELECT id, uom_id FROM com.order_line WHERE order_id=${part}`,q={order_id:whole,reason:'Synthetic: brought back'},p={order_id:part,reason:'Synthetic: one is bad',return_lines:[{original_line_id:l.id,qty:'1',uom_id:l.uom_id,condition:'GOOD',disposition:'RESTOCK'}]};
  o.hands=(await admin`SELECT com.sale_hands(${A.T}::uuid,${whole}::uuid) h`)[0].h;ok(new Set(o.hands).size===2&&o.hands.includes(P.kash)&&o.hands.includes(P.kash2),'who sold and took the advance, and who used it');
  await F.approveReturn('mina',A,q,['kash2','rev1','rev2']);o.whole=await n('approved by who used the advance','23514:cancel_order_same_person',()=>F.cancel('mina',A,q),'approval');const c=await F.takeBack('mina',A,q);ok(c.cancellation_id,'approved by others it comes back');
  await F.approveReturn('mina',A,p,['kash2','rev1','rev2']);o.part=await n('a part, the same','23514:accept_return_same_person',()=>F.accept('mina',A,p),'approval');const b=await F.takePart('mina',A,p);ok(b.return_id,'approved by others the part comes back');
  // kash2 only took the money, before there was a sale; kash sold and used it
  const t2=(await tender('kash2',A,cash(21,{cash_shift_id:SH2,party_id:RAHIM,advance_amount:'21',evidence_id:await paper()}))).result_id,later=await bill(2);await useAdvance('kash',A,await use(later,t2,21));const z={order_id:later,reason:'Synthetic: brought back'};
  await F.approveReturn('mina',A,z,['kash2','rev1','rev2']);o.taker=await n('approved by who took the advance','23514:cancel_order_same_person',()=>F.cancel('mina',A,z),'approval');const d=await F.takeBack('mina',A,z);
  await refund('kash',A,{refund_id:d.cancellation_id,original_tender_id:t2,amount:'21',currency:'XTS',cash_shift_id:SH});
  for(const [refund_id,amount] of [[c.cancellation_id,'21'],[b.return_id,'10.5']])await refund('kash',A,{refund_id,original_tender_id:t,amount,currency:'XTS',cash_shift_id:SH});
});
await test('CA-11',async(o,ok)=>{
  const t=await leave(25),s=await bill(1),a=await adv(t),si=await itemOf(s),ev=await paper();
  const raw=f=>refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;await f(tx);throw new Error('fine');}));
  const put=(tx,item,tid,amount,occ,slot,orig=null)=>tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id) VALUES (${uuid()},${A.T},1,now(),now(),${item},${occ},${slot},${amount},${orig},${tid})`;
  const O=()=>F.occurrence(A,'fin.open_item_allocation');
  o.nojournal=await raw(async tx=>{const oc=await O();await tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id) VALUES (${uuid()},${A.T},1,now(),now(),${si},${oc},${'pay.advance_use:'+a.id},10.5,NULL,${t}),(${uuid()},${A.T},1,now(),now(),${a.id},${oc},${'pay.advance_used:'+a.id},10.5,NULL,${t})`;});ok(o.nojournal==='23514:open_item_allocation_without_journal','both sides without a journal');
  o.oneside=await raw(async tx=>put(tx,si,t,'10.5',await O(),'x'));ok(o.oneside==='23514:open_item_allocation_without_money','a sale paid out of nothing');
  const t2=await leave(3,TARA),plain=(await pay('10.5',{order_id:s})).result_id;o.another=await raw(async tx=>put(tx,a.id,plain,'1',await O(),'x'));ok(o.another==='23514:open_item_allocation_advance_of_another_tender','the cash of another payment ('+o.another+')');
  const s2=await bill(1);await pay(4,{order_id:s2});const [w]=await admin`SELECT tender_id t FROM fin.open_item_allocation WHERE open_item_id=${await itemOf(s2)}`;const i2=await itemOf(s2);o.same=await raw(async tx=>put(tx,i2,w.t,'1',await O(),'x'));ok(o.same==='23514:open_item_allocation_same_cash_twice','the same cash twice on one sale');await pay('6.5',{order_id:s2});
  const [line]=await admin`SELECT l.id FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id WHERE i.id=${a.id}`,mk=(tx,over)=>tx`INSERT INTO fin.open_item ${tx({id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),entity_id:X.E.E,party_id:RAHIM,journal_line_id:line.id,due_date:'2026-01-01',original_amount:'25',currency:'XTS',state:'OPEN',...over})}`;
  o.bigger=await raw(tx=>mk(tx,{party_id:TARA}));ok(o.bigger==='23514:customer_advance_not_the_rest_of_its_cash','in the name of another ('+o.bigger+')');
  const out=over=>raw(async tx=>{const id=await F.occurrence(A,'pay.tender');await tx`INSERT INTO pay.tender ${tx({id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),occurrence_id:id,tender_slot:'pay.tender',amount:'25',currency:'XTS',kind:'MANUAL_CASH',party_id:RAHIM,direction:'OUTFLOW',actual_at:new Date(),cash_shift_id:SH,actor_id:P.kash,approver_id:P.rev1,basis_digest:'a'.repeat(64),refund_of_advance_id:a.id,...over})}`;});
  for(const [k,v,want] of [['fits',{},'fine'],['more than is left',{amount:'26'},'tender_refund_mismatch'],['a part',{amount:'24'},'tender_refund_mismatch'],['to another',{party_id:TARA},'tender_refund_mismatch'],['approved by the giver',{approver_id:P.kash},''],['approved by who took it',{actor_id:P.kash2,approver_id:P.kash},''],['no approver',{approver_id:null},''],['before it came',{actual_at:new Date('2026-01-01')},''],['coming in',{direction:'INFLOW',approver_id:null},''],['not an advance',{refund_of_advance_id:si},'tender_refund_mismatch']]){const r=o[k]=await out(v);ok(want?r.includes(want):r.startsWith('23514:'),k+': '+r);}
  // an advance that went back is not opened again by link
  const [g]=await admin`SELECT x.id, x.open_item_id i, x.tender_id t, trim_scale(x.amount)::text v FROM fin.open_item_allocation x JOIN pay.tender z ON z.id=x.tender_id AND z.refund_of_advance_id IS NOT NULL LIMIT 1`;o.undo=await raw(async tx=>put(tx,g.i,g.t,g.v,await O(),'x',g.id));ok(o.undo.startsWith('55000:HELD: CUSTOMER_CASH_REVERSAL_HELD'),'given back stays given back');
  // a supplier's side
  const side=await F.inside(A.T,tx=>tx`SELECT api._open_item_position(${A.T}::uuid,${a.id}::uuid)->>'side' s`);ok(side[0].s==='CUSTOMER_ADVANCE','not a bill');
  await A.grant('boss','AllocateOpenItem');await F.grantAt(A,'boss','AllocateOpenItem',X.E.L);const n=no(ok);o.supplier=await n('the supplier\'s route','55000:HELD: ALLOCATION_SIDE_HELD',()=>useAdvance('boss',A,{open_item_id:a.id,tender_id:t,amount:'1',currency:'XTS'}));
  // somebody who buys and sells: what they left stands in no supplier's account, and a cashier reads none
  const KARIM=await F.party('boss',A,[{role_key:'customer'},{role_key:'supplier'}],'Synthetic Karim');await leave(17,KARIM);await F.grantAt(A,'boss','MatchSupplierInvoice',X.B.scope);await F.grantAt(A,'boss','RecordManualBankTender',X.E.L);
  const report=(who,scope,site,kind)=>as(who,tx=>tx`SELECT api.ui_supplier_report(${S(who)},${A.T}::uuid,${scope}::uuid,${X.B.id}::uuid,${site}::uuid,${kind}) r`).then(z=>z[0].r);
  o.report=[];for(const kind of ['supplier_bills','supplier_payables','supplier_payments'])o.report.push((await report('boss',X.B.scope,null,kind)).rows.length);ok(o.report.join()==='0,0,0','no supplier report shows it');
  o.desk=await as('boss',tx=>tx`SELECT api.ui_supplier_payment_desk(${S('boss')},${A.T}::uuid,${X.E.L}::uuid,${X.E.E}::uuid,${KARIM}::uuid) r`).then(z=>z[0].r);ok(!JSON.stringify(o.desk).includes('"17"'),'nor the desk where suppliers are paid');
  o.cashier=await refusal(()=>report('kash',X.S.scope,X.S.id,'supplier_bills'));ok(o.cashier===AUTH,'the right to use an advance at a shop opens no supplier account');
  const seen=await F.inside(B.T,tx=>tx`SELECT count(*)::int n FROM api._customer_advance(${A.T}::uuid,${t}::uuid)`);ok(seen[0].n===0,'the other tenant sees none of it');await leave(1,SALMA);ok(await left(t2)==='3','untouched');
});

await test('CA-12',async(o,ok)=>{
  const b=await books(),items=await admin`SELECT i.id, l.credit_base>0 AS adv FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id JOIN fin.journal j ON j.id=l.journal_id WHERE i.tenant_id=${A.T}`;let bills=0,advances=0;
  for(const z of items){const v=+await F.owed(A,z.id);if(z.adv){ok(v>=0,'no advance below zero');advances+=v;}else bills+=v;}
  o.sum={books:b,bills,advances};ok(advances.toFixed(2)===(-b[2]).toFixed(2),'what is left of every advance is the account');ok(bills.toFixed(2)===(+b[1]).toFixed(2),'the bills are the receivable');
  const [c]=await admin`SELECT trim_scale(sum(CASE direction WHEN 'INFLOW' THEN amount ELSE -amount END))::text n FROM pay.tender WHERE tenant_id=${A.T}`;ok(c.n===b[0],'the cash is what came in less what went out');
  const [j]=await admin`SELECT count(*)::int n FROM (SELECT journal_id FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY 1 HAVING sum(debit_base)<>sum(credit_base)) x`;ok(j.n===0,'every journal balances');
  const r=await F.shiftAct(A,X.S,'kash','CLOSE',{amount:await expected(SH)});ok(r.state==='CLOSED'&&r.difference==='0','counted, the drawer closes without a difference');
});
await finish('b05_customer_advance_postgres');
