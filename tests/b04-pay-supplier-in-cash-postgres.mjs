// Card K-212 (lane L2, C10-PURCHASE), migration 257: C-328 PaySupplierInCash r1, a supplier's bills paid in cash out of a cashier's drawer; its voucher on C/301 and C/299; who may approve it.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. Orders, receipts, bills, drawers and vouchers are made by their public commands
// (tests/lib-b04.mjs says what is not). The writer below the command has its own suite, tests/b04-pay-cash-payment-postgres.mjs.
//   PSC-01 structure   PSC-02 no live marker   PSC-03 the voucher   PSC-04 the request   PSC-05 a bill paid in part, then whole   PSC-06 several bills and money left over
//   PSC-07 one key, one handing over   PSC-08 authority   PSC-09 refusals before the approval   PSC-10 the second person   PSC-11 the rest used for a later bill
//   PSC-12 at the same time   PSC-13 the books at the end   PSC-14 NOT_RUN
// Usage: node tests/b04-pay-supplier-in-cash-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep,sha} from './lib-b04.mjs';

const H=await harness('b04psc',['karim','rahim','boss','clerk','buyer','shop','setter','third','chief','nob','noroot','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const CASH='PaySupplierInCash',DOC='RegisterExpenseEvidence',SHIFT='ManageCashShift',USE='AllocateOpenItem',MATCH='MatchSupplierInvoice',CONTRACT='k212.pay-supplier-in-cash.synthetic.r1';
const NO='C1E01:enforcement_held:APPROVAL_INVALID',SAME='23514:payment_same_person [approval]',BACK='23514:payment_same_person [approval of the payment]';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','boss','clerk','buyer','shop','setter','third','chief','nob','noroot'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{for(const a of ['AuthorizePurchase',CASH,USE])await H.routePolicy(o.a,a);await H.routePolicy(o.b,'AuthorizePurchase');}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,SWEET,STORE,EA}=F;
for(const p of ['karim','rahim','boss','noroot','rev1','rev2','third'])for(const a of [CASH,DOC,SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,MAIN.scope);
for(const p of ['boss','nob'])for(const a of [CASH,DOC,'OpenEvidenceIntent'])await F.grantAt(A,p,a,BRANCH.scope);
for(const p of ['karim','boss','rev1','rev2','third'])await A.grant(p,CASH);await A.grant('third','ReviewAction');for(const p of ['karim','chief'])await A.grant(p,'ReviewAction');await A.grant('chief',CASH);await F.grantAt(A,'chief',CASH,MAIN.scope);await F.grantAt(A,'chief','ResolveInvoiceMatch',EA.L);await A.grant('karim',USE);
for(const p of ['clerk','rev1'])await F.grantAt(A,p,MATCH,EA.L);
await F.grantAt(A,'boss',USE,EA.L);for(const p of ['boss','rev1','rev2','third'])await A.grant(p,USE);
for(const a of [CASH,DOC])await F.grantAt(B,'other',a,F.SB.scope);await B.grant('other',CASH);
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)}))));
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing

// ---------------------------------------------------------------- the voucher and the command
const TEXT=(request,over={})=>JSON.stringify({schema:'k212.supplier-cash-voucher.synthetic.r1',label:'SYNTHETIC supplier cash voucher (NOT OPERATIONAL)',request,...over});
const intent=(who,X,s,text,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'SUPPLIER_CASH',intent_key:'sc-'+uuid().slice(0,12),target_key:'supplier_cash_payment',version_key:'k212-r1',target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one)).then(r=>r.intent_id);
const artifact=(who,X,s,id,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'SUPPLIER_CASH_VOUCHER',subject_kind:'SUPPLIER_CASH_INTENT',subject_id:id,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC supplier cash voucher (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
const paper=async(who,request,{X=A,s=MAIN}={})=>{const t=TEXT(request);return artifact(who,X,s,await intent(who,X,s,t),t);};
// pairs: [bill, amount]. The voucher is registered by `by`; said: what the voucher says instead; bare: without a voucher
const facts=(pairs,{amount,s=MAIN,...over}={})=>({site_id:s.id,custodian_id:P.karim,party_id:F.MILL,amount:String(amount??pairs.reduce((n,[,a])=>n+Number(a),0)),currency:'XTS',actual_at:at(),allocations:pairs.map(([open_item_id,a])=>({open_item_id,amount:String(a)})),...over});
const req=async(pairs,{by='boss',s=MAIN,X=A,said={},...over}={})=>{const r=facts(pairs,{s,...over});return {...r,evidence_id:await paper(by,{...r,...said},{X,s})};};
const plan=async(q,X=A)=>(await admin`SELECT api._supplier_in_cash_plan(${X.T}::uuid,api._supplier_in_cash_request(${admin.json(q)}::jsonb)) p`)[0].p;
const approve=async(who,q,reviewers)=>{const p=await plan(q);await F.approve(A,who,CASH,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const pay=(who,q,ik=key('psc'),X=A,conn=w)=>as(who,tx=>tx`SELECT * FROM api.pay_supplier_in_cash(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const done=async(who,q,reviewers)=>{await approve(who,q,reviewers);return F.projection(await pay(who,q));};
const drawer=async(who,action,n,s=MAIN)=>{const r={site_id:s.id,custodian_id:P[who],action,actual_at:at(),currency:'XTS',...(n===undefined?{}:{counted_amount:String(n)})};return F.shift(who,A,{...r,evidence_id:await F.sheet(who,SHIFT,r,{s})});};
const pos=id=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._cash_shift_position(${A.T}::uuid,${id}::uuid) r`)[0].r;});
const BASE={'pay.tender':1,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
const lines=async tender=>(await admin`SELECT l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.business_id=${F.BAKERY.id} b, l.site_id=${MAIN.id} s, j.posted_at=t.actual_at dated FROM pay.tender t JOIN fin.journal j ON j.occurrence_id=t.occurrence_id
  JOIN fin.journal_line l ON l.journal_id=j.id WHERE t.id=${tender} ORDER BY l.debit_base DESC, l.credit_base DESC`);
let CASHACC;

// ======================================================================== structure
await test('PSC-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const n of ['pay_supplier_in_cash','open_evidence_intent','register_evidence_artifact']){const c=await fn(`api.${n}(text,uuid,jsonb,text)`);ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,n+': definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const s of ['api._supplier_in_cash_request(jsonb)','api._supplier_in_cash_plan(uuid,jsonb)','ops.supplier_cash_voucher_schema()','ops.supplier_cash_voucher_violation(bytea)','api._payment_approved_by(uuid,uuid)','api._post_supplier_cash_payment(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)']){const c=await fn(s);ok(c.cfg.includes('pg_catalog')&&!c.app&&!c.reader&&!c.pub,s+': private');}
  o.k=(await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key=${CASH}`).map(r=>[r.a,r.sk,r.s,r.f,r.k5]);
  ok(JSON.stringify(o.k)===JSON.stringify([[CASH,'MONETARY','SUPPORTED',false,'MANDATORY:{pay_supplier_in_cash}']]),'one new key, no default grant');
  const p=o.schema=(await admin`SELECT ops.supplier_cash_voucher_schema() s`)[0].s;ok(p.kind==='SUPPLIER_CASH_VOUCHER'&&p.authority_action===DOC&&p.synthetic_context_required,'the voucher is registered with the right for the vouchers of a shop');
});

// ======================================================================== no live marker
await test('PSC-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const r={site_id:MAIN.id,custodian_id:P.karim,party_id:uuid(),amount:'1',currency:'XTS',actual_at:iso(-50),allocations:[{open_item_id:uuid(),amount:'1'}]},H55='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ';
  for(const [k,f,want] of [['a payment',()=>pay('boss',{...r,evidence_id:uuid()}),H55+CASH],['intent',()=>intent('boss',A,MAIN,TEXT(r)),H55+'OpenEvidenceIntent SUPPLIER_CASH'],['voucher',()=>artifact('boss',A,MAIN,uuid(),TEXT(r)),H55+'RegisterEvidenceArtifact SUPPLIER_CASH_VOUCHER']])await refused(o,ok,k,f,want);
});
await H.normalMode();await F.open();
const {ACC}=F;CASHACC=await F.account(A.T,EA.E,'1010','ASSET');await F.role('setter',A,EA,'CASH_ON_HAND',CASHACC);

// ======================================================================== the voucher
await test('PSC-03',async(o,ok)=>{
  const r=facts([[uuid(),4],[uuid(),6]]),D=JSON.parse(TEXT(r)),J=JSON.stringify,v=async text=>(await admin`SELECT ops.supplier_cash_voucher_violation(${text===null?null:Buffer.isBuffer(text)?text:Buffer.from(text)}::bytea) v`)[0].v;
  ok(await v(TEXT(r))===null,'a valid voucher of two bills');const [one0]=r.allocations,no=o.violations={};
  for(const [k,t,want] of [['nothing',null,'size'],['an empty file','','size'],['too long',J({...D,label:'x'.repeat(65536)}),'size'],['no JSON','{','not_json'],['bytes that are no text',Buffer.from([0xff,0xfe]),'not_json'],['a list','[]','not_object'],['a member twice',J(D).replace('{','{"label":"y",'),'duplicate_member'],
      ['a missing member',J({schema:D.schema,label:D.label}),'members'],['a member too many',J({...D,note:'x'}),'members'],['the schema of an expense',J({...D,schema:'c10.expense-voucher.synthetic.r1'}),'schema'],['no label',J({...D,label:''}),'label'],['a request that is no object',J({...D,request:[]}),'request'],
      ['a voucher that names an evidence',TEXT({...r,evidence_id:uuid()}),'request'],['a field of the request twice',J(D).replace('"request":{','"request":{"amount":"11",'),'duplicate_member'],['a field of a bill twice',J(D).replace('"allocations":[{','"allocations":[{"amount":"3",'),'duplicate_member'],
      ['no amount',TEXT({...r,amount:undefined}),'amount'],['an unknown field',TEXT({...r,note:'x'}),'request: unknown key'],['no bills at all',TEXT({...r,allocations:undefined}),'allocations'],['an empty list of bills',TEXT({...r,allocations:[]}),'allocations'],
      ['the same bill twice',TEXT({...r,allocations:[one0,one0]}),'allocations[2].open_item_id: duplicate'],['a bill that is no object',TEXT({...r,allocations:['x']}),'allocations[1]']]){const x=await v(t);no[k]=x;ok(x===want,k+': '+want+' | '+x);}
  const text=TEXT(r),it=await intent('boss',A,MAIN,text),reg=(over,t=text,who='boss',i=it)=>()=>artifact(who,A,MAIN,i,t,over);
  await refused(o,ok,'an intent with another target',()=>intent('boss',A,MAIN,text,{target_key:'operating_expense'}),'23514:evidence_intent_supplier_cash_target_invalid');
  await F.grantAt(A,'boss','OpenEvidenceIntent',EA.L);await refused(o,ok,'an intent at the legal entity',()=>intent('boss',A,{scope:EA.L},text),'23514:evidence_intent_supplier_cash_scope_not_site');
  await refused(o,ok,'other bytes than announced',reg({content_base64:Buffer.from(text+' ').toString('base64')}),'23514:evidence_artifact_content_mismatch');await refused(o,ok,'a person without the right',reg({},text,'clerk'),AUTH);
  const bad=TEXT({...r,allocations:[]}),bi=await intent('boss',A,MAIN,bad);o.bad=await why(reg({},bad,'boss',bi));ok(o.bad==='23514:supplier_cash_voucher_invalid [allocations]','a voucher that pays no bill | '+o.bad);
  const ei=await intent('boss',A,MAIN,text,{intent_kind:'EXPENSE',target_key:'operating_expense'});await refused(o,ok,'a sound voucher under the intent of an expense',reg({},text,'boss',ei),'23503:evidence_intent_unknown');
  await refused(o,ok,'as the voucher of an expense',()=>artifact('boss',A,MAIN,ei,text,{kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT'}),'23514:expense_voucher_invalid');
  const id=await reg({})();const [p]=await admin`SELECT p.kind, p.intent_kind ik, t.subject_kind sk, t.subject_ref=${it}::uuid ref, a.state FROM ops.artifact_provenance p JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id JOIN ops.evidence_artifact a ON a.id=p.artifact_id WHERE p.artifact_id=${id}`;
  o.row=p;ok(p.kind==='SUPPLIER_CASH_VOUCHER'&&p.ik==='SUPPLIER_CASH'&&p.sk==='SUPPLIER_CASH_INTENT'&&p.ref&&p.state==='QUARANTINED','the voucher is registered under its intent');await refused(o,ok,'the intent a second time',reg({}),'23505:');
});

// ======================================================================== the request: one canonical form
await test('PSC-04',async(o,ok)=>{
  const a=uuid(),b=uuid(),[lo,hi]=[a,b].sort(),r={...facts([[hi,'4.50'],[lo,6]],{amount:'10.50',actual_at:'2026-01-02T03:04:05+06:00'}),evidence_id:uuid()},form=async q=>(await admin`SELECT api._supplier_in_cash_request(${admin.json(q)}::jsonb) r`)[0].r;
  const f=o.form=await form({...r,site_id:r.site_id.toUpperCase()});ok(f.site_id===MAIN.id&&f.amount==='10.5'&&f.actual_at==='2026-01-01T21:04:05.000000Z'&&JSON.stringify(f.allocations.map(x=>[x.open_item_id,x.amount]))===JSON.stringify([[lo,'6'],[hi,'4.5']]),'spelling, offset and the order of the bills do not matter');
  const C='23514:cash_payment_request_invalid',L='23514:supplier_payment_request_invalid';
  for(const [k,q,want] of [['nothing',null,C+' [request]'],['a list',[],C+' [request]'],['no shop',{...r,site_id:undefined},C+' [site_id]'],['no cashier',{...r,custodian_id:undefined},C+' [custodian_id]'],['no supplier',{...r,party_id:null},C+' [party_id]'],['an amount as a number',{...r,amount:10},C+' [amount'],
      ['nothing paid',{...r,amount:'0'},C+' [amount'],['no voucher',{...r,evidence_id:undefined},C+' [evidence_id]'],['a day without a time',{...r,actual_at:'2026-01-02'},C+' [actual_at]'],['an unknown field',{...r,note:'x'},C+' [request: unknown key]'],
      ['no list of bills',{...r,allocations:undefined},L+' [allocations]'],['a bill without an amount',{...r,allocations:[{open_item_id:a}]},L+' [allocations[1].amount'],['the same bill twice',{...r,allocations:[{open_item_id:a,amount:'1'},{open_item_id:a.toUpperCase(),amount:'2'}]},L+' [allocations[2].open_item_id: duplicate]']]){
    const x=await why(()=>form(q));o[k]=x;ok(x.startsWith(want),k+': '+want+' | '+x);}
  await refused(o,ok,'a request that is no object',()=>pay('boss',[]),'23514:pay_supplier_in_cash_request_invalid');await refused(o,ok,'a key with blanks',()=>pay('boss',r,'a b'),'23514:pay_supplier_in_cash_request_invalid');
});

// ======================================================================== a bill of 600 paid in part, then whole, worked out by hand
let DAY,W1;
await test('PSC-05',async(o,ok)=>{
  DAY=(await drawer('karim','OPEN',5000)).result_id;const bill=await F.payable();await sleep(60);const ap0=Number(await F.balance(ACC.a.AP)),q=await req([[bill,250]],{by:'karim'}),p=o.plan=await approve('boss',q),k=key('first');let v;
  ok(p.cash_shift_id===DAY&&p.voucher_by===P.karim&&p.bills_entered_by.join()===P.clerk&&p.amount==='250'&&p.totals.unallocated==='0'&&p.bills[0].outstanding_before==='600'&&p.bills[0].outstanding_after==='350'&&!('advance_account_id' in p.basis),'the plan: 250 of a bill of 600 out of the drawer, and who may not approve it');
  const x=await nw(async()=>{v=await pay('boss',q,k);});o.changed=writes(x.changed);ok(x.out==='OK'&&same(o.changed,{...BASE,'fin.journal':1,'fin.journal_line':2,'fin.open_item_allocation':1}),'one tender, one allocation, one journal of two lines, one approval spent | '+x.out);W1={q,k,v,bill};
  const l=o.lines=await lines(v.result_id);ok(l.length===2&&l[0].a===ACC.a.AP&&l[0].d==='250'&&l[1].a===CASHACC&&l[1].c==='250'&&l.every(y=>y.b&&y.s&&y.dated),'Dr payable 250, Cr cash 250, at the drawer\'s shop, dated when the money was handed over');
  ok((await F.position(A,bill)).outstanding==='350'&&(await pos(DAY)).expected==='4750'&&Number(await F.balance(ACC.a.AP))-ap0===250,'the bill still owes 350, the drawer must hold 4750');
  const r=o.projection=await F.projection(v);ok(r.tender_id===v.result_id&&r.contract===CONTRACT&&r.site_id===MAIN.id&&r.allocations.length===1&&r.allocations[0].open_item_id===bill&&r.advance===null&&['rev1','rev2'].some(n=>P[n]===r.approved_by),'the stored answer: the drawer, the bill, who approved');
  const [t]=await admin`SELECT kind, direction, party_id=${F.MILL} party, cash_shift_id=${DAY} s, evidence_id=${q.evidence_id} ev, actor_id=${P.boss} a, approver_id=${r.approved_by} b, bank_account_id bank, expense_account_id e FROM pay.tender WHERE id=${v.result_id}`;ok(t.kind==='MANUAL_CASH'&&t.direction==='OUTFLOW'&&t.party&&t.s&&t.ev&&t.a&&t.b&&t.bank===null&&t.e===null,'the tender: cash out of the drawer to the supplier, with its voucher');
  const [a]=await admin`SELECT a.seq::text seq, a.scope_id=${MAIN.scope} sc, a.subject_table tb FROM aud.audit_record a WHERE a.subject_id=${v.result_id}`;ok(a.seq===String(v.audit_seq)&&a.sc&&a.tb==='pay.tender','the audit row stands at the shop');
  const z=await done('karim',await req([[bill,350]]));ok(z.allocations[0].amount==='350'&&(await F.position(A,bill)).state==='CLEARED'&&(await pos(DAY)).expected==='4400','the cashier asks for the rest, the bill is paid, 4400 stays in the drawer');
});

// ======================================================================== several bills, and money left over
await test('PSC-06',async(o,ok)=>{
  const a=await F.payable(),b=await F.payable();await sleep(60);const c0=Number(await F.balance(CASHACC)),d0=Number(await F.balance(ACC.a.ADV)),q=await req([[a,600],[b,100]],{amount:'750'}),p=o.plan=await approve('boss',q);
  ok(p.totals.allocated==='700'&&p.totals.unallocated==='50'&&p.basis.advance_account_id===ACC.a.ADV&&p.bills.length===2,'the plan: 600 and 100, and 50 left over');let v;
  const x=await nw(async()=>{v=await pay('boss',q);});ok(x.out==='OK'&&same(o.changed=writes(x.changed),{...BASE,'fin.journal':3,'fin.journal_line':6,'fin.open_item_allocation':2,'fin.open_item':1}),'two bills and an advance | '+x.out);
  const r=o.projection=await F.projection(v);ok(r.advance.amount==='50'&&Number(await F.balance(CASHACC))-c0===-750&&Number(await F.balance(ACC.a.ADV))-d0===50,'750 left the drawer\'s account, 50 is the supplier\'s advance');
  const z=await F.position(A,r.advance.open_item_id);ok(z.side==='RECEIVABLE'&&z.party_id===F.MILL&&z.site_id===MAIN.id&&z.outstanding==='50','the supplier owes 50 to the drawer\'s shop');
  ok((await F.position(A,a)).state==='CLEARED'&&(await F.position(A,b)).outstanding==='500','the first bill is paid, the second owes 500');
});

// ======================================================================== one key, one handing over
await test('PSC-07',async(o,ok)=>{
  const {q,k,v,bill}=W1;let z;const again=await nw(async()=>{z=await pay('boss',{...q,site_id:q.site_id.toUpperCase(),amount:'250.0'},k);});ok(again.out==='OK'&&z.replayed&&z.result_id===v.result_id&&String(z.audit_seq)===String(v.audit_seq)&&empty(writes(again.changed)),'the same key and payment, spelled otherwise: the stored answer');
  await refused(o,ok,'the same key, another amount',()=>pay('boss',{...q,amount:'251'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key, another person',()=>pay('karim',q,k),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same voucher under a new key',()=>pay('boss',q),'23505:cash_payment_voucher_used');
  const open=await F.payable();await sleep(60);const f=facts([[open,10]]),first={...f,evidence_id:await paper('boss',f)};await done('boss',first);
  const second={...f,evidence_id:await paper('karim',f)};await refused(o,ok,'the same handing over under another voucher',()=>pay('boss',second),'23505:cash_payment_already_recorded');
  const other={...f,allocations:[{open_item_id:open,amount:'9'}]},third={...other,evidence_id:await paper('karim',other)};await refused(o,ok,'and when that voucher names the bill with less',()=>pay('boss',third),'23505:cash_payment_already_recorded');
  const next=await done('boss',await req([[open,10]]));ok(next.totals.tender==='10','the same amount at another moment is another payment');ok((await F.position(A,bill)).state==='CLEARED','(the first bill did not move)');
});

// ======================================================================== authority
await test('PSC-08',async(o,ok)=>{
  const bill=await F.payable();await sleep(60);const q=await req([[bill,20]]);await approve('boss',q);
  await refused(o,ok,'an unknown person',()=>as('boss',tx=>tx`SELECT * FROM api.pay_supplier_in_cash('nobody',${A.T}::uuid,${tx.json(q)},${key('x')})`),UNBOUND);await refused(o,ok,'a member without the right',()=>pay('clerk',q),AUTH);
  await refused(o,ok,'a right at another shop only',()=>pay('nob',q),AUTH);await refused(o,ok,'an unknown voucher',()=>pay('boss',{...q,evidence_id:uuid()}),AUTH);await refused(o,ok,'another workspace',()=>pay('other',q,key('x'),B),AUTH);
  const there=await paper('nob',(({evidence_id,...r})=>r)(q),{s:BRANCH});await refused(o,ok,'a voucher registered at another shop',()=>pay('boss',{...q,evidence_id:there}),AUTH);
  const cost=JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'x',request:{site_id:MAIN.id,expense_account_id:uuid(),amount:'20',currency:'XTS',actual_at:q.actual_at,paid_from:'CASH',custodian_id:P.karim,description:'x'}}),
    ci=await intent('boss',A,MAIN,cost,{intent_kind:'EXPENSE',target_key:'operating_expense'}),cv=await artifact('boss',A,MAIN,ci,cost,{kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT'});await refused(o,ok,'the voucher of an expense',()=>pay('boss',{...q,evidence_id:cv}),AUTH);
  await F.whileSuspended(A,async()=>refused(o,ok,'a workspace that is suspended',()=>pay('boss',q),'55000:HELD: tenant not ACTIVE'));
  await F.approve(A,'boss',CASH,{amount:'20',currency:'XTS',digest:(await plan(q)).effect_digest});await refused(o,ok,'the right at the shop, not at the workspace\'s root',()=>pay('noroot',q),AUTH);
  ok((await pay('boss',q)).replayed===false,'and the one who has it: recorded');
});

// ======================================================================== refusals, each before an approval is asked
await test('PSC-09',async(o,ok)=>{
  const bill=await F.payable();await sleep(60);const r=async(l,q,want)=>{const x=await nw(()=>pay('boss',q)),s=await why(()=>pay('boss',q));o[l]=s;ok(s.startsWith(want)&&empty(writes(x.changed)),l+': '+want+' | '+s);};
  for(const [f,over] of [['amount',{amount:'21'}],['party_id',{party_id:F.TRADER}],['custodian_id',{custodian_id:P.rahim}],['actual_at',{actual_at:iso(-90_000)}],['allocations',{allocations:[{open_item_id:bill,amount:'19'}]}],['currency',{currency:'XXX'}]])await r('the voucher says another '+f,await req([[bill,20]],{said:over}),`23514:cash_payment_evidence_mismatch [${f}]`);
  {const q=await req([[bill,20]]);await r('a payment that names no bill',{...q,allocations:[]},'23514:cash_payment_evidence_mismatch [allocations]');}
  await r('more digits than an approval can carry',await req([[bill,1]],{amount:'20.12345678'}),'23514:cash_payment_amount_not_enforceable');await r('a moment that has not come',await req([[bill,20]],{actual_at:iso(3_600_000)}),'23514:cash_payment_in_future');
  await r('a cashier who is no member',await req([[bill,20]],{custodian_id:uuid()}),'23503:cash_payment_custodian_unknown');await r('a cashier without a drawer',await req([[bill,20]],{custodian_id:P.rahim}),'23503:cash_payment_no_shift');
  await r('before the drawer was opened',await req([[bill,20]],{actual_at:iso(-3_600_000)}),'23514:cash_payment_before_last_event');await r('more than the drawer holds',await req([[bill,20]],{amount:'99999'}),'23514:cash_payment_not_enough_cash');
  await r('another currency',await req([[bill,20]],{currency:'XXX'}),'23514:cash_payment_currency_mismatch');await r('an unknown bill',await req([[uuid(),20]]),'23503:supplier_payment_open_item_unknown [allocations[1]]');
  const far=await F.payable({s:BRANCH});await sleep(60);const U='23503:supplier_payment_open_item_unknown';await r('a bill of another shop: the answer of an unknown one',await req([[far,20]]),U+' [allocations[1]]');await r('one of two bills of another shop',await req([[bill,20],[far,1]]),U+` [allocations[${bill<far?2:1}]]`);
  await r('a bill of another business',await req([[await F.payable({s:SWEET}),20]]),U);
  await r('less money than the bills take',await req([[bill,20]],{amount:'19'}),'23514:supplier_payment_exceeds_tender');await r('more than the bill owes',await req([[bill,601]]),'23514:supplier_payment_over_allocated [allocations[1]]');
  await r('another supplier\'s bill',await req([[bill,20]],{party_id:F.TRADER}),'23514:supplier_payment_party_mismatch');const early=at();await sleep(60);const late=await F.payable();await r('before the bill was in the books',await req([[late,20]],{actual_at:early}),'23514:supplier_payment_before_bill');
  const advance=(await done('boss',await req([[bill,1]],{amount:'3'}))).advance.open_item_id;await r('an advance in place of a bill',await req([[advance,1]]),'23514:supplier_payment_side_mismatch');
  const role=when=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account_role_assignment SET effective_from=${when} WHERE entity_id=${EA.E} AND role_key='SUPPLIER_ADVANCE'`;}),[{f:since}]=await admin`SELECT effective_from f FROM fin.account_role_assignment WHERE entity_id=${EA.E} AND role_key='SUPPLIER_ADVANCE'`;
  await role(new Date(Date.now()+3_600_000));try{await r('money left over without an account for advances',await req([[bill,1]],{amount:'2'}),'55000:HELD: ACCOUNT_ROLE_UNASSIGNED');const whole=await plan(await req([[bill,1]]));ok(whole.totals.unallocated==='0','(nothing left over needs none)');}finally{await role(since);}
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id=${EA.E}`;});try{await r('a month that is closed',await req([[bill,20]]),'23514:cash_payment_period_closed');}
  finally{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET state='OPEN' WHERE entity_id=${EA.E}`;});}
  await r('no approval',await req([[bill,20]]),NO);const changed=await req([[bill,20]]);await approve('boss',changed);const {evidence_id,...f}=changed,other={...f,allocations:[{open_item_id:bill,amount:'19'}]};
  await r('approved, then one bill gets another part',{...other,evidence_id:await paper('boss',other)},NO);
  // a drawer that waits, and one that is closed
  const day=(await drawer('rahim','OPEN',100)).result_id;const small=await F.payable();await sleep(60);await drawer('rahim','HOLD');await r('a drawer on hold',await req([[small,5]],{custodian_id:P.rahim}),'23514:cash_payment_shift_state [HELD]');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pay.cash_shift_event WHERE shift_id=${day} AND kind='HOLD'`;});await drawer('rahim','CLOSE',100);await r('a drawer that is closed',await req([[small,5]],{custodian_id:P.rahim}),'23503:cash_payment_no_shift');
});

// ======================================================================== the second person
await test('PSC-10',async(o,ok)=>{
  const t=async(label,q,reviewers,want,who='boss')=>{await approve('boss',q,reviewers);const x=await nw(()=>pay(who,q)),s=x.out==='OK'?'OK':await why(()=>pay(who,q));o[label]=s;ok(s===want&&(want==='OK'||empty(writes(x.changed))),label+': '+want+' | '+s);};
  const bill=await F.payable(),mine=await F.payable({},'rev1');await sleep(60);
  await t('the cashier whose drawer pays, first',await req([[bill,10]]),['karim','rev1'],SAME);await t('the cashier, last',await req([[bill,11]]),['rev1','karim'],SAME);
  await t('the one who registered the voucher',await req([[bill,12]],{by:'rev2'}),['rev2','rev1'],SAME);await t('the same, voting last',await req([[bill,13]],{by:'rev2'}),['rev1','rev2'],SAME);
  await t('the one who entered the bill',await req([[mine,14]]),['rev1','rev2'],SAME);await t('the one who entered one of two bills',await req([[bill,5],[mine,10]]),['rev2','rev1'],SAME);await t('the same bill, two others',await req([[mine,16]]),['rev2','third'],'OK');
  // a held bill: who entered it counts, who released it does not
  const [x1,x2]=[await F.delivered(),await F.delivered()],b1=await F.match('clerk',A,x1.bill({invoice_number:'SC-1-21'})),held=await F.match('rev1',A,x2.bill({invoice_number:'SC-12-1'})),
    rel=await F.projection(await as('chief',tx=>tx`SELECT * FROM api.resolve_invoice_match(${S('chief')},${A.T}::uuid,${tx.json({match_id:held.result_id,decision:'RELEASE',reason:'Synthetic: another bill',other_bill_ids:[b1.result_id]})},${key('res')})`.then(one))),let_go=rel.open_item_ids[0];await sleep(60);
  await t('the one who entered a bill that was held',await req([[let_go,11]]),['rev1','rev2'],SAME);await t('the one who released it',await req([[let_go,12]]),['chief','rev2'],'OK');
  const both=await req([[mine,17]]);await approve('boss',both,['rev2','third']);await sleep(5);await t('a sound approval, and a later one with the clerk\'s vote',both,['rev1','rev2'],'OK');
  const own=await req([[bill,18]]);await approve('boss',own,['rev2','third']);await refused(o,ok,'recorded by one who approved it',()=>pay('third',own),NO);const [v]=[await F.projection(await pay('boss',own))];ok(['rev2','third'].some(n=>P[n]===v.approved_by),'and by the one who asked: recorded');
  const spent=await req([[bill,19]]);await approve('boss',spent);await pay('boss',spent);const {evidence_id,...f}=spent,moment={...f,actual_at:at()},next={...moment,evidence_id:await paper('boss',moment)};await refused(o,ok,'the same payment a moment later needs an approval of its own',()=>pay('boss',next),NO);
});

// ======================================================================== the rest used for a later bill (C-202): who approved the cash payment
await test('PSC-11',async(o,ok)=>{
  const bill=await F.payable();await sleep(60);const q=await req([[bill,1]],{amount:'201'}),{tender_id}=await done('boss',q,['rev1','third']),[{n}]=await admin`SELECT approver_id=${P.third} n FROM pay.tender WHERE id=${tender_id}`;ok(n,'approved by two; the tender names the last of them');
  o.who=(await admin`SELECT api._payment_approved_by(${A.T}::uuid,${tender_id}::uuid) w`)[0].w;ok(o.who.length===2&&[P.rev1,P.third].every(x=>o.who.includes(x)),'both are known as those who approved it');
  const u=(open_item_id,amount)=>({open_item_id,tender_id,amount:String(amount),currency:'XTS'}),t=async(label,x,reviewers,want)=>{await F.useApproved(x,{who:'boss',reviewers});const s=await why(()=>F.use('boss',A,x));o[label]=s;ok(s===want,label+': '+want+' | '+s);};
  const mine=await F.payable({},'rev1');await t('a bill entered by the first who approved the cash',u(mine,20),['rev2','third'],BACK);
  const later=await F.payable();await t('the bill of somebody else',u(later,20),['rev2','third'],'OK');ok((await F.position(A,later)).outstanding==='580','580 left of that bill');
  await t('approved by the cashier whose drawer paid',u(later,21),['rev2','karim'],SAME);await t('by the cashier, first',u(later,22),['karim','rev2'],SAME);await t('by two others again',u(later,23),['rev2','third'],'OK');
  await t('approved by the one who registered the voucher',(await (async()=>{const z=await done('boss',await req([[bill,1]],{amount:'31',by:'rev2'}),['rev1','third']);return {...u(later,30),tender_id:z.tender_id};})()),['rev2','rev1'],SAME);
});

// ======================================================================== at the same time
await test('PSC-12',async(o,ok)=>{
  const bill=await F.payable();await sleep(60);const c=await req([[bill,20]]);await approve('boss',c);const k=key('same'),r=await settle([1,2,3].map(()=>pay('boss',c,k)));o.key=r.map(x=>x.e??x.v.replayed);ok(r.every(x=>x.v)&&new Set(r.map(x=>x.v.result_id)).size===1,'one key sent three times: one payment | '+o.key);
  const d=await req([[bill,21]]);await approve('boss',d);const z=await settle([pay('boss',d),pay('boss',d)]);o.twice=z.map(x=>x.e??'OK').sort();ok(o.twice.filter(x=>x==='OK').length===1&&o.twice.some(x=>x.startsWith('23505:cash_payment_voucher_used')),'one voucher under two keys: one counts | '+o.twice);
  const left=Number((await F.position(A,bill)).outstanding),m=await Promise.all([1,2].map(()=>req([[bill,left]])));for(const q of m)await approve('boss',q);const y=await settle(m.map(q=>pay('boss',q)));o.rest=y.map(x=>x.e??'OK').sort();
  ok(o.rest.filter(x=>x==='OK').length===1&&o.rest.some(x=>x.startsWith('23514:supplier_payment_over_allocated')),'two payments of the whole rest of one bill: the second finds nothing owed | '+o.rest);
  const more=[];for(let i=0;i<4;i++){const b=await F.payable();await sleep(60);const q=await req([[b,30+i]],{amount:String(30+i+(i%2))});await approve('boss',q);more.push(q);}
  const n=await settle(more.map(q=>pay('boss',q)));o.mix=[...new Set(n.map(x=>x.e??'OK'))];ok(o.mix.join()==='OK','four payments out of one drawer at once: all take effect | '+o.mix);
});

// ======================================================================== the books at the end
await test('PSC-13',async(o,ok)=>{
  o.books=(await admin`SELECT (SELECT trim_scale(-sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${CASHACC}) cash, (SELECT trim_scale(sum(t.amount))::text FROM pay.tender t WHERE t.cash_shift_id=${DAY}) paid,
      (SELECT trim_scale(sum(l.credit_base-l.debit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.AP}) payable, (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.ADV}) advance`)[0];
  const open=await admin`SELECT l.account_id a, trim_scale(sum(i.original_amount-coalesce(x.n,0)))::text n, bool_or(i.original_amount<coalesce(x.n,0)) bad FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id
      LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) n FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) x ON true WHERE i.entity_id=${EA.E} GROUP BY 1`,by=id=>open.find(x=>x.a===id)?.n;
  ok(o.books.cash===o.books.paid&&Number(o.books.paid)>2000,'what left the cash account is exactly what left the drawer');ok(o.books.payable===by(ACC.a.AP)&&o.books.advance===by(ACC.a.ADV)&&open.every(x=>!x.bad),'payable account = open bills, advance account = open advances, nothing below zero');
  const held=(await pos(DAY)).expected;ok(Number(held)===5000-Number(o.books.paid),'the drawer must hold the opening count less all of it');const c=await F.projection(await drawer('karim','CLOSE',held));ok(c.state==='CLOSED'&&c.difference==='0','counted so: closed without a difference');
  const [z]=await admin`SELECT count(*)::int n FROM (SELECT j.id FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id GROUP BY j.id, l.site_id HAVING sum(l.debit_base-l.credit_base)<>0) x`;ok(z.n===0,'every journal balances in its shop');
});

notRun('PSC-14','Not built: a cash payment on account without a bill; a bill of another shop paid from this drawer; another currency; cash back from a supplier; a command that corrects a wrongly named bill; what the application reads to ask for the approval (api.ui_b04_effect_basis, api._ui_involved) and a screen; a running cost recorded for the same cash; real vouchers.',
  ['a ruling on cash advances','H-21.2 (a) transfers between shops','the exchange rate rule','C-027 refund (B06)','lanes C10-CONNECT and C10-SCREENS','Operational Activation']);
await finish('b04_psc_postgres');
