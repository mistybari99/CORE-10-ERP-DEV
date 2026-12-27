// Card K-213 (lane L2, C10-PURCHASE), migration 260: C-329 ReverseSupplierPayment r1, a whole payment to a supplier taken back, because the money came back or because it was written wrong.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. Orders, receipts, bills, bank accounts, documents, drawers, payments (C-261, C-328), bills taken off
// a payment (C-263) and the use of an advance (C-202) are made by their public commands (tests/lib-b04.mjs says what is not).
//   PRP-01 structure   PRP-02 no live marker   PRP-03 the request   PRP-04 written wrong at a bank, and the right one with the same reference   PRP-05 the bank sent it back
//   PRP-06 cash that came back   PRP-07 cash written wrong   PRP-08 one key, one time   PRP-09 authority   PRP-10 refusals before the approval   PRP-11 the second person
//   PRP-12 at the same time   PRP-13 the table and the reference by themselves   PRP-14 the books at the end   PRP-15 NOT_RUN
// Usage: node tests/b04-pay-reverse-payment-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep,sha} from './lib-b04.mjs';

const H=await harness('b04prp',['karim','rahim','boss','payer','clerk','buyer','shop','setter','third','nob','noroot','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const BACK='ReverseSupplierPayment',OFF='ReverseTenderAllocation',PAY='RecordManualBankTender',CASH='PaySupplierInCash',USE='AllocateOpenItem',EXP='RecordOperatingExpense',BANKACT='RegisterBankAccount',DOC='RegisterBankPaymentEvidence',VOUCHER='RegisterExpenseEvidence',SHIFT='ManageCashShift',MATCH='MatchSupplierInvoice';
const NO='C1E01:enforcement_held:APPROVAL_INVALID',SAME='23514:payment_same_person [approval]',X0='supplier_payment_reversal_',CONTRACT='k213.reverse-supplier-payment.synthetic.r1';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','boss','payer','clerk','buyer','shop','setter','third','nob','noroot'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{for(const a of ['AuthorizePurchase',PAY,USE,OFF,CASH,BACK,EXP])await H.routePolicy(o.a,a);await H.routePolicy(o.b,'AuthorizePurchase');}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,EA,EA2}=F;
await F.grantAt(A,'setter',BANKACT,EA.L);await A.grant('setter',BANKACT);
for(const p of ['payer','rev1','rev2'])for(const a of [DOC,'OpenEvidenceIntent'])await F.grantAt(A,p,a,EA.L);
for(const a of [PAY,USE,OFF,BACK])for(const p of ['boss','payer','rev1','rev2','third','karim','rahim'])await A.grant(p,a);
for(const a of [PAY,USE,OFF])for(const p of ['boss','payer','rev2'])await F.grantAt(A,p,a,EA.L);
for(const p of ['boss','rev2','third','noroot'])await F.grantAt(A,p,BACK,EA.L);await F.grantAt(A,'nob',BACK,EA2.L);await A.grant('nob',BACK);
for(const p of ['third','karim','rahim','payer','boss'])await A.grant(p,'ReviewAction');await F.grantAt(A,'clerk',MATCH,EA.L);
for(const s of [MAIN,BRANCH])for(const p of ['karim','rahim','boss','rev1','third'])for(const a of [CASH,EXP,VOUCHER,SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,s.scope);
for(const p of ['karim','boss','rev1','rev2','third'])for(const a of [CASH,EXP])await A.grant(p,a);
await F.grantAt(B,'other',BACK,F.EB.L);await B.grant('other',BACK);
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)}))));
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing

// ---------------------------------------------------------------- the payments: from the bank, and out of a drawer
let BANK,LED,BANK2,LED2,CASHACC,RENT,nr=0;const ref=()=>'BACK-'+(++nr);
const asked=(who,action,p,reviewers)=>F.approve(A,who,action,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);
const paid=async(pairs,{reviewers=['rev2','third'],...o}={})=>{const q=await F.payment(BANK,pairs,o);await F.payApproved(q,{reviewers});return {...await F.projection(await F.pay('payer',A,q)),q};};
const intent=(who,s,text,over)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${A.T}::uuid,${tx.json({scope_id:s,intent_key:'k-'+uuid().slice(0,12),target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one)).then(r=>r.intent_id);
const artifact=(who,s,id,text,over)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${A.T}::uuid,${tx.json({scope_id:s,subject_id:id,quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha(text),captured_at:iso(-1000),
  source_description:'SYNTHETIC document (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
const voucher=async(who,request,s=MAIN)=>{const t=JSON.stringify({schema:'k212.supplier-cash-voucher.synthetic.r1',label:'SYNTHETIC supplier cash voucher (NOT OPERATIONAL)',request});
  return artifact(who,s.scope,await intent(who,s.scope,t,{intent_kind:'SUPPLIER_CASH',target_key:'supplier_cash_payment',version_key:'k212-r1'}),t,{kind:'SUPPLIER_CASH_VOUCHER',subject_kind:'SUPPLIER_CASH_INTENT'});};
const cash=async(pairs,{amount,s=MAIN,by='boss',cashier='karim',who='boss',reviewers=['rev2','third'],actual_at=at()}={})=>{const r={site_id:s.id,custodian_id:P[cashier],party_id:F.MILL,amount:String(amount??pairs.reduce((n,[,a])=>n+Number(a),0)),currency:'XTS',actual_at,
    allocations:pairs.map(([open_item_id,a])=>({open_item_id,amount:String(a)}))},q={...r,evidence_id:await voucher(by,r,s)};
  await asked(who,CASH,(await admin`SELECT api._supplier_in_cash_plan(${A.T}::uuid,api._supplier_in_cash_request(${admin.json(q)}::jsonb)) p`)[0].p,reviewers);
  return {...await F.projection(await as(who,tx=>tx`SELECT * FROM api.pay_supplier_in_cash(${S(who)},${A.T}::uuid,${tx.json(q)},${key('psc')})`.then(one))),q};};
const drawer=async(who,action,n,s=MAIN)=>{const r={site_id:s.id,custodian_id:P[who],action,actual_at:at(),currency:'XTS',...(n===undefined?{}:{counted_amount:String(n)})};return F.shift(who,A,{...r,evidence_id:await F.sheet(who,SHIFT,r,{s})});};
const pos=id=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._cash_shift_position(${A.T}::uuid,${id}::uuid) r`)[0].r;});
// every bill comes off the payment (C-263): its money is the supplier's advance
const off=async(p,{who='boss',reviewers=['rev2','third']}={})=>{for(const a of p.allocations){const q={allocation_id:a.allocation_id,reversal_amount:a.amount,currency:'XTS',reason:'Synthetic: before the payment is taken back',evidence_id:p.q.evidence_id,allocation_kind:'FIN_OPEN_ITEM'};
    await asked(who,OFF,(await admin`SELECT api._allocation_reversal_plan(${A.T}::uuid,api._allocation_reversal_request(${admin.json({...q,review_id:uuid()})}::jsonb)-'review_id') p`)[0].p,reviewers);
    await as(who,tx=>tx`SELECT * FROM api.reverse_tender_allocation(${S(who)},${A.T}::uuid,${tx.json(q)},${key('off')})`);}return p;};
const onAccount=(amount,o={})=>paid([],{amount,site_id:MAIN.id,...o});
// ---------------------------------------------------------------- the bank's document of money that came in, and the command
const doc=async(p,{who='payer',scope=EA.L,...over}={})=>{const t=JSON.stringify({schema:'k185.bank-return-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:BANK,external_ref:ref(),amount:p.totals.tender,currency:'XTS',actual_at:at(),...over});
  return artifact(who,scope,await intent(who,scope,t,{intent_kind:'BANK_RETURN',target_key:'bank_return',version_key:'k185-r1'}),t,{kind:'BANK_RETURN_ADVICE',subject_kind:'BANK_RETURN_INTENT'});};
const WHY='Synthetic: 1000 was paid, not 10000',wrong=(p,over={})=>({tender_id:p.tender_id,case:'WRITTEN_WRONG',reason:WHY,evidence_id:p.q.evidence_id,...over});
const came=(p,over={})=>({tender_id:p.tender_id,case:'MONEY_BACK',reason:'Synthetic: the supplier sent it back',...over});
const form=async q=>(await admin`SELECT api._supplier_payment_reversal_request(${admin.json(q)}::jsonb) r`)[0].r;
const plan=async(q,X=A)=>(await admin`SELECT api._supplier_payment_reversal_plan(${X.T}::uuid,api._supplier_payment_reversal_request(${admin.json(q)}::jsonb)) p`)[0].p;
const approve=async(who,q,reviewers=['rev2','third'])=>{const p=await plan(q);await asked(who,BACK,p,reviewers);return p;};
const back=(who,q,ik=key('prp'),X=A)=>as(who,tx=>tx`SELECT * FROM api.reverse_supplier_payment(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));
const done=async(who,q,reviewers)=>{await approve(who,q,reviewers);return F.projection(await back(who,q));};
const bal=()=>Promise.all([LED,CASHACC,F.ACC.a.AP,F.ACC.a.ADV].map(F.balance)).then(r=>r.map(Number));
const moved=(a,b)=>b.map((x,i)=>x-a[i]).join();
const BASE={'pay.supplier_payment_reversal':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
const tender=async id=>(await admin`SELECT *, amount::numeric::text amount, reference_no::int rn FROM pay.tender WHERE id=${id}`)[0];

// ======================================================================== structure
await test('PRP-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const c=await fn('api.reverse_supplier_payment(text,uuid,jsonb,text)');ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,'the command: definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const s of ['api._supplier_payment_reversal_request(jsonb)','api._supplier_payment_reversal_plan(uuid,jsonb)','api._plan_supplier_payment(uuid,jsonb,jsonb)','api._operating_expense_plan(uuid,jsonb)','api._manual_bank_tender_plan(uuid,jsonb)','api._cash_shift_lowest(uuid,uuid,timestamptz)','api._supplier_in_cash_plan(uuid,jsonb)','pay.bank_reference_in_use(uuid,uuid,text)','pay.number_bank_reference()','pay.check_supplier_payment_reversal()']){const p=await fn(s);ok(p.cfg.includes('pg_catalog')&&!p.app&&!p.reader&&!p.pub,s+': private');}
  o.k=(await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key=${BACK}`).map(r=>[r.a,r.sk,r.s,r.f,r.k5]);
  ok(JSON.stringify(o.k)===JSON.stringify([[BACK,'MONETARY','SUPPORTED',false,'MANDATORY:{reverse_supplier_payment}']]),'one new key, no default grant');
  const [t]=await admin`SELECT c.relrowsecurity r, c.relforcerowsecurity f, (SELECT string_agg(DISTINCT g.grantee||':'||g.privilege_type,',' ORDER BY g.grantee||':'||g.privilege_type) FROM information_schema.role_table_grants g WHERE g.table_schema='pay' AND g.table_name='supplier_payment_reversal' AND g.grantee<>'postgres') g,
      (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid=c.oid) n FROM pg_class c WHERE c.oid='pay.supplier_payment_reversal'::regclass`;o.table=t;
  ok(t.r&&t.f&&t.g==='c10_definer:INSERT,c10_definer:SELECT'&&t.n===2,'the table: row security forced, read and added to by the definer only | '+t.g);
});

// ======================================================================== no live marker
await test('PRP-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  await refused(o,ok,'without the marker',()=>back('boss',{tender_id:uuid(),case:'WRITTEN_WRONG',reason:'x',evidence_id:uuid()}),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: '+BACK);
});
await H.normalMode();await F.open();
const {ACC}=F;LED=await F.account(A.T,EA.E,'1020','ASSET');CASHACC=await F.account(A.T,EA.E,'1010','ASSET');RENT=await F.account(A.T,EA.E,'6100','EXPENSE');
BANK=(await F.newBank('setter',A,F.bankReq(EA,LED))).result_id;LED2=await F.account(A.T,EA.E,'1021','ASSET');BANK2=(await F.newBank('setter',A,F.bankReq(EA,LED2))).result_id;await F.role('setter',A,EA,'CASH_ON_HAND',CASHACC);

// ======================================================================== the request: one canonical form
await test('PRP-03',async(o,ok)=>{
  const r={tender_id:uuid(),case:'MONEY_BACK',reason:'Synthetic ৳ ফেরত',custodian_id:uuid()},f=o.form=await form({...r,tender_id:r.tender_id.toUpperCase(),evidence_id:null});
  ok(same(f,r),'spelling of the ids and an empty field do not matter');const C='23514:'+X0+'request_invalid';
  for(const [k,q,want] of [['nothing',null,'[request]'],['a list',[],'[request]'],['no payment',{...r,tender_id:undefined},'[tender_id]'],['no case',{...r,case:undefined},'[case]'],['an unknown case',{...r,case:'OTHER'},'[case]'],['a case in small letters',{...r,case:'money_back'},'[case]'],['a case as a list',{...r,case:['MONEY_BACK']},'[case]'],
      ['no reason',{...r,reason:undefined},'[reason]'],['a reason of blanks',{...r,reason:'\u00a0\u200b'},'[reason]'],['a blank before the reason',{...r,reason:' x'},'[reason]'],['two lines',{...r,reason:'a\nb'},'[reason]'],['a sign that turns the letters round',{...r,reason:'a\u202eb'},'[reason]'],['201 letters',{...r,reason:'x'.repeat(201)},'[reason]'],
      ['a cashier who is no id',{...r,custodian_id:'karim'},'[custodian_id]'],['an amount',{...r,amount:'1'},'[amount: not of this request]']]){const x=await why(()=>form(q));o[k]=x;ok(x===C+' '+want,k+': '+want+' | '+x);}
  ok((await form({...r,reason:'x'.repeat(200)})).reason.length===200,'200 letters are allowed');
  await refused(o,ok,'a request that is no object',()=>back('boss',[]),'23514:reverse_supplier_payment_request_invalid');await refused(o,ok,'a key with blanks',()=>back('boss',r,'a b'),'23514:reverse_supplier_payment_request_invalid');
});

// ======================================================================== written wrong at a bank, worked out by hand: 1000 was paid of a bill, 10000 was written
let W1;
await test('PRP-04',async(o,ok)=>{
  const bill=await F.payable(),z0=await bal(),p=await paid([[bill,600]],{amount:'10000',external_ref:'TRX-77'});ok(moved(z0,await bal())==='-10000,0,600,9400','written: 10000 left the bank, 600 of it for the bill, 9400 is an advance');
  const early=await why(()=>plan(wrong(p)));o.early=early;ok(early==='23514:'+X0+'not_free [600]','while a bill stands on it, it is not taken back | '+early);
  await off(p);const q=wrong(p),k=key('first'),pl=o.plan=await approve('boss',q);
  ok(pl.amount==='10000'&&pl.paid_from==='BANK'&&pl.advances.length===2&&pl.advances.map(a=>a.amount).sort().join()==='600,9400'&&pl.recorded_by===P.payer&&pl.paper_by===P.payer&&pl.paid_by===null&&!('external_ref' in pl),'the plan: the whole payment, in its two advances, and who had a hand in it');
  let v;const x=await nw(async()=>{v=await back('boss',q,k);});o.changed=writes(x.changed);W1={p,q,k,v,bill};
  ok(x.out==='OK'&&same(o.changed,{...BASE,'fin.journal':2,'fin.journal_line':4}),'two opposites and the reversal; no money is written, because none moved | '+x.out+' '+JSON.stringify(o.changed));
  ok(moved(z0,await bal())==='0,0,0,0','the books stand as before the payment');
  const r=o.projection=await F.projection(v);ok(r.supplier_payment_reversal_id===v.result_id&&r.case==='WRITTEN_WRONG'&&r.reason===WHY&&r.state==='TAKEN_BACK'&&r.money_tender_id===null&&r.journals.length===2&&r.contract===CONTRACT&&['rev2','third'].some(n=>P[n]===r.approved_by),'the stored answer says the case, the reason and who approved');
  const [t]=await admin`SELECT r.*, r.amount::numeric::text amount FROM pay.supplier_payment_reversal r WHERE id=${v.result_id}`;ok(t.payment_tender_id===p.tender_id&&Number(t.amount)===10000&&t.tender_id===null&&t.actor_id===P.boss&&t.approver_id===r.approved_by,'the row: whose payment, how much, who');
  for(const a of pl.advances){const s=await F.position(A,a.open_item_id);ok(s.state==='TAKEN_BACK'&&s.outstanding==='0','an advance that was taken back is nothing any more');}
  const links=await admin`SELECT o.original_journal_id i, o.posted_at p FROM fin.journal o WHERE o.occurrence_id=(SELECT occurrence_id FROM pay.supplier_payment_reversal WHERE id=${v.result_id})`;ok(links.every(l=>pl.advances.some(a=>a.journal_id===l.i)&&Date.now()-l.p<60_000),'each opposite names its original and is dated now');
  const [a]=await admin`SELECT a.seq::text seq, a.scope_id=${EA.L} sc, a.subject_table tb FROM aud.audit_record a WHERE a.subject_id=${v.result_id}`;ok(a.seq===String(v.audit_seq)&&a.sc&&a.tb==='pay.supplier_payment_reversal','the audit row stands at the legal entity');
  const use={open_item_id:bill,tender_id:p.tender_id,amount:'10',currency:'XTS'};o.use=await why(()=>F.usePlan(A,use));ok(o.use.startsWith('23514:allocate_open_item_above_advance'),'nothing of it can pay a bill any more | '+o.use);
  // the right payment: the same transfer, so the same reference
  const right=await paid([[bill,600]],{amount:'1000',external_ref:'TRX-77'}),n=await tender(right.tender_id);ok(moved(z0,await bal())==='-1000,0,600,400'&&n.rn===2&&(await tender(p.tender_id)).rn===1,'the right payment is written with the same reference, as its second writing');
  ok((await F.position(A,bill)).state==='CLEARED','and the bill is paid');W1.right=right;
  const third=await F.payment(BANK,[],{amount:'5',site_id:MAIN.id,external_ref:'TRX-77'});await refused(o,ok,'a third time with that reference',()=>F.pay('payer',A,third),'23505:supplier_payment_duplicate_reference');
  await off(right);const again=await done('boss',wrong(right));ok(again.state==='TAKEN_BACK','(the second is taken back too)');const p3=await onAccount('7',{external_ref:'TRX-77'});ok((await tender(p3.tender_id)).rn===3,'and the reference is free once more');W1.live=p3;
  // taken back by mistake: the very same request, with the same paper, once more; the approval of the first time does not carry it
  const s=await onAccount('8',{external_ref:'TRX-88'});await done('boss',wrong(s));await refused(o,ok,'the same payment again without a new approval',()=>F.pay('payer',A,s.q,key('again')),NO);
  await F.payApproved(s.q,{reviewers:['rev2','third']});const s2=await F.projection(await F.pay('payer',A,s.q,key('again')));ok((await tender(s2.tender_id)).rn===2&&s2.tender_id!==s.tender_id,'the same payment again, approved again: written');
});

// ======================================================================== the bank sent the transfer back
let W2;
await test('PRP-05',async(o,ok)=>{
  const a=await F.payable(),b=await F.payable({s:BRANCH}),z0=await bal(),p=await paid([[a,500],[b,200]]),when=at();await sleep(20);await off(p);const d=await doc(p,{actual_at:when,external_ref:'IN-1'}),q=came(p,{bank_evidence_id:d}),pl=o.plan=await approve('boss',q);
  ok(pl.external_ref==='IN-1'&&new Date(pl.came_back_at).getTime()===new Date(when).getTime()&&pl.bank_document_by===P.payer&&new Set(pl.advances.map(x=>x.site_id)).size===2,'the plan: the bank\'s own words, and an advance at each of the two shops');
  let v;const x=await nw(async()=>{v=await back('boss',q);});o.changed=writes(x.changed);ok(x.out==='OK'&&same(o.changed,{...BASE,'fin.journal':2,'fin.journal_line':4,'pay.tender':1}),'two opposites, the reversal and the money that came in | '+x.out+' '+JSON.stringify(o.changed));
  ok(moved(z0,await bal())==='0,0,0,0','the bank has its 700 again, both bills are owed');const r=o.projection=await F.projection(v),t=await tender(r.money_tender_id);W2={p,q,d};
  ok(t.direction==='INFLOW'&&t.kind==='MANUAL_BANK'&&t.bank_account_id===BANK&&t.external_ref==='IN-1'&&t.evidence_id===d&&Number(t.amount)===700&&t.party_id===null&&t.supplier_reversal_id===v.result_id&&t.expense_reversal_id===null&&t.actual_at.toISOString()===when&&t.rn===1,'the money: into the same account, on the bank\'s document, dated by the bank, no customer\'s');
  const dates=await admin`SELECT j.posted_at p, l.site_id s, trim_scale(l.debit_base)::text d FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id WHERE j.occurrence_id=${t.occurrence_id} AND l.account_id=${LED}`;ok(dates.every(j=>j.p.toISOString()===when)&&dates.length===2&&dates.map(j=>j.d).sort().join()==='200,500','each shop gets its own part back on the day of the bank');
  ok((await F.position(A,a)).outstanding==='600'&&(await F.position(A,b)).outstanding==='600','(the bills are open whole)');
  const again=await F.payment(BANK,[],{amount:'700',site_id:MAIN.id,external_ref:p.q.external_ref});await refused(o,ok,'the reference of a transfer that did happen stays used',()=>F.pay('payer',A,again),'23505:supplier_payment_duplicate_reference');
  const z=await onAccount('700',{actual_at:p.q.actual_at});await refused(o,ok,'the same document for another payment',()=>back('boss',came(z,{bank_evidence_id:d})),'23505:'+X0+'bank_reference_used');W2.other=z;
});

// ======================================================================== cash that the supplier gave back
let DAY,DAY2,OUT=0;
await test('PRP-06',async(o,ok)=>{
  DAY=(await drawer('karim','OPEN',5000)).result_id;DAY2=(await drawer('rahim','OPEN',100)).result_id;const bill=await F.payable();await sleep(60);
  const z0=await bal(),p=await cash([[bill,300]],{amount:'350',by:'karim'});await off(p);ok((await pos(DAY)).expected==='4650','350 left the drawer');
  const q=came(p,{custodian_id:P.rahim}),pl=o.plan=await approve('boss',q);ok(pl.paid_from==='CASH'&&pl.cash_shift_id===DAY2&&pl.paid_by===P.karim&&pl.paper_by===P.karim&&pl.recorded_by===P.boss,'the plan: into the running drawer of the other cashier, and who may not approve it');
  let v;const x=await nw(async()=>{v=await back('boss',q);});o.changed=writes(x.changed);ok(x.out==='OK'&&same(o.changed,{...BASE,'fin.journal':2,'fin.journal_line':4,'pay.tender':1}),'two opposites, the reversal and the cash | '+x.out+' '+JSON.stringify(o.changed));
  ok(moved(z0,await bal())==='0,0,0,0'&&(await pos(DAY2)).expected==='450'&&(await pos(DAY)).expected==='4650','the books as before; the cash lies in the drawer that got it');OUT+=350;
  const r=await F.projection(v),t=await tender(r.money_tender_id);ok(t.kind==='MANUAL_CASH'&&t.direction==='INFLOW'&&t.cash_shift_id===DAY2&&t.party_id===null&&t.evidence_id===null&&t.actor_id===P.boss&&t.approver_id===r.approved_by&&t.supplier_reversal_id===v.result_id,'the money that came in: cash, without a paper of its own');
});

// ======================================================================== cash that was written wrong
await test('PRP-07',async(o,ok)=>{
  const bill=await F.payable();await sleep(60);const e0=Number((await pos(DAY)).expected),z0=await bal(),p=await cash([[bill,600]],{amount:'2000'});await off(p);ok(Number((await pos(DAY)).expected)===e0-2000,'2000 is written');
  const r=o.projection=await done('boss',wrong(p));ok(moved(z0,await bal())==='0,0,0,0'&&Number((await pos(DAY)).expected)===e0&&r.cash_shift_id===DAY,'the drawer must hold what it held: no cash had left it');
  const right=await cash([[bill,200]]);const e1=Number((await pos(DAY)).expected);ok(right.totals.tender==='200'&&e1===e0-200,'the right payment is written as a new one, with its own voucher');OUT+=200;
  // the right payment at its true moment, though the drawer could not have paid both; and the very same payment, written once more
  const b3=await F.payable();await sleep(60);const T=at(),most=Number((await pos(DAY)).expected);
  const w=await cash([[b3,100]],{amount:String(most-10),actual_at:T});await off(w);o.short=await why(()=>cash([[b3,100]],{amount:'100',actual_at:T}));ok(o.short==='23514:cash_payment_not_enough_cash','while it stands the drawer has no more | '+o.short);
  await done('boss',wrong(w));const t1=await cash([[b3,100]],{amount:'100',actual_at:T});ok(Number((await pos(DAY)).expected)===most-100,'the right payment bears its true moment');
  await off(t1);await done('boss',wrong(t1));const t2=await cash([[b3,100]],{amount:'100',actual_at:T});ok(t2.tender_id!==t1.tender_id,'the same payment once more, with a new voucher');OUT+=100;
  o.third=await why(()=>cash([[b3,100]],{amount:'100',actual_at:T}));ok(o.third==='23505:cash_payment_already_recorded','and a third while the second stands | '+o.third);
  // a drawer that was closed has shown the difference already
  const b2=await F.payable();await sleep(60);const c=await cash([[b2,40]],{cashier:'rahim'});await off(c);await drawer('rahim','CLOSE',(await pos(DAY2)).expected);
  await refused(o,ok,'written wrong, and the drawer is closed',()=>back('boss',wrong(c)),'55000:HELD: SUPPLIER_PAYMENT_DRAWER_CLOSED');
  const m=await done('boss',came(c,{custodian_id:P.karim}));ok(m.cash_shift_id===DAY&&Number((await pos(DAY)).expected)===e0-260,'but cash that does come back goes into a drawer that runs');OUT-=40;
});

// ======================================================================== one key, one time
await test('PRP-08',async(o,ok)=>{
  const {p,q,k,v}=W1;let z;const again=await nw(async()=>{z=await back('boss',{...q,tender_id:q.tender_id.toUpperCase(),custodian_id:null},k);});ok(again.out==='OK'&&z.replayed&&z.result_id===v.result_id&&String(z.audit_seq)===String(v.audit_seq)&&empty(writes(again.changed)),'the same key and request, spelled otherwise: the stored answer');
  await refused(o,ok,'the same key, another reason',()=>back('boss',{...q,reason:'x'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key, another person',()=>back('third',q,k),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same payment under a new key',()=>back('boss',q),'23505:'+X0+'already');await refused(o,ok,'and as money that came back',()=>back('boss',came(p,{bank_evidence_id:uuid()})),'23505:'+X0+'already');
});

// ======================================================================== authority
await test('PRP-09',async(o,ok)=>{
  const p=await onAccount('90'),q=wrong(p);await approve('boss',q);
  await refused(o,ok,'an unknown person',()=>as('boss',tx=>tx`SELECT * FROM api.reverse_supplier_payment('nobody',${A.T}::uuid,${tx.json(q)},${key('x')})`),UNBOUND);await refused(o,ok,'a member without the right',()=>back('clerk',q),AUTH);
  await refused(o,ok,'a right at another legal entity only',()=>back('nob',q),AUTH);await refused(o,ok,'an unknown payment',()=>back('boss',{...q,tender_id:uuid()}),AUTH);await refused(o,ok,'another workspace',()=>back('other',q,key('x'),B),AUTH);
  await refused(o,ok,'the money of a reversal is no payment',async()=>{const [t]=await admin`SELECT id FROM pay.tender WHERE supplier_reversal_id IS NOT NULL LIMIT 1`;await back('boss',{...q,tender_id:t.id});},AUTH);
  // money given back to a customer has a party too: put beside this payment by hand
  const refund=uuid(),raw=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);});
  o.refund=await why(()=>raw(tx=>tx`INSERT INTO pay.tender ${tx({id:refund,tenant_id:A.T,version:1,created_at:new Date(1),updated_at:new Date(1),occurrence_id:tx`(SELECT occurrence_id FROM pay.tender WHERE id=${p.tender_id})`,tender_slot:'refund',amount:'90',currency:'XTS',kind:'MANUAL_CASH',direction:'OUTFLOW',party_id:F.MILL,cash_shift_id:DAY,actor_id:P.boss,approver_id:P.rev2,actual_at:new Date(1),basis_digest:'0'.repeat(64),refund_of_advance_id:uuid()})}`));
  ok(o.refund==='OK','(the money given back is there) | '+o.refund);await refused(o,ok,'money given back to a customer',()=>back('boss',{...q,tender_id:refund}),AUTH);await raw(tx=>tx`DELETE FROM pay.tender WHERE id=${refund}`);
  await F.whileSuspended(A,async()=>refused(o,ok,'a workspace that is suspended',()=>back('boss',q),'55000:HELD: tenant not ACTIVE'));
  await asked('boss',BACK,await plan(q),['rev2','third']);await refused(o,ok,'the right at the legal entity, not at the workspace\'s root',()=>back('noroot',q),AUTH);
  ok((await back('boss',q)).replayed===false,'and the one who has it: taken back');
});

// ======================================================================== refusals, each before an approval is asked
await test('PRP-10',async(o,ok)=>{
  const r=async(l,q,want)=>{const x=await nw(()=>back('boss',q)),s=await why(()=>back('boss',q));o[l]=s;ok(s.startsWith(want)&&empty(writes(x.changed)),l+': '+want+' | '+s);},C='23514:'+X0+'request_invalid',MIS='23514:'+X0+'bank_evidence_mismatch';
  const p=await onAccount('800'),bill=await F.payable();await sleep(60);const c=await cash([[bill,30]]);OUT+=30;
  await r('money back at a bank without the bank\'s document',came(p),C+' [bank_evidence_id]');await r('and with a drawer',came(p,{bank_evidence_id:uuid(),custodian_id:P.karim}),C+' [custodian_id]');await r('money back in cash without a drawer',came(c),C+' [custodian_id]');
  await r('and with a bank\'s document',came(c,{custodian_id:P.karim,bank_evidence_id:uuid()}),C+' [bank_evidence_id]');await r('written wrong without the paper',wrong(p,{evidence_id:undefined}),C+' [evidence_id]');await r('written wrong with a bank\'s document',wrong(p,{bank_evidence_id:uuid()}),C+' [bank_evidence_id]');await r('written wrong with a drawer',wrong(c,{custodian_id:P.karim}),C+' [custodian_id]');
  await r('the paper of another payment',wrong(p,{evidence_id:W2.p.q.evidence_id}),'23514:'+X0+'evidence_not_of_payment');await r('in cash, too',wrong(c,{evidence_id:p.q.evidence_id}),'23514:'+X0+'evidence_not_of_payment');
  await r('an unknown document',came(p,{bank_evidence_id:uuid()}),'23503:'+X0+'bank_evidence_unknown');await r('the bank\'s document of a payment',came(p,{bank_evidence_id:p.q.evidence_id}),'23503:'+X0+'bank_evidence_unknown');
  await r('another amount',came(p,{bank_evidence_id:await doc(p,{amount:'799'})}),MIS+' [amount]');await r('another currency and bank account',came(p,{bank_evidence_id:await doc(p,{currency:'XXX',bank_account_id:uuid()})}),MIS+' [bank_account_id,currency]');
  await r('before the payment',came(p,{bank_evidence_id:await doc(p,{actual_at:new Date(new Date(p.q.actual_at).getTime()-1000).toISOString()})}),MIS+' [actual_at]');await r('a day that has not come',came(p,{bank_evidence_id:await doc(p,{actual_at:iso(3_600_000)})}),MIS+' [actual_at]');
  await r('a reference that a payment bears',came(p,{bank_evidence_id:await doc(p,{external_ref:p.q.external_ref})}),'23505:'+X0+'bank_reference_used');
  await r('a cashier who is no member',came(c,{custodian_id:uuid()}),'23503:'+X0+'custodian_unknown');await r('a cashier without a drawer',came(c,{custodian_id:P.rahim}),'23503:'+X0+'no_shift');
  await r('a bill still on the payment',came(c,{custodian_id:P.karim}),'23514:'+X0+'not_free [30]');
  const u=await onAccount('50'),use={open_item_id:bill,tender_id:u.tender_id,amount:'20',currency:'XTS'};await F.useApproved(use,{who:'payer',reviewers:['rev2','third']});await F.use('payer',A,use);await r('a part of the advance was used for a later bill',wrong(u),'23514:'+X0+'not_free [20]');
  const flip=async(sql,back2,f)=>{const run=q=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(q);});await run(sql);try{await f();}finally{await run(back2);}};
  await flip(`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id='${EA.E}'`,`UPDATE fin.fiscal_period SET state='OPEN' WHERE entity_id='${EA.E}'`,()=>r('a month that is closed',wrong(p),'23514:'+X0+'period_closed'));
  const [{s:was}]=await admin`SELECT state s FROM fin.account WHERE id=${ACC.a.ADV}`;await flip(`UPDATE fin.account SET state='RETIRED' WHERE id='${ACC.a.ADV}'`,`UPDATE fin.account SET state='${was}' WHERE id='${ACC.a.ADV}'`,()=>r('an account that is not in use any more',wrong(p),'23514:'+X0+'account_invalid')).catch(e=>{o.account_state=fmt(e);ok(false,'the account could not be set aside: '+fmt(e));});
  const jr=`(SELECT l.journal_id FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id WHERE i.id='${(await plan(wrong(p))).advances[0].open_item_id}')`,late=await doc(p),mv=d=>`UPDATE fin.journal SET posted_at=posted_at ${d} interval '40 days' WHERE id=${jr}`;
  await flip(mv('+'),mv('-'),()=>r('a bill was taken off in a later month than the bank\'s date',came(p,{bank_evidence_id:late}),'55000:HELD: SUPPLIER_PAYMENT_BACK_BEFORE_ADVANCE'));
  await drawer('karim','HOLD');await r('a drawer on hold',wrong(c),'23514:'+X0+'shift_state [HELD]');await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pay.cash_shift_event WHERE shift_id=${DAY} AND kind='HOLD'`;});
  await r('no approval',wrong(p),NO);await approve('boss',wrong(p));await r('approved, then another reason',wrong(p,{reason:'Synthetic: other words'}),NO);await r('approved as written wrong, asked as money back',came(p,{bank_evidence_id:await doc(p)}),NO);
  ok((await done('boss',wrong(p))).state==='TAKEN_BACK','(and what was approved is taken back)');
});

// ======================================================================== the second person
await test('PRP-11',async(o,ok)=>{
  const t=async(label,q,reviewers,want,who='boss')=>{await approve('boss',q,reviewers);const x=await nw(()=>back(who,q)),s=x.out==='OK'?'OK':await why(()=>back(who,q));o[label]=s;ok(s===want&&(want==='OK'||empty(writes(x.changed))),label+': '+want+' | '+s);};
  const a=await onAccount('11');await t('the one who recorded the payment, first',wrong(a),['payer','rev2'],SAME);const b=await onAccount('12');await t('the same, last',wrong(b),['rev2','payer'],SAME);
  const c=await onAccount('13');const d=await doc(c,{who:'rev1'});await t('the one who registered the bank\'s document of the return',came(c,{bank_evidence_id:d}),['rev1','rev2'],SAME);
  const f={bank_account_id:BANK,amount:'14',currency:'XTS',actual_at:iso(-50),external_ref:'OWN-1'},e=await onAccount('14',{...f,evidence_id:await F.advice(f,{who:'rev2'}),reviewers:['rev1','third']});await t('the one who registered the paper of the payment',wrong(e),['rev2','third'],SAME);await t('the one who recorded it, with a paper of somebody else',wrong(e),['payer','third'],SAME);
  const bill=await F.payable();await sleep(60);const g=await cash([[bill,15]]);OUT+=15;await off(g);await t('the cashier whose drawer paid',wrong(g),['karim','rev2'],SAME);
  const day=(await drawer('rahim','OPEN',410)).result_id;await t('the cashier who gets the money',came(g,{custodian_id:P.rahim}),['rahim','rev2'],SAME);
  await approve('boss',wrong(a),['rev2','third']);await sleep(5);await t('a sound approval, and a later one with a vote that does not count',wrong(a),['payer','rev2'],'OK');
  const own=await onAccount('16');await approve('boss',wrong(own),['rev2','third']);await refused(o,ok,'taken back by one who approved it',()=>back('third',wrong(own)),NO);ok((await F.projection(await back('boss',wrong(own)))).state==='TAKEN_BACK','and by the one who asked: done');
  const z=await done('boss',came(g,{custodian_id:P.rahim}));ok(z.cash_shift_id===day,'(the cash is taken by the other drawer)');await drawer('rahim','CLOSE',425);
});

// ======================================================================== at the same time
await test('PRP-12',async(o,ok)=>{
  const p=await onAccount('21');await approve('boss',wrong(p));const k=key('same'),r=await settle([1,2,3].map(()=>back('boss',wrong(p),k)));o.key=r.map(x=>x.e??x.v.replayed);ok(r.every(x=>x.v)&&new Set(r.map(x=>x.v.result_id)).size===1,'one key sent three times: one reversal | '+o.key);
  const q=await onAccount('22'),d=await doc(q);await approve('boss',wrong(q));await approve('boss',came(q,{bank_evidence_id:d}));const y=await settle([back('boss',wrong(q)),back('boss',came(q,{bank_evidence_id:d}))]);o.both=y.map(x=>x.e??'OK').sort();ok(o.both.filter(x=>x==='OK').length===1&&o.both.some(x=>x.startsWith('23505:'+X0+'already')),'both cases at once: one counts | '+o.both);
  o.race=[];for(let i=0;i<4;i++){const u=await onAccount(String(30+i)),bill=await F.payable();await sleep(60);const use={open_item_id:bill,tender_id:u.tender_id,amount:'5',currency:'XTS'};await F.useApproved(use,{who:'payer',reviewers:['rev2','third']});await approve('boss',wrong(u));
    const z=await settle(i%2?[back('boss',wrong(u)),F.use('payer',A,use)]:[F.use('payer',A,use),back('boss',wrong(u))]);const s=z.map(x=>x.e??'OK');o.race.push(s.join(' / '));ok(s.filter(x=>x==='OK').length===1,'taken back while its advance pays a bill: one of the two | '+s);}
  const c=await onAccount('40',{external_ref:'RACE-1'});await done('boss',wrong(c));const two=[];for(const n of ['41','42']){const x=await F.payment(BANK,[],{amount:n,site_id:MAIN.id,external_ref:'RACE-1'});await F.payApproved(x,{reviewers:['rev2','third']});two.push(x);}
  const m=await settle(two.map(x=>F.pay('payer',A,x)));o.ref=m.map(x=>x.e??'OK').sort();ok(o.ref.filter(x=>x==='OK').length===1&&o.ref.some(x=>x.startsWith('23505:supplier_payment_duplicate_reference')),'two payments with a reference that is free again: one gets it | '+o.ref);
});

// ======================================================================== the table and the reference by themselves: whoever writes
await test('PRP-13',async(o,ok)=>{
  const p=await onAccount('60'),p60=p,deny=async(l,f,want)=>{let e='OK';try{await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await f(tx);await tx`SET CONSTRAINTS ALL IMMEDIATE`;throw new Error('undo');});}catch(x){if(x.message!=='undo')e=fmt(x);}o[l]=e;ok(e.startsWith(want),l+': '+want+' | '+e);};
  const row=async(tx,over={},flag='1',role='c10_definer')=>{const occ=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${occ},${A.T},1,now(),now(),'pay.supplier_payment_reversal',${occ},${'0'.repeat(64)},${P.boss},now(),now(),'RECORDED')`;
    const r={id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),occurrence_id:occ,payment_tender_id:p.tender_id,reversal_case:'WRITTEN_WRONG',reason:'x',actual_at:new Date(),amount:'60',currency:'XTS',tender_id:null,actor_id:P.boss,approver_id:P.rev2,basis_digest:'0'.repeat(64),...over};r.updated_at=r.created_at;
    await tx`SELECT set_config('c10.w3_payment_writer',${flag},true)`;if(role)await tx.unsafe('SET LOCAL ROLE '+role);await tx`INSERT INTO pay.supplier_payment_reversal ${tx(r)}`;};
  await deny('without the writer',tx=>row(tx,{},''),'55000:HELD: pay.supplier_payment_reversal is produced only by');await deny('by another role',tx=>row(tx,{},'1',null),'55000:HELD: pay.supplier_payment_reversal is produced only by');
  await deny('without the opposites',tx=>row(tx),'23514:'+X0+'journal_mismatch');await deny('another amount',tx=>row(tx,{amount:'59'}),'23514:'+X0+'payment_mismatch');await deny('another currency',tx=>row(tx,{currency:'XXX'}),'23514:'+X0+'payment_mismatch');await deny('before the payment',tx=>row(tx,{actual_at:new Date(0)}),'23514:'+X0+'payment_mismatch');
  await deny('approved by the one who recorded the payment',tx=>row(tx,{approver_id:P.payer}),'23514:'+X0+'payment_mismatch');await deny('of a running payment in',async tx=>{const [t]=await tx`SELECT id, amount::text a FROM pay.tender WHERE supplier_reversal_id IS NOT NULL LIMIT 1`;await row(tx,{payment_tender_id:t.id,amount:t.a});},'23514:'+X0+'payment_mismatch');
  await deny('changed afterwards',tx=>tx`UPDATE pay.supplier_payment_reversal SET reason='y'`,'');await deny('deleted',tx=>tx`DELETE FROM pay.supplier_payment_reversal`,'');ok(o['changed afterwards']!=='OK'&&o.deleted!=='OK','the history is kept');
  // the reversal with its opposites, but not with the money it says
  const whole=async(tx,over,money,p=p60,n='60')=>{const id=uuid(),occ=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${occ},${A.T},1,now(),now(),'pay.supplier_payment_reversal',${occ},${'0'.repeat(64)},${P.boss},now(),now(),'RECORDED')`;
    const [{at:now}]=await tx`SELECT clock_timestamp() at`,[{pv}]=await tx`SELECT coalesce(policy_version_id,default_route_id) pv FROM fin.journal WHERE occurrence_id=(SELECT occurrence_id FROM pay.tender WHERE id=${p.tender_id})`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;
    for(const a of await tx`SELECT v.open_item_id i, l.journal_id j FROM api._advance_items(${A.T}::uuid,${p.tender_id}::uuid) v JOIN fin.open_item i ON i.id=v.open_item_id JOIN fin.journal_line l ON l.id=i.journal_line_id`)await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA.E}::uuid,${occ}::uuid,'FIN_JOURNAL',${'pay.supplier_payment_reversal:'+a.i},${pv}::uuid,${now}::timestamptz,NULL,${a.j}::uuid)`;
    let tid=null;if(money){tid=uuid();await tx`INSERT INTO pay.tender ${tx({id:tid,tenant_id:A.T,version:1,created_at:now,updated_at:now,occurrence_id:occ,tender_slot:'pay.tender',amount:n,currency:'XTS',direction:'INFLOW',actual_at:now,basis_digest:'0'.repeat(64),supplier_reversal_id:id,
      ...(money.cash_shift_id?{kind:'MANUAL_CASH',actor_id:P.boss,approver_id:P.rev2}:{kind:'MANUAL_BANK',bank_account_id:BANK,bank_ledger_account_id:LED,external_ref:'BY-HAND',evidence_id:p.q.evidence_id}),...money})}`;}
    await tx`INSERT INTO pay.supplier_payment_reversal ${tx({id,tenant_id:A.T,version:1,created_at:now,updated_at:now,occurrence_id:occ,payment_tender_id:p.tender_id,reversal_case:'WRITTEN_WRONG',reason:'x',actual_at:now,amount:n,currency:'XTS',tender_id:tid,actor_id:P.boss,approver_id:P.rev2,basis_digest:'0'.repeat(64),...over})}`;};
  o.sound=null;await deny('written wrong at a bank (the row is sound)',tx=>whole(tx,{},null),'OK');await deny('money back with its money (the row is sound)',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{}),'OK');
  await deny('written wrong at a bank, and yet money came in',tx=>whole(tx,{},{}),'23514:'+X0+'tender_mismatch');await deny('money back without money',tx=>whole(tx,{reversal_case:'MONEY_BACK'},null),'23514:');await deny('another amount came in',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{amount:'59'}),'23514:'+X0+'tender_mismatch');
  await deny('money that names a party',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{party_id:F.MILL}),'23514:');await deny('money that names both reversals',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{expense_reversal_id:uuid()}),'23514:');
  await deny('money that names a reversal which is not there',async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const occ=(await tx`SELECT occurrence_id o FROM pay.supplier_payment_reversal LIMIT 1`)[0].o;
    await tx`INSERT INTO pay.tender ${tx({id:uuid(),tenant_id:A.T,version:1,created_at:new Date(1),updated_at:new Date(1),occurrence_id:occ,tender_slot:'x',amount:'60',currency:'XTS',kind:'MANUAL_BANK',direction:'INFLOW',actual_at:new Date(),basis_digest:'0'.repeat(64),bank_account_id:BANK,bank_ledger_account_id:LED,external_ref:'BY-HAND-2',evidence_id:p.q.evidence_id,supplier_reversal_id:uuid()})}`;},'23503:');
  // a second bank account, a shop's other drawer, another shop's drawer: the money must have gone where it was paid from
  await deny('money back into another bank account',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{bank_account_id:BANK2,bank_ledger_account_id:LED2}),'23514:'+X0+'tender_mismatch');
  await deny('and with the ledger account of the first',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{bank_account_id:BANK2}),'23503:');
  const bill=await F.payable();await sleep(60);const c=await off(await cash([[bill,20]])),d1=(await drawer('rahim','OPEN',425)).result_id,d2=(await drawer('rev1','OPEN',0,BRANCH)).result_id;OUT+=20;
  await deny('cash written wrong, back into its own drawer (the row is sound)',tx=>whole(tx,{},{cash_shift_id:DAY},c,'20'),'OK');await deny('cash written wrong, into another drawer',tx=>whole(tx,{},{cash_shift_id:d1},c,'20'),'23514:'+X0+'tender_mismatch');await deny('cash written wrong, and no cash put back',tx=>whole(tx,{},null,c,'20'),'23514:'+X0+'tender_mismatch');
  await deny('cash back into another drawer of the shop (the row is sound)',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{cash_shift_id:d1},c,'20'),'OK');await deny('cash back into a drawer of another shop',tx=>whole(tx,{reversal_case:'MONEY_BACK'},{cash_shift_id:d2},c,'20'),'23514:'+X0+'tender_mismatch');
  // through the command: a cashier who has a drawer at another shop only, and a drawer that runs on another cash account
  await drawer('rahim','CLOSE',425);await drawer('rahim','OPEN',0,BRANCH);await refused(o,ok,'a cashier whose drawer is at another shop',()=>back('boss',came(c,{custodian_id:P.rahim})),'23503:'+X0+'no_shift');
  const CASH2=await F.account(A.T,EA.E,'1011','ASSET'),acct=to=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pay.cash_shift SET cash_ledger_account_id=${to} WHERE id=${d3}`;}),d3=(await drawer('third','OPEN',0)).result_id;
  await acct(CASH2);await refused(o,ok,'a drawer on another cash account',()=>back('boss',came(c,{custodian_id:P.third})),'23514:'+X0+'cash_account');await acct(CASHACC);
  // only the whole of a free payment
  const part=await paid([[bill,30]],{amount:'100'});await deny('a bill is still on it',tx=>whole(tx,{},null,part,'100'),'23514:'+X0+'journal_mismatch');
  const u=await onAccount('50'),use={open_item_id:bill,tender_id:u.tender_id,amount:'20',currency:'XTS'};await F.useApproved(use,{who:'payer',reviewers:['rev2','third']});await F.use('payer',A,use);await deny('its advance paid a part of another bill',tx=>whole(tx,{},null,u,'50'),'23514:');
  await deny('of money that came in from a customer',async tx=>{const id=uuid();await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pay.tender ${tx({id,tenant_id:A.T,version:1,created_at:new Date(1),updated_at:new Date(1),occurrence_id:(await tx`SELECT occurrence_id o FROM pay.tender WHERE id=${p.tender_id}`)[0].o,tender_slot:'x',amount:'60',currency:'XTS',kind:'MANUAL_CASH',
    direction:'INFLOW',party_id:F.MILL,cash_shift_id:DAY,actor_id:P.boss,evidence_id:null,actual_at:new Date(1),basis_digest:'0'.repeat(64)})}`;await tx`SET LOCAL session_replication_role=origin`;await row(tx,{payment_tender_id:id});},'23514:'+X0+'payment_mismatch');
  // the reference: its number is counted, not chosen, and each bank account has its own
  const far=await F.payment(BANK2,[],{amount:'9',site_id:MAIN.id,external_ref:'TRX-77'});await F.payApproved(far,{reviewers:['rev2','third']});ok((await tender((await F.projection(await F.pay('payer',A,far))).tender_id)).rn===1,'the same words at another bank account are another transfer');
  const bear=(external_ref,n)=>async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.w3_payment_writer','1',true)`;const occ=(await tx`SELECT occurrence_id o FROM pay.supplier_payment_reversal LIMIT 1`)[0].o,id=uuid();
    await tx`INSERT INTO pay.tender ${tx({id,tenant_id:A.T,version:1,created_at:new Date(1),updated_at:new Date(1),occurrence_id:occ,tender_slot:'x',amount:'1',currency:'XTS',kind:'MANUAL_BANK',direction:'OUTFLOW',actual_at:new Date(),basis_digest:'0'.repeat(64),bank_account_id:BANK,bank_ledger_account_id:LED,external_ref,evidence_id:p.q.evidence_id,party_id:F.MILL,reference_no:n})}`;o['no '+external_ref]=(await tx`SELECT reference_no::int n FROM pay.tender WHERE id=${id}`)[0].n;};
  await deny('a reference in use, written as its fourth',bear('TRX-77',4),'23505:');await deny('a new reference, written as its ninth',bear('NEW-REF',9),'OK');ok(o['no NEW-REF']===1,'a new reference is its first, whatever the writer says');
  // a running cost paid by the same transfer that was written as a payment to a supplier
  const w1=await onAccount('75',{external_ref:'RENT-1'}),f={bank_account_id:BANK,external_ref:'RENT-1',amount:'75',currency:'XTS',actual_at:w1.q.actual_at},cost=async()=>{const r={site_id:MAIN.id,expense_account_id:RENT,...f,paid_from:'BANK',bank_evidence_id:w1.q.evidence_id,description:'Synthetic rent'},t=JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'SYNTHETIC expense voucher (NOT OPERATIONAL)',request:r});
    return {...r,evidence_id:await artifact('boss',MAIN.scope,await intent('boss',MAIN.scope,t,{intent_kind:'EXPENSE',target_key:'operating_expense',version_key:'k139-r1'}),t,{kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT'})};};
  const q=await cost(),eplan=async()=>(await admin`SELECT api._operating_expense_plan(${A.T}::uuid,api._operating_expense_request(${admin.json(q)}::jsonb)) p`)[0].p;o.cost=await why(eplan);ok(o.cost==='23505:expense_bank_reference_used','while the wrong payment stands, the cost cannot be written | '+o.cost);
  await done('boss',wrong(w1));await asked('boss',EXP,await eplan(),['rev2','third']);const e=await F.projection(await as('boss',tx=>tx`SELECT * FROM api.record_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('ex')})`.then(one)));ok(Boolean(e.expense_voucher_id)&&(await tender(e.tender_id)).rn===2,'afterwards it is the running cost it was, with the same reference and the same bank document');
});

// ======================================================================== the books at the end
await test('PRP-14',async(o,ok)=>{
  const [b]=await admin`SELECT (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${LED}) bank,
      (SELECT trim_scale(sum(CASE WHEN t.direction='INFLOW' THEN t.amount ELSE -t.amount END))::text FROM pay.tender t WHERE t.bank_account_id=${BANK} AND NOT EXISTS (SELECT FROM pay.supplier_payment_reversal r WHERE r.payment_tender_id=t.id AND r.reversal_case='WRITTEN_WRONG')) moved,
      (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${CASHACC}) cash, (SELECT trim_scale(sum(CASE WHEN t.direction='INFLOW' THEN t.amount ELSE -t.amount END))::text FROM pay.tender t WHERE t.cash_shift_id IS NOT NULL) drawers,
      (SELECT trim_scale(sum(l.credit_base-l.debit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.AP}) payable, (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.ADV}) advance`;o.books=b;
  ok(b.bank===b.moved,'the bank\'s account = the transfers that did happen | '+b.bank+' '+b.moved);ok(b.cash===b.drawers,'the cash account = what went out of and into the drawers | '+b.cash+' '+b.drawers);
  const open=await admin`SELECT l.account_id a, trim_scale(sum(i.original_amount-coalesce(x.n,0)))::text n, bool_or(i.original_amount<coalesce(x.n,0)) bad FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id
      LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) n FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) x ON true WHERE i.entity_id=${EA.E} AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.original_journal_id=l.journal_id) GROUP BY 1`,by=id=>open.find(x=>x.a===id)?.n??'0';
  ok(b.payable===by(ACC.a.AP)&&b.advance===by(ACC.a.ADV)&&open.every(x=>!x.bad),'payable account = open bills, advance account = open advances, nothing below zero | '+JSON.stringify([b.payable,by(ACC.a.AP),b.advance,by(ACC.a.ADV)]));
  const held=(await pos(DAY)).expected,c=await F.projection(await drawer('karim','CLOSE',held));ok(c.state==='CLOSED'&&c.difference==='0','the drawer, counted as it must be, closes without a difference');
  const [z]=await admin`SELECT count(*)::int n FROM (SELECT j.id FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id GROUP BY j.id, l.site_id HAVING sum(l.debit_base-l.credit_base)<>0) x`;ok(z.n===0,'every journal balances in its shop');
});

notRun('PRP-15','Not built: a part of a payment; another currency; a payment whose advance was used for a later bill (that use cannot be taken back yet); written wrong out of a drawer that was closed; money of a bank payment that comes back as cash, or the other way round; a drawer of another shop for a shop that closed; "written wrong" checked against a bank statement, which real use needs; what the application reads to ask for the approval (api.ui_b04_effect_basis, api._ui_involved), the day page and a screen; real documents.',
  ['K-213 (7)','taking back the use of an advance (C-263)','C-233 and C-234 bank statements','lanes C10-CONNECT, C10-SALES and C10-SCREENS','Operational Activation']);
await finish('b04_prp_postgres');
