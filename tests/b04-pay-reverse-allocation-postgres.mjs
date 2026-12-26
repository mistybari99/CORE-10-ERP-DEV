// Card W3 #179 (lane L2, C10-PURCHASE), migration 248: C-263 ReverseTenderAllocation r1, what a payment paid of a supplier's bill is taken off that bill again.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. Orders, receipts, bills, bank accounts, documents, payments and the use of an advance are
// made by their public commands (tests/lib-b04.mjs says what is not); a payment in cash by the writer of 151. The writer below the command has its own suite,
// tests/b04-pay-supplier-payment-postgres.mjs.
//   PRA-01 structure   PRA-02 no live marker   PRA-03 the wrong bill, put right   PRA-04 one key, one time   PRA-05 authority   PRA-06 refusals before the approval
//   PRA-07 the second person   PRA-08 a payment in cash   PRA-09 the money afterwards   PRA-10 at the same time   PRA-11 the books at the end   PRA-12 NOT_RUN
// Usage: node tests/b04-pay-reverse-allocation-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep} from './lib-b04.mjs';

const H=await harness('b04pra',['karim','boss','payer','clerk','buyer','shop','setter','third','nob','noroot','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const BACK='ReverseTenderAllocation',PAY='RecordManualBankTender',USE='AllocateOpenItem',BANKACT='RegisterBankAccount',DOC='RegisterBankPaymentEvidence',SHIFT='ManageCashShift',MATCH='MatchSupplierInvoice';
const NO='C1E01:enforcement_held:APPROVAL_INVALID',SAME='23514:payment_same_person [approval]';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','boss','payer','clerk','buyer','shop','setter','third','nob','noroot'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{await H.routePolicy(o.a,'AuthorizePurchase');const pay=await H.routePolicy(o.a,PAY);for(const a of [USE,BACK])await H.routePolicy(o.a,a);await H.routePolicy(o.b,'AuthorizePurchase');return {pay};}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,EA,EA2}=F,POL=worlds.extra.pay.policyVersionId;
await F.grantAt(A,'setter',BANKACT,EA.L);await A.grant('setter',BANKACT);
for(const p of ['payer','rev1','rev2'])for(const a of [DOC,'OpenEvidenceIntent'])await F.grantAt(A,p,a,EA.L);
for(const p of ['clerk','rev1'])await F.grantAt(A,p,MATCH,EA.L);
for(const a of [PAY,USE])for(const p of ['payer','rev1','rev2','third'])await A.grant(p,a);
for(const a of [PAY,USE])for(const p of ['payer','rev2'])await F.grantAt(A,p,a,EA.L);
for(const p of ['boss','rev2','noroot'])await F.grantAt(A,p,BACK,EA.L);for(const p of ['boss','rev1','rev2','third','karim','nob'])await A.grant(p,BACK);await F.grantAt(A,'nob',BACK,EA2.L);
for(const p of ['third','karim'])await A.grant(p,'ReviewAction');
for(const a of [SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,'karim',a,MAIN.scope);
await F.grantAt(B,'other',BACK,F.EB.L);await B.grant('other',BACK);
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)}))));

// req: the request for one allocation of a payment p (a stored result with its paper); ask and vote; take back
const req=(p,k=0,over={})=>({allocation_id:p.allocations[k].allocation_id,reversal_amount:p.allocations[k].amount,currency:'XTS',reason:'Synthetic: it was another bill',evidence_id:p.evidence_id,allocation_kind:'FIN_OPEN_ITEM',...over});
const plan=async(q,X=A)=>(await admin`SELECT api._allocation_reversal_plan(${X.T}::uuid,api._allocation_reversal_request(${admin.json({...q,review_id:uuid()})}::jsonb)-'review_id') p`)[0].p;
const approve=async(who,q,reviewers)=>{const p=await plan(q);await F.approve(A,who,BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const back=(who,q,ik=key('pra'),X=A)=>as(who,tx=>tx`SELECT * FROM api.reverse_tender_allocation(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));
let BANK,LED;
const paid=async(pairs,{reviewers=['rev2','third'],...o}={})=>{const q=await F.payment(BANK,pairs,o);await F.payApproved(q,{reviewers});return {...await F.projection(await F.pay('payer',A,q)),evidence_id:q.evidence_id};};
const bal=()=>Promise.all([LED,F.ACC.a.AP,F.ACC.a.ADV].map(F.balance)).then(r=>r.map(Number));
const useReq=(open_item_id,tender_id,amount)=>({open_item_id,tender_id,amount:String(amount),currency:'XTS'});
const ROWS={'fin.journal':2,'fin.journal_line':4,'fin.open_item':1,'fin.open_item_allocation':1,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};

// ======================================================================== structure
await test('PRA-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const c=await fn('api.reverse_tender_allocation(text,uuid,jsonb,text)');ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,'the command: definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const s of ['api._allocation_reversal_plan(uuid,jsonb)','api._reverse_supplier_payment_allocation(uuid,uuid,uuid,timestamptz,jsonb,jsonb)']){const p=await fn(s);ok(p.owner==='c10_definer'&&p.cfg.includes('pg_catalog')&&!p.app&&!p.reader&&!p.pub,s+': private');}
  o.k=(await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT string_agg(h.from_state||'>'||h.to_state||':'||h.from_migration,',') FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key=${BACK}`).map(r=>[r.a,r.sk,r.s,r.f,r.hist,r.k5]);
  ok(JSON.stringify(o.k)===JSON.stringify([[BACK,'MONETARY','SUPPORTED',false,'HELD>SUPPORTED:069','MANDATORY:{reverse_tender_allocation}']]),'the key of 087 is promoted, no default grant | '+JSON.stringify(o.k));
});

// ======================================================================== no live marker
await test('PRA-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const q={allocation_id:uuid(),reversal_amount:'1',currency:'XTS',reason:'x',evidence_id:uuid(),allocation_kind:'FIN_OPEN_ITEM'};
  await refused(o,ok,'without the marker',()=>back('boss',q),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: '+BACK);
});
await H.normalMode();await F.open();
LED=await F.account(A.T,EA.E,'10-'+uuid().slice(0,6),'ASSET');BANK=(await F.newBank('setter',A,F.bankReq(EA,LED))).result_id;

// ======================================================================== the wrong bill, put right
let W1;
await test('PRA-03',async(o,ok)=>{
  const wrong=await F.payable(),right=await F.payable(),p=await paid([[wrong,250]]),b0=await bal(),q=req(p),k=key('first');
  const pl=o.plan=await approve('boss',q,['rev2','third']);
  ok(pl.amount==='250'&&pl.open_item_id===wrong&&pl.tender_id===p.tender_id&&pl.bill_outstanding_after==='600'&&pl.advance_account_id===F.ACC.a.ADV,'the plan: 250 comes off the bill, which owes its 600 again');
  ok(pl.recorded_by===P.payer&&pl.paper_by===P.payer&&pl.paid_by===null&&pl.bills_entered_by.join()===P.clerk,'and names who had a hand in the payment and the bill');
  let v;const x=await nw(async()=>{v=await back('boss',q,k);});o.changed=x.changed;W1={p,q,k,v,wrong,right};
  ok(x.out==='OK'&&same(writes(x.changed),ROWS),'two journals, the reversal, the advance, one approval spent, one receipt, occurrence and audit row | '+x.out+' '+JSON.stringify(writes(x.changed)));
  const b1=await bal();ok(b1[0]===b0[0]&&b1[1]-b0[1]===-250&&b1[2]-b0[2]===250,'the bank does not move; the payable and the advance rise by 250');
  const r=o.projection=await F.projection(v);W1.r=r;ok(r.allocation_id===v.allocation_id&&r.original_allocation_id===q.allocation_id&&r.advance.amount==='250'&&r.tender_id===p.tender_id&&r.reason===q.reason&&r.evidence_id===p.evidence_id&&r.state==='REVERSED','the stored result: the reversal, its original, the advance, the reason and the paper');
  const bill=await F.position(A,wrong),adv=await F.position(A,r.advance.open_item_id);
  ok(bill.state==='OPEN'&&bill.outstanding==='600'&&adv.side==='RECEIVABLE'&&adv.outstanding==='250'&&adv.party_id===F.MILL&&adv.site_id===MAIN.id&&adv.business_id===F.BAKERY.id,'the bill is open again; the supplier owes 250 at the same business and shop');
  const j=o.link=(await admin`SELECT j.original_journal_id IS NOT NULL linked, (j.original_journal_id=(SELECT j0.id FROM fin.journal j0 JOIN pay.tender t ON t.occurrence_id=j0.occurrence_id WHERE t.id=${p.tender_id})) its FROM fin.journal j WHERE j.id=${r.reversal_journal_id}`)[0];ok(j.linked&&j.its,'the reversal is linked to the payment\'s own journal');
  const u=useReq(right,p.tender_id,250);await F.useApproved(u,{reviewers:['rev2','third']});await F.use('payer',A,u);const b2=await bal();
  ok((await F.position(A,right)).outstanding==='350'&&(await F.position(A,r.advance.open_item_id)).outstanding==='0'&&b2[0]===b0[0]&&b2[1]===b0[1]&&b2[2]===b0[2],'C-202 puts the 250 on the right bill: the three accounts stand where they stood after the payment');
  const [a]=await admin`SELECT a.actor_id=${P.boss} who, a.scope_id=${EA.L} sc, a.seq::text seq FROM aud.audit_record a WHERE a.subject_id=${v.allocation_id} AND a.action_key=${BACK}`;ok(a.who&&a.sc&&a.seq===String(v.audit_seq),'the audit row names the person and the legal entity');
});

// ======================================================================== one key, one time
await test('PRA-04',async(o,ok)=>{
  const {q,k,v}=W1;let z;const again=await nw(async()=>{z=await back('boss',{...q,allocation_id:q.allocation_id.toUpperCase(),reversal_amount:q.reversal_amount+'.00'},k);});
  ok(again.out==='OK'&&z.replayed&&z.allocation_id===v.allocation_id&&z.audit_seq===v.audit_seq&&empty(writes(again.changed)),'the same key and request, spelled otherwise: the stored answer | '+again.out);
  await refused(o,ok,'the same key, another reason',()=>back('boss',{...q,reason:'something else'},k),'23505:idempotency_key_reused_with_different_payload');
  await refused(o,ok,'the same key by another person',()=>back('rev2',q,k),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same allocation under a new key',()=>back('boss',q),'23505:allocation_reversal_already_reversed');
  await refused(o,ok,'the reversal itself',()=>back('boss',{...q,allocation_id:v.allocation_id}),'23514:allocation_reversal_of_reversal');
  const [u]=await admin`SELECT a.id, trim_scale(a.amount)::text n FROM fin.open_item_allocation a WHERE a.tender_id=${W1.p.tender_id} AND a.open_item_id=${W1.right}`;
  await refused(o,ok,'the use of an advance',()=>back('boss',{...q,allocation_id:u.id,reversal_amount:u.n}),'55000:HELD: ADVANCE_USE_REVERSAL_HELD');
  // paid again after it was taken back: that payment can be taken back too
  const p=await paid([[W1.wrong,250]]),q2=req(p);await approve('boss',q2,['rev2','third']);ok(!(await back('boss',q2)).replayed&&(await F.position(A,W1.wrong)).outstanding==='600','the same bill paid again and taken back again');
});

// ======================================================================== authority
let P2;
await test('PRA-05',async(o,ok)=>{
  P2=await paid([[await F.payable(),40],[await F.payable(),60]]);const q=req(P2);await approve('boss',q,['rev2','third']);
  await refused(o,ok,'no right at all',()=>back('clerk',q),AUTH);await refused(o,ok,'the right at another legal entity',()=>back('nob',q),AUTH);
  await refused(o,ok,'an allocation that does not exist, in the same words',()=>back('boss',{...q,allocation_id:uuid()}),AUTH);
  await refused(o,ok,'another workspace\'s allocation',()=>back('other',q,key('x'),B),AUTH);await refused(o,ok,'somebody of another workspace here',()=>back('other',q),AUTH);
  await refused(o,ok,'an unbound session',()=>w`SELECT * FROM api.reverse_tender_allocation(${S('boss')},${A.T}::uuid,${w.json(q)},${key('u')})`,UNBOUND);
  await refused(o,ok,'an unbound session learns nothing of the form either',()=>w`SELECT * FROM api.reverse_tender_allocation(${S('boss')},${A.T}::uuid,${w.json([])},${key('u')})`,UNBOUND);
  await refused(o,ok,'the right at the legal entity but not at the root, where money is approved',()=>back('noroot',q),AUTH);
  await F.whileSuspended(A,()=>refused(o,ok,'a suspended workspace',()=>back('boss',q),'55000:HELD: tenant not ACTIVE'));
  const v=await back('boss',q);const [m]=[await F.position(A,P2.allocations[1].open_item_id)];ok(!v.replayed&&m.outstanding===String(600-Number(P2.allocations[1].amount)),'one of two bills is taken back, the other stays paid');
});

// ======================================================================== refusals before the approval
await test('PRA-06',async(o,ok)=>{
  const q=req(P2,1),BAD='23514:allocation_reversal_request_invalid',r=async(l,over,want)=>{const z={...q,...over};for(const k of Object.keys(z))if(z[k]===undefined)delete z[k];const x=await nw(()=>back('boss',z)),s=await why(()=>back('boss',z));o[l]=s;ok(s.startsWith(want)&&empty(writes(x.changed)),l+': '+want+' | '+s);};
  await r('a field missing',{reason:undefined},BAD+' [reason]');await r('an empty reason',{reason:''},BAD+' [reason]');await r('an unknown field',{note:'x'},BAD+' [request: unknown key]');await r('a review named by the caller',{review_id:uuid()},BAD+' [request: unknown key]');
  await r('an empty paper',{evidence_id:null},BAD+' [evidence_id]');await r('an unknown kind',{allocation_kind:'OTHER'},BAD+' [allocation_kind]');await r('nothing at all',{reversal_amount:'0'},BAD+' [reversal_amount');
  for(const [l,z] of [['a list',[]],['null',null]])await refused(o,ok,'a request that is '+l,()=>as('boss',tx=>tx`SELECT * FROM api.reverse_tender_allocation(${S('boss')},${A.T}::uuid,${z===null?null:tx.json(z)}::jsonb,${key('x')})`),'23514:reverse_tender_allocation_request_invalid');
  await refused(o,ok,'a key with a space',()=>back('boss',q,'a b'),'23514:reverse_tender_allocation_request_invalid');
  await r('a customer\'s order line',{allocation_kind:'PAY_TENDER_LINE'},'55000:HELD: PAYMENT_TENDER_LINE_HELD');
  await r('the paper of another payment',{evidence_id:W1.p.evidence_id},'23514:allocation_reversal_evidence_not_of_payment');await r('a paper that does not exist',{evidence_id:uuid()},'23514:allocation_reversal_evidence_not_of_payment');
  await r('another currency',{currency:'XTT'},'23514:allocation_reversal_currency_mismatch');await r('more than was paid',{reversal_amount:q.reversal_amount+'.01'},'23514:allocation_reversal_above_original');await r('a part',{reversal_amount:String(Number(q.reversal_amount)-0.01)},'55000:HELD: PAYMENT_PARTIAL_REVERSAL_HELD');
  await r('nobody approved',{},NO);
  const role=when=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account_role_assignment SET effective_from=${when} WHERE entity_id=${EA.E} AND role_key='SUPPLIER_ADVANCE'`;}),[{f:since}]=await admin`SELECT effective_from f FROM fin.account_role_assignment WHERE entity_id=${EA.E} AND role_key='SUPPLIER_ADVANCE'`;
  await role(new Date(Date.now()+3_600_000));try{await r('no account for what suppliers owe',{},'55000:HELD: ACCOUNT_ROLE_UNASSIGNED');}finally{await role(since);}
  // an approval is for one request: word for word
  await approve('boss',q,['rev2','third']);await r('approved with another reason',{reason:'another reason'},NO);ok(!(await back('boss',q)).replayed,'the approved request is recorded');
});

// ======================================================================== the second person
await test('PRA-07',async(o,ok)=>{
  const t=async(label,p,reviewers,want,who='boss')=>{const q=req(p);await approve(who,q,reviewers);const x=await nw(()=>back(who,q)),s=x.out==='OK'?'OK':await why(()=>back(who,q));o[label]=s;ok(s===want&&(want==='OK'||empty(writes(x.changed))),label+': '+want+' | '+s);return q;};
  const mine=await F.payable({},'rev1'),plain=await F.payable();
  await t('approved by the one who entered the bill, first',await paid([[mine,10]]),['rev1','rev2'],SAME);await t('and last',await paid([[mine,11]]),['rev2','rev1'],SAME);
  await t('approved by the one who registered the bank\'s document',await paid([[plain,12]],{who:'rev2',reviewers:['rev1','third']}),['third','rev2'],SAME);
  // recorded by rev2: the document is the payer's
  const q=await F.payment(BANK,[[plain,13]]);await F.payApproved(q,{who:'rev2',reviewers:['rev1','third']});const p={...await F.projection(await F.pay('rev2',A,q)),evidence_id:q.evidence_id};
  await t('approved by the one who recorded the payment',p,['rev2','third'],SAME);const again=req(p);await sleep(5);await approve('boss',again,['rev1','third']);
  o.later=await why(()=>back('boss',again));ok(o.later==='OK','the same, approved by two who had no hand in it: the sound approval is found | '+o.later);
  await t('those who approved the payment may approve this too',await paid([[plain,14]],{reviewers:['rev1','third']}),['rev1','third'],'OK');
  const own=req(await paid([[plain,15]],{reviewers:['rev1','third']}));await approve('boss',own,['rev2','third']);await refused(o,ok,'recorded by one who approved it',()=>back('rev2',own),NO);
  const half=req(await paid([[plain,16]]));await approve('boss',half,['rev2']);await refused(o,ok,'one of two reviewers',()=>back('boss',half),NO);
});

// ======================================================================== a payment in cash (the writer of 151; it has no command here)
await test('PRA-08',async(o,ok)=>{
  const CASH=await F.account(A.T,EA.E,'10-'+uuid().slice(0,6),'ASSET');await F.role('setter',A,EA,'CASH_ON_HAND',CASH);await sleep(20);
  const at=()=>new Date().toISOString(),drawer=async(action,n)=>{const r={site_id:MAIN.id,custodian_id:P.karim,action,actual_at:at(),currency:'XTS',...(n===undefined?{}:{counted_amount:String(n)})};return F.projection(await F.shift('karim',A,{...r,evidence_id:await F.sheet('karim',SHIFT,r)}));};
  const s=await drawer('OPEN',1000),bill=await F.payable();await sleep(60);const O=uuid(),paper=(await H.seedEvidence(A.T,A.R,A.vf,{key:'voucher-'+uuid().slice(0,8),body:JSON.stringify({synthetic_cash_voucher:uuid()})})).artifact;
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.boss},now(),now(),'RECORDED')`;
  const r=o.paid=(await admin`SELECT api._post_supplier_cash_payment(${A.T}::uuid,${O}::uuid,${P.boss}::uuid,${P.third}::uuid,${POL}::uuid,${admin.json({site_id:MAIN.id,custodian_id:P.karim,party_id:F.MILL,amount:'200',currency:'XTS',actual_at:at(),evidence_id:paper})}::jsonb,
    ${admin.json([{open_item_id:bill,amount:'200'}])}::jsonb,'{}'::jsonb) r`)[0].r,held=async()=>(await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return tx`SELECT api._cash_shift_position(${A.T}::uuid,${r.cash_shift_id}::uuid) r`;}))[0].r.expected_amount;
  const p={...r,evidence_id:paper},c0=await F.balance(CASH),h0=await held(),q=req(p),pl=await approve('boss',q,['karim','rev2']);ok(pl.paid_by===P.karim,'the plan names the cashier whose drawer paid');
  o.cashier=await why(()=>back('boss',q));ok(o.cashier===SAME,'approved by the cashier whose drawer paid | '+o.cashier);
  await sleep(5);await approve('boss',q,['rev1','rev2']);const v=await F.projection(await back('boss',q));
  ok((await F.position(A,bill)).outstanding==='600'&&v.advance.amount==='200'&&await F.balance(CASH)===c0&&await held()===h0&&s.site_id===MAIN.id,'the bill is open again and the supplier owes 200; neither the cash account nor what the drawer should hold moves');
});

// ======================================================================== the money afterwards
await test('PRA-09',async(o,ok)=>{
  const bill=await F.payable(),p=await paid([[bill,77]]);const q=req(p);await approve('boss',q,['rev2','third']);await back('boss',q);
  const u=useReq(bill,p.tender_id,78);o.more=await why(()=>F.usePlan(A,u));ok(o.more.startsWith('23514:allocate_open_item_above_advance'),'what was taken back is the whole of the advance, no more | '+o.more);
  const z=await F.usePlan(A,{...u,amount:'77'});ok(z.uses.length===1&&z.bill_outstanding_after==='523','and can pay the same bill again if it was right after all');
  // the rule of C-202 for the right bill: nobody who entered it approved the payment
  const wrong=await F.payable(),theirs=await F.payable({},'rev1'),p1=await paid([[wrong,18]],{reviewers:['rev1','third']}),q1=req(p1);await approve('boss',q1,['rev2','third']);await back('boss',q1);
  const u1=useReq(theirs,p1.tender_id,18);await F.useApproved(u1,{reviewers:['rev2','third']});o.rule=await why(()=>F.use('payer',A,u1));ok(o.rule==='23514:payment_same_person [approval of the payment]','the right bill was entered by one who approved the payment: C-202 refuses, the money waits | '+o.rule);
  const u2=useReq(wrong,p1.tender_id,18);await F.useApproved(u2,{reviewers:['rev2','third']});ok(!(await F.use('payer',A,u2)).replayed,'and goes to a bill of somebody else');
  // more decimals than an approval of money carries
  const p2=await paid([[bill,'10.1234567']],{amount:'11'}),q2=req(p2);await refused(o,ok,'seven decimals',()=>back('boss',q2),'23514:allocation_reversal_amount_not_enforceable');
  // the plan by itself names the clerk, whatever the caller's tenant context is
  const q3=req(await paid([[bill,19]]));o.bare=(await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','',true)`;await tx`SET LOCAL ROLE c10_definer`;return tx`SELECT api._allocation_reversal_plan(${A.T}::uuid,api._allocation_reversal_request(${tx.json({...q3,review_id:uuid()})}::jsonb)-'review_id') p`;}))[0].p;
  ok(o.bare.bills_entered_by.join()===P.clerk&&o.bare.recorded_by===P.payer,'asked outside the tenant\'s context, the plan still names who entered the bill');
  // a business with its own account for what suppliers owe: the advance goes there
  const own=await F.account(A.T,EA.E,'15-'+uuid().slice(0,6),'ASSET'),sweet=await F.payable({s:F.SWEET}),p4=await paid([[sweet,23]]);
  await F.roleReviewed('setter',EA,'SUPPLIER_ADVANCE',own,{business_id:F.SWEETS.id,effective_from:iso(2500)});await sleep(2700);const q4=req(p4),pl=await approve('boss',q4,['rev2','third']);await back('boss',q4);
  ok(pl.advance_account_id===own&&await F.balance(own)==='23','the business\'s own advance account takes the 23');
});

// ======================================================================== at the same time
await test('PRA-10',async(o,ok)=>{
  const a=req(await paid([[await F.payable(),20]]));await approve('boss',a,['rev2','third']);const k=key('same'),r=await settle([1,2,3].map(()=>back('boss',a,k)));o.key=r.map(x=>x.e??x.v.replayed);ok(r.every(x=>x.v)&&new Set(r.map(x=>x.v.allocation_id)).size===1,'one key sent three times: one reversal | '+o.key);
  const b=req(await paid([[await F.payable(),21]]));await approve('boss',b,['rev2','third']);const z=await settle([back('boss',b),back('boss',b)]);o.twice=z.map(x=>x.e??'OK').sort();ok(o.twice.filter(x=>x==='OK').length===1&&o.twice.some(x=>x.startsWith('23505:allocation_reversal_already_reversed')),'one allocation under two keys: one counts | '+o.twice);
  // reversals beside payments of the same bill and beside other reversals
  const bill=await F.payable(),ps=[];for(let i=0;i<3;i++)ps.push(await paid([[bill,30+i],[await F.payable(),5]]));const jobs=[];
  for(const p of ps){const q=req(p,p.allocations.findIndex(x=>x.open_item_id===bill));await approve('boss',q,['rev2','third']);jobs.push(()=>back('boss',q));}
  for(let i=0;i<3;i++){const q=await F.payment(BANK,[[bill,40+i],[await F.payable(),5]]);await F.payApproved(q,{reviewers:['rev2','third']});jobs.push(()=>F.pay('payer',A,q));}
  const m=await settle(jobs.map(f=>f()));o.mix=[...new Set(m.map(x=>x.e??'OK'))];ok(o.mix.join()==='OK'&&(await F.position(A,bill)).outstanding===String(600-123),'three reversals and three payments of one bill at once: all take effect | '+o.mix);
});

// ======================================================================== the books at the end
await test('PRA-11',async(o,ok)=>{
  o.books=(await admin`SELECT (SELECT trim_scale(-sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${LED}) bank, (SELECT trim_scale(sum(t.amount))::text FROM pay.tender t WHERE t.bank_account_id=${BANK}) paid,
      (SELECT trim_scale(sum(l.credit_base-l.debit_base))::text FROM fin.journal_line l WHERE l.account_id=${F.ACC.a.AP}) payable, (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${F.ACC.a.ADV}) advance`)[0];
  const open=o.open=await admin`SELECT l.account_id a, trim_scale(sum(i.original_amount-coalesce(x.n,0)))::text n, bool_or(i.original_amount<coalesce(x.n,0)) bad FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id
      LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) n FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) x ON true WHERE i.entity_id=${EA.E} GROUP BY 1`,by=id=>open.find(x=>x.a===id)?.n;
  ok(o.books.bank===o.books.paid&&Number(o.books.paid)>500,'what left the bank in the ledger is exactly what was paid, however often it was taken off a bill');ok(o.books.payable===by(F.ACC.a.AP)&&o.books.advance===by(F.ACC.a.ADV)&&open.every(x=>!x.bad),'payable account = open bills, advance account = open advances, nothing below zero');
  const [z]=await admin`SELECT count(*)::int n FROM (SELECT j.id FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id GROUP BY j.id, l.site_id HAVING sum(l.debit_base-l.credit_base)<>0) x`;ok(z.n===0,'every journal balances in its shop');
});

notRun('PRA-12','Not built: a payment recorded with a wrong amount, or one that never happened (the money itself is not corrected here); a part of an allocation; taking back the use of an advance; what a customer paid; what the application reads to ask for the approval (api.ui_b04_effect_basis, api._ui_involved) and a screen; real papers.',
  ['a control ruling on correcting a payment itself','PAYMENT_PARTIAL_REVERSAL_HELD','ADVANCE_USE_REVERSAL_HELD','C-262 RecordVerifiedRefund (B05)','C10-CONNECT and lane L3','Operational Activation']);
await finish('b04_pra_postgres');
