// RecordVerifiedRefund, a customer's cash goes back (migration 160 PLACEHOLDER; Master C-262; H-20.3, H-21.2a, H-21.34), receipt key b05_cash_refund_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Bills by CommitOrder (156), money in by RecordCashTender (157), sales
// taken back by CancelOrder (159), the drawers by the private shift engine of 150.
//   CR-01  structure: the command kept its signature, K-1 by the K-130 path, K-5; the constraints of a tender; the second lines.
//   CR-02  a paid sale: tender out, journal, the payment off the bill by link, one receipt, one audit row; the drawer holds less, the receivable is even.
//   CR-03  a bill paid in two parts at two drawers: two steps, each its own amount; from a later shift than the one it came into.
//   CR-04  one payment for several bills: only the part that paid the sale taken back goes back.
//   CR-05  what goes back: another amount (what is owed in DETAIL), twice, a payment of another sale, a sale that stands, nothing paid, another tenant's.
//   CR-06  the drawer: not one's own (both sides of the setting), on hold, closed, too little in it, another shop; the moment: future, before the last event, before the cancellation.
//   CR-07  the approver of the cancellation neither gives the money nor holds the drawer.
//   CR-08  the paper: unknown, another tenant's, used once already; a provider's message is HELD.
//   CR-09  authorization before field refusal; every malformed request, with the member in DETAIL.
//   CR-10  replay, changed payload, another actor; one payment given back at two drawers at once.
//   CR-11  walls: no refund by hand of another amount, person or approver; no reversal without the cash; a supplier's money keeps its own way; tenant isolation.
//   CR-12  what it needs first: a policy.
//   CR-13  at the end: receivable, cash and drawers agree, a counted drawer closes without a difference.
// Usage: node tests/b05-cash-refund-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05cr',['boss','mina','kash','kash2','rina','nob','other']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05cr');
const WRITES=['pay.tender','fin.open_item_allocation','fin.open_item','fin.journal','fin.journal_line','inv.movement','ops.command_receipt','ops.occurrence','aud.audit_record'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='',INVALID='23514:record_verified_refund_request_invalid';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','rina','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),back:await H.routePolicy(o.a,'CancelOrder'),out:await H.routePolicy(o.a,'RecordVerifiedRefund')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId,POLR=worlds.extra.out.policyVersionId,{sell,tender,refund,takeBack}=F;

await test('CR-01',async(o,ok)=>{
  ok(F.isPublic(await F.fn('api.record_verified_refund(text,uuid,jsonb,text)')),'definer-owned, pinned search_path, EXECUTE for the application writer only');
  o.ret=(await admin`SELECT pg_get_function_result('api.record_verified_refund(text,uuid,jsonb,text)'::regprocedure) r`)[0].r;ok(o.ret==='TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)','the result it always promised');
  ok(F.isPrivate(await F.fn('api._cash_refund_request(jsonb)')),'the request helper is private');
  const k=o.k1=await F.k1('RecordVerifiedRefund');ok(k.s==='SUPPORTED'&&k.sk==='MONETARY'&&k.h==='record_verified_refund'&&!k.f&&k.k5==='MANDATORY:{record_verified_refund}','K-1 SUPPORTED MONETARY, no default grant, K-5');
  o.hist=(await admin`SELECT from_state||'>'||to_state||':'||from_migration h FROM iam.grantable_action_history WHERE action_key='RecordVerifiedRefund'`).map(r=>r.h);ok(o.hist.join()==='HELD>SUPPORTED:075','promoted by the K-130 path');
  o.held=(await admin`SELECT string_agg(action_key,',' ORDER BY action_key) h FROM iam.grantable_action WHERE state='HELD' AND action_key IN ('SplitTender','ReverseTenderAllocation')`)[0].h;ok(o.held==='ReverseTenderAllocation,SplitTender','its neighbours stay HELD');
  o.trg=(await admin`SELECT tgrelid::regclass||':'||tgname n FROM pg_trigger WHERE tgname IN ('tender_gives_back_a_payment','check_customer_cash_reversal') AND tgenabled='O' ORDER BY 1`).map(r=>r.n);ok(o.trg.join()==='fin.open_item_allocation:check_customer_cash_reversal,pay.tender:tender_gives_back_a_payment','the second lines');
});

await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const X of [A,B])for(const a of ['CreateSite','CreateLocation'])await X.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);
await A.grant('mina','CancelOrder');await A.grant('kash2','ReviewAction');
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL}),cake=await F.item('boss',A,'Synthetic cake',pcs);
await F.profile('boss',A,X.B,cake,pcs);await sleep(400);await X.stock(cake,pcs,1000,5000);await X.publish([[cake,pcs,'10.50']]);await X.set({customer_credit_allowed:true});
for(const k of ['kash','kash2','rina'])for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund'])await F.grantAt(A,k,a,X.S.scope);await F.grantAt(A,'mina','CancelOrder',X.S.scope);
let SH=await F.openShift(A,X.S,'kash',X.a.CASH);const SH2=await F.openShift(A,X.S,'kash2',X.a.CASH),RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim'),TX=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Tara');
const bill=(qty,over={})=>sell('kash',A,X.order(SH,[[cake,pcs,String(qty)]],{customer_id:RAHIM,...over})).then(r=>r.order_id);
const pay=(order_id,amount,who='kash')=>tender(who,A,{cash_shift_id:who==='kash'?SH:SH2,amount:String(amount),currency:'XTS',order_id}).then(r=>r.result_id);
const undo=(order_id,voters)=>takeBack('mina',A,{order_id,reason:'Synthetic: brought back'},voters).then(r=>r.cancellation_id);
const give=(refund_id,original_tender_id,amount,over={})=>({refund_id,original_tender_id,amount:String(amount),currency:'XTS',cash_shift_id:SH,...over});
const paid=async(qty,who)=>{const o=await bill(qty),t=await pay(o,qty*10.5,who),c=await undo(o);return {o,t,c,amount:qty*10.5,q:over=>give(c,t,qty*10.5,over)};};
const paper=async(Y=A)=>(await H.seedEvidence(Y.T,Y.R,Y.vf,{key:'paper-'+uuid().slice(0,8),body:JSON.stringify({synthetic_refund:uuid()})})).artifact;
const expected=async s=>(await F.position(A,s)).expected;
const no=ok=>async(label,want,f,detail)=>{const x=await nw(f),d=await withDetail(f),w=want+(detail===undefined?'':' ['+detail+']');ok(d===w&&effect(x.changed)===NONE,label+': '+w+(d===w?'':' (got '+d+' '+effect(x.changed)+')'));return d;};

await test('CR-02',async(o,ok)=>{
  const s=await paid(4),b=[await F.balance(X.a.CASH),await F.balance(X.a.CUSTOMER_RECEIVABLE),await expected(SH)];o.before=b;ok(b.join()==='42,-42,142','42 in the drawer, and owed back');
  let r;const q=s.q({actual_at:iso(),verified_evidence_id:await paper()}),x=await nw(async()=>{r=await refund('kash',A,q);});o.out=x.out;o.changed=effect(x.changed);
  ok(x.out==='OK'&&o.changed==='tender:1,open_item_allocation:1,journal:1,journal_line:2,command_receipt:1,occurrence:1,audit_record:1','one of each, no goods');ok(!r.replayed,'new');
  const [t]=await admin`SELECT t.*, trim_scale(t.amount)::text a FROM pay.tender t WHERE id=${r.result_id}`;const [z]=await admin`SELECT * FROM com.order_cancellation WHERE id=${s.c}`;
  ok(t.a==='42'&&t.kind==='MANUAL_CASH'&&t.direction==='OUTFLOW'&&t.party_id===RAHIM&&t.cash_shift_id===SH&&t.actor_id===P.kash&&t.approver_id===z.approver_id&&t.evidence_id===q.verified_evidence_id&&t.actual_at.toISOString()===q.actual_at,'the tender, with the approver of the cancellation');
  const l=await admin`SELECT j.effect_slot s, l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.site_id=${X.S.id} AND l.business_id=${X.B.id} AS here, j.policy_version_id=${POLR} AS pol FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id WHERE j.occurrence_id=${t.occurrence_id} ORDER BY l.line_no`;
  ok(l.map(z=>[Object.keys(X.a).find(k=>X.a[k]===z.a),z.d,z.c].join('|')).join()==='CUSTOMER_RECEIVABLE|42|0,CASH|0|42'&&l.every(z=>z.here&&z.pol&&z.s.startsWith('pay.refund:')),'receivable up, cash down, at the shop');
  const [a]=await admin`SELECT x.*, trim_scale(x.amount)::text v FROM fin.open_item_allocation x WHERE x.occurrence_id=${t.occurrence_id}`;ok(a.original_allocation_id===t.refund_of_allocation_id&&a.tender_id===s.t&&a.v==='42','the payment comes off the bill by link');
  o.after=[await F.balance(X.a.CASH),await F.balance(X.a.CUSTOMER_RECEIVABLE),await expected(SH)];ok(o.after.join()==='0,0,100','the drawer as before the sale, nothing owed either way');
  const [c]=await admin`SELECT result_projection p, scope_id=${X.S.scope} s FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;ok(c.s&&c.p.subject_ref===r.result_id&&c.p.state==='RECORDED'&&c.p.evidence_ids.join()===q.verified_evidence_id&&c.p.effect_refs.length===2,'the result of C-262');
});

await test('CR-03',async(o,ok)=>{
  const n=no(ok),s=await bill(4),a=await pay(s,'30.25'),b=await pay(s,'11.75','kash2'),c=await undo(s);o.all=await n('both at once','23514:cash_refund_amount_mismatch',()=>refund('kash',A,give(c,a,42)),'30.25');
  await F.shiftAct(A,X.S,'kash','CLOSE',{amount:await expected(SH)});SH=await F.openShift(A,X.S,'kash',X.a.CASH);
  await refund('kash',A,give(c,b,'11.75'));await refund('kash',A,give(c,a,'30.25'));ok(await F.balance(X.a.CUSTOMER_RECEIVABLE)==='0','both parts, out of the drawer that is open now');
});

await test('CR-04',async(o,ok)=>{
  const n=no(ok),a=await bill(1,{customer_id:TX}),b=await bill(2,{customer_id:TX}),t=(await tender('kash',A,{cash_shift_id:SH,amount:'31.5',currency:'XTS',party_id:TX,evidence_id:await paper()})).result_id,c=await undo(b);
  o.whole=await n('the whole note','23514:cash_refund_amount_mismatch',()=>refund('kash',A,give(c,t,'31.5')),'21');await refund('kash',A,give(c,t,'21'));const d=await undo(a);await refund('kash',A,give(d,t,'10.5'));ok(await F.balance(X.a.CUSTOMER_RECEIVABLE)==='0','each sale its own part of one payment');
});

await test('CR-05',async(o,ok)=>{
  const n=no(ok),s=await paid(2),z=await paid(1);for(const v of ['20.99','21.01'])o[v]=await n(v,'23514:cash_refund_amount_mismatch',()=>refund('kash',A,s.q({amount:v})),'21');
  o.cross=await n('a payment of another sale','23514:cash_refund_payment_not_of_this_sale',()=>refund('kash',A,give(s.c,z.t,'10.5')));o.cur=await n('another currency','23514:cash_refund_currency_mismatch',()=>refund('kash',A,s.q({currency:'XXX'})));
  const st=await bill(1),t=await pay(st,'10.5');o.stands=await n('a sale that stands','23503:cash_refund_unknown',()=>refund('kash',A,give(st,t,'10.5')));const u=await undo(await bill(1));o.unpaid=await n('nothing was paid','23514:cash_refund_payment_not_of_this_sale',()=>refund('kash',A,give(u,z.t,'10.5')));
  await refund('kash',A,s.q());o.twice=await n('twice','23505:cash_refund_already_given',()=>refund('kash',A,s.q()));const own=(await admin`SELECT id FROM pay.tender WHERE direction='OUTFLOW' ORDER BY created_at DESC LIMIT 1`)[0].id;
  o.chain=await n('the refund itself','23514:cash_refund_payment_not_of_this_sale',()=>refund('kash',A,give(s.c,own,'21')));await refund('kash',A,z.q());
});

let OTHER;
await test('CR-06',async(o,ok)=>{
  const n=no(ok),s=await paid(2);o.mine=await n('another person\'s drawer','23514:cash_refund_not_your_drawer',()=>refund('rina',A,s.q()));await X.set({cash_only_into_own_drawer:false});
  const y=await paid(1);ok(await refusal(()=>refund('rina',A,y.q()))==='OK','the setting off: whoever may');await X.set({cash_only_into_own_drawer:true});
  const before=(await admin`SELECT sold_at t FROM com.customer_order WHERE id=${s.o}`)[0].t.toISOString();o.future=await n('tomorrow','23514:cash_refund_in_future',()=>refund('kash',A,s.q({actual_at:iso(6e5)})));o.before=await n('before it was taken back','23514:cash_refund_before_cancellation',()=>refund('kash',A,s.q({actual_at:before})));
  OTHER=await F.site(A,'owner',X.B,'Second shop');await F.location(A,'owner',OTHER);await F.grantAt(A,'rina','RecordVerifiedRefund',OTHER.scope);const far=await F.openShift(A,OTHER,'rina',X.a.CASH);OTHER.shift=far;
  o.shop=await n('a drawer of another shop','55000:HELD: CASH_REFUND_OTHER_SITE_HELD: this sale was made at another site than the drawer\'s, and every site\'s cash is its own (H-21.2a); re-entry the transfer rule between sites',()=>refund('rina',A,s.q({cash_shift_id:far})));
  const big=await paid(30);
  const poor=await F.openShift(A,X.S,'rina',X.a.CASH,'50');o.little=await n('too little in the drawer','23514:cash_refund_not_enough_cash',()=>refund('rina',A,big.q({cash_shift_id:poor})));await refund('kash',A,big.q());
  const old=iso(-1);await F.shiftAct(A,X.S,'rina','HOLD',{by:'boss'});o.hold=await n('on hold','23514:cash_refund_shift_state',()=>refund('rina',A,s.q({cash_shift_id:poor})));await F.shiftAct(A,X.S,'rina','RELEASE',{by:'owner',basis:{cash_shift_id:poor}});
  o.event=await n('before the drawer\'s last event','23514:cash_refund_before_last_event',()=>refund('rina',A,s.q({cash_shift_id:poor,actual_at:old})));await F.shiftAct(A,X.S,'rina','CLOSE',{amount:await expected(poor)});
  o.closed=await n('closed','23514:cash_refund_shift_state',()=>refund('rina',A,s.q({cash_shift_id:poor})));await refund('kash',A,s.q());
});

await test('CR-07',async(o,ok)=>{
  const n=no(ok),s=await bill(2),t=await pay(s,21),c=await undo(s,['rev1','kash2']),[z]=await admin`SELECT approver_id=${P.kash2} k FROM com.order_cancellation WHERE id=${c}`;
  if(z.k){o.actor=await n('the approver at the drawer','23514:cash_refund_same_person',()=>refund('kash2',A,give(c,t,21,{cash_shift_id:SH2})),'actor');await X.set({cash_only_into_own_drawer:false});
    o.custodian=await n('the approver\'s drawer','23514:cash_refund_same_person',()=>refund('rina',A,give(c,t,21,{cash_shift_id:SH2})),'custodian');await X.set({cash_only_into_own_drawer:true});}
  else{const s2=await bill(2),t2=await pay(s2,21),c2=await undo(s2,['kash2']);o.actor=await n('the approver at the drawer','23514:cash_refund_same_person',()=>refund('kash2',A,give(c2,t2,21,{cash_shift_id:SH2})),'actor');
    await X.set({cash_only_into_own_drawer:false});o.custodian=await n('the approver\'s drawer','23514:cash_refund_same_person',()=>refund('rina',A,give(c2,t2,21,{cash_shift_id:SH2})),'custodian');await X.set({cash_only_into_own_drawer:true});await refund('kash',A,give(c2,t2,21));}
  ok(await refusal(()=>refund('kash',A,give(c,t,21)))==='OK','another cashier gives it back');
});

await test('CR-08',async(o,ok)=>{
  const n=no(ok),s=await paid(1),z=await paid(1),p=await paper(),fp=await paper(B);o.unknown=await n('an unknown paper','23503:cash_refund_evidence_unknown',()=>refund('kash',A,s.q({verified_evidence_id:uuid()})));o.foreign=await n('another tenant\'s','23503:cash_refund_evidence_unknown',()=>refund('kash',A,s.q({verified_evidence_id:fp})));
  o.provider=await n('a provider\'s message','55000:HELD: REFUND_PROVIDER_HELD: RecordVerifiedRefund r1 gives cash back from a drawer; re-entry the payment provider\'s card',()=>refund('kash',A,s.q({provider_message_id:uuid()})));
  await refund('kash',A,s.q({verified_evidence_id:p}));o.used=await n('a paper used once','23505:cash_refund_paper_used',()=>refund('kash',A,z.q({verified_evidence_id:p})));await refund('kash',A,z.q());
});

await test('CR-09',async(o,ok)=>{
  const n=no(ok),s=await paid(1),q=s.q(),wrong={cash_shift_id:SH,x:1};
  for(const [k,f,want] of [['unbound',()=>unbound(tx=>tx`SELECT * FROM api.record_verified_refund(${S('kash')},${A.T}::uuid,${tx.json(q)},${key('u')})`),UNBOUND],['no_grant',()=>refund('nob',A,wrong),AUTH],['who_took_it_back',()=>refund('mina',A,q),AUTH],['unknown_shift',()=>refund('kash',A,{...q,cash_shift_id:uuid()}),AUTH],
    ['foreign_tenant',()=>refund('other',A,q),AUTH],['another_shop',()=>refund('kash',A,{...q,cash_shift_id:OTHER.shift}),AUTH]]){const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want+' (got '+x.out+')');}
  const less=k=>{const z={...q};delete z[k];return z;};
  for(const [k,v,d] of [...['refund_id','original_tender_id','cash_shift_id','amount','currency'].map(k=>['without '+k,less(k),k]),['amount zero',{...q,amount:'0'},'amount'],['amount below zero',{...q,amount:'-1'},'amount'],['amount a number',{...q,amount:10.5},'amount'],['currency small',{...q,currency:'xts'},'currency'],
    ['a day only',{...q,actual_at:'2026-01-01'},'actual_at'],['a paper by name',{...q,verified_evidence_id:'x'},'verified_evidence_id'],['a paper said as null',{...q,verified_evidence_id:null},'verified_evidence_id'],['a provider by name',{...q,provider_message_id:'x'},'provider_message_id'],['an unknown member',{...q,reason:'x'},'reason']])o[k]=await n(k,INVALID,()=>refund('kash',A,v),d);
  for(const v of [[],'x',null])ok((await refusal(()=>refund('kash',A,v))).startsWith(INVALID),'not an object');o.key=await n('a bad key',INVALID,()=>refund('kash',A,q,'a b'));await refund('kash',A,q);
});

await test('CR-10',async(o,ok)=>{
  const n=no(ok),s=await paid(1),k=key('r'),a=await refund('kash',A,s.q(),k),x=await nw(async()=>{const r=await refund('kash',A,s.q({amount:'10.50'}),k);ok(r.replayed&&r.result_id===a.result_id&&r.command_receipt_id===a.command_receipt_id&&String(r.audit_seq)===String(a.audit_seq),'the stored result');});
  ok(x.out==='OK'&&effect(x.changed)===NONE,'a replay writes nothing');o.changed=await n('another amount under the key','23505:idempotency_key_reused_with_different_payload',()=>refund('kash',A,s.q({amount:'10'}),k));o.actor=await n('another person under the key','23505:idempotency_key_reused_by_another_actor',()=>refund('kash2',A,s.q(),k));
  o.two=[];for(let i=0;i<4;i++){const z=await paid(1),r=(await Promise.all([refusal(()=>refund('kash',A,z.q())),refusal(()=>refund('kash2',A,z.q({cash_shift_id:SH2})))])).sort().join();o.two.push(r);ok(r==='23505:cash_refund_already_given,OK','two drawers at once: given back once');}
});

await test('CR-11',async(o,ok)=>{
  const s=await paid(1),[al]=await admin`SELECT id, open_item_id i, tender_id t, trim_scale(amount)::text v FROM fin.open_item_allocation WHERE tender_id=${s.t}`,[c]=await admin`SELECT approver_id a, cancelled_at at FROM com.order_cancellation WHERE id=${s.c}`;
  const raw=over=>refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const id=await F.occurrence(A,'pay.tender'),r={id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),occurrence_id:id,tender_slot:'pay.tender',amount:'10.5',currency:'XTS',kind:'MANUAL_CASH',party_id:RAHIM,
    direction:'OUTFLOW',actual_at:new Date(),evidence_id:null,cash_shift_id:SH,actor_id:P.kash,approver_id:c.a,basis_digest:'0'.repeat(64),refund_of_allocation_id:al.id,...over};await tx`INSERT INTO pay.tender ${tx(r)}`;throw new Error('fine');}));
  for(const [k,v,want] of [['fits',{},'fine'],['less',{amount:'10'},'tender_refund_mismatch'],['to_another',{party_id:TX},'tender_refund_mismatch'],['another_approver',{approver_id:P.boss},'tender_refund_mismatch'],['before_it_was_taken_back',{actual_at:new Date(c.at.getTime()-1)},'tender_refund_mismatch'],['coming_in',{direction:'INFLOW'},'tender_facts_of_one_source'],
    ['no_approver',{approver_id:null},'tender_refund_mismatch'],['no_paper_and_no_payment',{refund_of_allocation_id:null},'tender_facts_of_one_source']]){const r=o[k]=await raw(v);ok(r.includes(want),k+': '+want+' (got '+r+')');}
  o.bare=await refusal(()=>F.inside(A.T,async tx=>{await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const id=await F.occurrence(A,'pay.tender');await tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
    VALUES (${uuid()},${A.T},1,now(),now(),${al.i},${id},'pay.refund:x',${al.v},${al.id},${al.t})`;}));ok(o.bare.startsWith('55000:HELD: CUSTOMER_CASH_REVERSAL_HELD'),'no payment comes off a bill without the cash that goes back');
  const seen=await F.inside(B.T,tx=>tx`SELECT count(*)::int n FROM pay.tender x WHERE x.tenant_id=${A.T}`);ok(seen[0].n===0,'the other tenant sees none of it');await refund('kash',A,s.q());
});

await test('CR-12',async(o,ok)=>{
  o.def=await F.hasDefaultRoute();const n=no(ok),s=await paid(1);
  const [p]=await admin`SELECT to_jsonb(x) j FROM pol.effective_approval_settings(${A.T}::uuid,${A.R}::uuid,'RecordVerifiedRefund',clock_timestamp()) x`;ok(p.j.policy_version_id===POLR,'its own setting is in force');
  if(!o.def){const W=await refusal(()=>F.inside(B.T,tx=>tx`SELECT api._effect_rule(${B.T}::uuid,'RecordVerifiedRefund',clock_timestamp()) r`.then(r=>{if(r[0].r===null)throw new Error('none');})));ok(W.includes('none'),'a tenant without a setting has no rule: the command is HELD there');}
  const x=await F.outOfForce(A,'RecordVerifiedRefund',()=>n('its setting has ended','55000:HELD: CASH_REFUND_POLICY_HELD: no approval policy is in force for RecordVerifiedRefund; re-entry its settings at the tenant root',()=>refund('kash',A,s.q())));
  o.ended=x.out;ok(x.ended,'the setting was adopted and is not in force: HELD, and the default route never stands in for it');
  await refund('kash',A,s.q());
});

await test('CR-13',async(o,ok)=>{
  const [m]=await admin`SELECT trim_scale(sum(CASE direction WHEN 'INFLOW' THEN amount ELSE -amount END))::text net FROM pay.tender WHERE tenant_id=${A.T}`,rec=await F.balance(X.a.CUSTOMER_RECEIVABLE),c=await F.balance(X.a.CASH);
  const [u]=await admin`SELECT trim_scale(coalesce(sum(o.net_amount),0))::text v FROM com.customer_order o WHERE o.tenant_id=${A.T} AND NOT EXISTS (SELECT FROM com.order_cancellation z WHERE z.order_id=o.id)`;
  o.sum={...m,rec,cash:c,stands:u.v};ok(c===m.net&&(+u.v-+m.net).toFixed(4)===(+rec).toFixed(4),'cash is what came in less what went back; owed is the sales that stand less that cash');
  const items=await admin`SELECT z.id, coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a WHERE a.open_item_id=o.open_item_id),0)::float8 v FROM com.order_cancellation z JOIN com.customer_order o ON o.id=z.order_id WHERE z.tenant_id=${A.T}`;
  o.items=items.filter(z=>z.v!==0);ok(items.length>15&&!o.items.length,items.length+': every sale taken back is even with its customer');
  for(const [who,sh] of [['kash',SH],['kash2',SH2]]){const r=await F.shiftAct(A,X.S,who,'CLOSE',{amount:await expected(sh)});ok(r.state==='CLOSED'&&r.difference==='0',who+': counted, it closes without a difference');}
});
await finish('b05_cash_refund_postgres');
