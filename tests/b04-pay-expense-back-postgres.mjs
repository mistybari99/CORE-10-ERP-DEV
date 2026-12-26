// Card K-167 (8) (lane L2, C10-PURCHASE): ReverseOperatingExpense r1 (migration 172), a wrongly recorded expense of a shop taken back whole by a linked reversal.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain.
//   PEB-01 structure   PEB-02 no live marker   PEB-03 the request   PEB-04 back into the drawer   PEB-05 owed no more   PEB-06 the owner's pocket   PEB-07 a bank account stays held
//   PEB-08 one key   PEB-09 authority   PEB-10 refusals before the approval   PEB-11 the second person   PEB-12 at the same time   PEB-13 below the command
//   PEB-14 the books at the end   PEB-15 NOT_RUN
// Usage: node tests/b04-pay-expense-back-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep,sha} from './lib-b04.mjs';

const H=await harness('b04peb',['karim','rahim','boss','payer','setter','buyer','shop','nob','noroot','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const EXP='RecordOperatingExpense',BACK='ReverseOperatingExpense',DOC='RegisterExpenseEvidence',SHIFT='ManageCashShift',PAY='RecordManualBankTender',NO='C1E01:enforcement_held:APPROVAL_INVALID';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','boss','payer','setter','buyer','shop','nob','noroot'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{await H.routePolicy(o.a,EXP);await H.routePolicy(o.a,BACK);await H.routePolicy(o.a,PAY);}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,STORE,EA}=F;
for(const p of ['karim','rahim','boss','noroot','rev1','rev2'])for(const a of [EXP,BACK,DOC,SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,MAIN.scope);
for(const p of ['boss','nob'])for(const s of [BRANCH,STORE])for(const a of [EXP,BACK,DOC,'OpenEvidenceIntent'])await F.grantAt(A,p,a,s.scope);
for(const p of ['karim','rahim','boss','rev1','rev2']){await A.grant(p,EXP);await A.grant(p,BACK);}await A.grant('rahim','ReviewAction');for(const p of ['payer','rev1','rev2'])await A.grant(p,PAY);
for(const a of ['RegisterBankPaymentEvidence','OpenEvidenceIntent'])await F.grantAt(A,'payer',a,F.EA2.L);
await F.grantAt(A,'setter','RegisterBankAccount',EA.L);await A.grant('setter','RegisterBankAccount');
for(const p of ['payer','rev1'])for(const a of [PAY,'RegisterBankPaymentEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,EA.L);
for(const a of [EXP,BACK,DOC])await F.grantAt(B,'other',a,F.SB.scope);await B.grant('other',BACK);
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing

// ---------------------------------------------------------------- the voucher and the command
const TEXT=(request,over={})=>JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'SYNTHETIC expense voucher (NOT OPERATIONAL)',request,...over});
const intent=(who,X,s,text,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'EXPENSE',intent_key:'ex-'+uuid().slice(0,12),target_key:'operating_expense',version_key:'k139-r1',target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one)).then(r=>r.intent_id);
const artifact=(who,X,s,id,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT',subject_id:id,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC expense voucher (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
const paper=async(who,request,{X=A,s=MAIN}={})=>{const t=TEXT(request);return artifact(who,X,s,await intent(who,X,s,t),t);};
const ACC={};
// a request with its own voucher, registered by `by`; said: what the voucher says instead
const req=async(paid_from,amount,{by='boss',s=MAIN,X=A,said={},...over}={})=>{const r={site_id:s.id,expense_account_id:ACC.RENT,amount:String(amount),currency:'XTS',actual_at:at(),paid_from,description:'Synthetic electricity bill',...over};
  return {...r,evidence_id:await paper(by,{...r,...said},{X,s})};};
const plan=async(q,X=A)=>(await admin`SELECT api._operating_expense_plan(${X.T}::uuid,api._operating_expense_request(${admin.json(q)}::jsonb)) p`)[0].p;
const approve=async(who,q,reviewers)=>{const p=await plan(q);await F.approve(A,who,EXP,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const spend=(who,q,ik=key('ex'),X=A,conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_operating_expense(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const done=async(who,q)=>{await approve(who,q);return F.projection(await spend(who,q));};
const drawer=async(who,action,n)=>{const r={site_id:MAIN.id,custodian_id:P[who],action,actual_at:at(),currency:'XTS',...(n===undefined?{}:{counted_amount:String(n)})};return F.shift(who,A,{...r,evidence_id:await F.sheet(who,SHIFT,r)});};
const pos=id=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._cash_shift_position(${A.T}::uuid,${id}::uuid) r`)[0].r;});
const BASE={'fin.expense_voucher':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
const lines=async j=>(await admin`SELECT l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.business_id=${F.BAKERY.id} b, l.site_id=${MAIN.id} s FROM fin.journal_line l WHERE l.journal_id=${j} ORDER BY l.line_no`).map(x=>[x.a,x.d,x.c,x.b,x.s]);
// ---------------------------------------------------------------- taking back
const form=q=>admin`SELECT api._expense_reversal_request(${admin.json(q)}::jsonb) r`.then(r=>r[0].r);
const rplan=async(q,X=A)=>(await admin`SELECT api._expense_reversal_plan(${X.T}::uuid,api._expense_reversal_request(${admin.json(q)}::jsonb)) p`)[0].p;
const rapprove=async(who,q,reviewers)=>{const p=await rplan(q);await F.approve(A,who,BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const back=(who,q,ik=key('bk'),X=A,conn=w)=>as(who,tx=>tx`SELECT * FROM api.reverse_operating_expense(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const undone=async(who,q)=>{await rapprove(who,q);return F.projection(await back(who,q));};
const WHY='Synthetic: typed twice',of=(e,over={})=>({expense_voucher_id:e.expense_voucher_id,reason:WHY,...over});
const spent=async(from,n,over={},who='boss')=>done(who,await req(from,n,over));
const RBASE={'fin.expense_reversal':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
const rolled=async(sql,f)=>{let e;try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;e=await refusal(()=>tx.savepoint(async t=>{await f(t);}));throw new Error('undo');});}catch(x){if(x.message!=='undo')throw x;}return e;};
// a drawer opens with what the same person counted last (another count is a difference to settle first) and closes with what it must hold
const LAST={},DR={},till=async who=>{DR[who]=(await drawer(who,'OPEN',LAST[who]??1000)).result_id;return DR[who];},shut=async who=>{LAST[who]=Number((await pos(DR[who])).expected);await drawer(who,'CLOSE',LAST[who]);};
// the lists the screens show: every open amount of a supplier, by the report and by the payment desk, as the person who pays reads them
const listed=async(at=null)=>as('payer',async tx=>{const rep=async k=>(await tx`SELECT api.ui_supplier_report(${S('payer')},${A.T}::uuid,${EA.L}::uuid,${F.BAKERY.id}::uuid,NULL,${k},${at}::timestamptz) r`)[0].r;
  const b=await rep('supplier_bills'),p=await rep('supplier_payables'),d=(await tx`SELECT api.ui_supplier_payment_desk(${S('payer')},${A.T}::uuid,${EA.L}::uuid,${EA.E}::uuid,${F.TRADER}::uuid) r`)[0].r;
  return {bills:b.rows.map(x=>x.id),owed:p.rows.filter(x=>x.kind==='BILL').reduce((s,x)=>s+Number(x.open),0),open:p.rows.map(x=>x.id),desk:d.bills.map(x=>x.open_item_id),deskOwed:d.rows.reduce((s,x)=>s+Number(x.owed),0),snapshot:p.snapshot};});
// the shop's list of expenses, as the person who records them reads it
const inList=async id=>as('boss',tx=>tx`SELECT api.ui_operating_expenses(${S('boss')},${A.T}::uuid,${MAIN.scope}::uuid,NULL) r`.then(r=>r[0].r.rows.find(x=>x.expense_id===id)));
const planOf=q=>t=>t`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${t.json(q)}::jsonb))`;

// ======================================================================== structure
await test('PEB-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const c=await fn('api.reverse_operating_expense(text,uuid,jsonb,text)');ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,'the command: definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const s of ['api._expense_reversal_request(jsonb)','api._expense_reversal_plan(uuid,jsonb)','api._open_item_position(uuid,uuid)','fin.check_expense_reversal()','fin.guard_allocation_not_taken_back()']){const f=await fn(s);ok(!f.def&&f.cfg.includes('pg_catalog')&&!f.app&&!f.reader&&!f.pub,s+': private');}
  const [k]=o.k=await admin`SELECT g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key=${BACK}`;
  ok(k.sk==='MONETARY'&&k.s==='SUPPORTED'&&k.f===false&&k.k5==='MANDATORY:{reverse_operating_expense}','K-1 and K-5: one key, no default grant');
  const [t]=o.table=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') upd, has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') OR has_any_column_privilege('c10_app_reader',c.oid,'SELECT') app,
      (SELECT bool_and(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%') AND count(*)=2 FROM pg_policy p WHERE p.polrelid=c.oid) pol FROM pg_class c WHERE c.oid='fin.expense_reversal'::regclass`;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.pol,'reversals: forced row security bound to tenant and live marker, insert only, nothing for the application');
});

// ======================================================================== no live marker
await test('PEB-02',async(o,ok)=>{
  ok(!(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m,'the database is not armed yet');await refused(o,ok,'without a synthetic context',()=>back('boss',{expense_voucher_id:uuid(),reason:WHY}),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: '+BACK);
});
await H.normalMode();await F.open();
{const acc=(code,kind)=>F.account(A.T,EA.E,code,kind);Object.assign(ACC,{RENT:await acc('5100','EXPENSE'),POWER:await acc('5200','EXPENSE'),OWN:await acc('2300','LIABILITY'),CASH:await acc('1010','ASSET'),CASH2:await acc('1011','ASSET'),LED:await acc('1020','ASSET')});}
await F.role('setter',A,EA,'OWNER_SUSPENSE',ACC.OWN);await F.role('setter',A,EA,'CASH_ON_HAND',ACC.CASH);
const BANK=(await F.newBank('setter',A,F.bankReq(EA,ACC.LED))).result_id;

// ======================================================================== the request
await test('PEB-03',async(o,ok)=>{
  const r={expense_voucher_id:uuid(),reason:WHY};
  for(const [k,q,want] of [['a list',[r],'request'],['no expense',{reason:WHY},'expense_voucher_id'],['an expense that is no id',{...r,expense_voucher_id:'x'},'expense_voucher_id'],['no reason',{expense_voucher_id:uuid()},'reason'],['an empty reason',{...r,reason:''},'reason'],['only blanks',{...r,reason:'\u00a0\u200b'},'reason'],['a blank at the end',{...r,reason:'x '},'reason'],
      ['two lines',{...r,reason:'a\nb'},'reason'],['a sign that turns the letters round',{...r,reason:'a\u202eb'},'reason'],['201 letters',{...r,reason:'x'.repeat(201)},'reason'],['a cashier that is no id',{...r,custodian_id:'x'},'custodian_id'],['an amount',{...r,amount:'1'},'amount: not of this request']]){const x=await why(()=>form(q));o[k]=x;ok(x===`23514:expense_reversal_request_invalid [${want}]`,k+': '+want+' | '+x);}
  const bn='ভুল করে দুইবার লেখা';ok((await form({...r,reason:bn})).reason===bn&&(await form({...r,reason:'x'.repeat(200)})).reason.length===200,'Bangla is kept as it is; 200 letters');
  ok(!('custodian_id' in await form({...r,custodian_id:null})),'an empty cashier is none');
});

// ======================================================================== back into the drawer, worked out by hand
await test('PEB-04',async(o,ok)=>{
  const D=await till('karim'),e=await spent('CASH',120,{custodian_id:P.karim});ok((await pos(D)).expected==='880','1000 - 120');
  const q=of(e,{custodian_id:P.karim}),p=o.plan=await rapprove('boss',q);let v;ok(p.amount==='120'&&p.cash_shift_id===D&&p.recorded_by===P.boss&&p.paid_by===P.karim&&p.original_journal_id===e.journal_id,'the plan: 120, back into the drawer that paid');
  const x=await nw(async()=>{v=await back('boss',q);});o.changed=writes(x.changed);ok(x.out==='OK'&&same(o.changed,{...RBASE,'pay.tender':1}),'one reversal, one journal of two lines, one tender | '+x.out);
  const r=o.projection=await F.projection(v);ok(r.expense_reversal_id===v.result_id&&r.state==='TAKEN_BACK'&&r.contract==='k167.reverse-operating-expense.synthetic.r1'&&[P.rev1,P.rev2].includes(r.approved_by),'the stored answer');
  o.lines=await lines(r.journal_id);ok(JSON.stringify(o.lines)===JSON.stringify([[ACC.RENT,'0','120',true,true],[ACC.CASH,'120','0',true,true]]),'Cr expense 120, Dr cash 120, at the same shop');
  ok(await F.balance(ACC.RENT)==='0'&&await F.balance(ACC.CASH)==='0'&&(await pos(D)).expected==='1000','both accounts are as before, and the drawer must hold 1000 again');
  const [t]=await admin`SELECT kind, direction d, party_id p, evidence_id ev, expense_account_id ea, expense_reversal_id=${v.result_id} r, actor_id=${P.boss} a FROM pay.tender WHERE id=${r.tender_id}`;ok(t.kind==='MANUAL_CASH'&&t.d==='INFLOW'&&t.p===null&&t.ev===null&&t.ea===null&&t.r&&t.a,'the tender brings the money in and names its reversal');
  const [z]=await admin`SELECT v.amount::float8 a, j.original_journal_id=${e.journal_id} l, r.reason FROM fin.expense_reversal r JOIN fin.expense_voucher v ON v.id=r.expense_voucher_id JOIN fin.journal j ON j.id=r.journal_id WHERE r.id=${v.result_id}`;ok(z.a===120&&z.l&&z.reason===WHY,'the voucher is as it was; the reversal is linked to its journal and says why');
  LAST.karim=1000;const c=await F.projection(await drawer('karim','CLOSE',1000));ok(c.state==='CLOSED'&&c.difference==='0','counted 1000: no difference');
  // the drawer that paid is closed: the money goes into another running drawer of the shop
  const D2=await till('rahim');await till('karim');const e2=await spent('CASH',30,{custodian_id:P.karim});await shut('karim');const b=await undone('boss',of(e2,{custodian_id:P.rahim}));
  ok(b.cash_shift_id===D2&&(await pos(D2)).expected==='1030'&&LAST.karim===970,'1000 + 30 in the other drawer');await shut('rahim');
  const [a]=await admin`SELECT a.seq::text seq, a.scope_id=${MAIN.scope} sc, a.subject_table tb FROM aud.audit_record a WHERE a.subject_id=${v.result_id}`;ok(a.seq===String(v.audit_seq)&&a.sc&&a.tb==='fin.expense_reversal','the audit row stands at the shop');
});

// ======================================================================== owed, then owed no more
await test('PEB-05',async(o,ok)=>{
  const ap0=await F.balance(F.ACC.a.AP),e=await spent('PAYABLE',300,{party_id:F.TRADER,expense_account_id:ACC.POWER});let v;const q=of(e);await rapprove('boss',q);
  const late=await F.payment(BANK,[[e.open_item_id,300]],{party_id:F.TRADER});await F.payApproved(late);
  const m0=(await admin`SELECT clock_timestamp()::text t`)[0].t,l0=await listed(),x=await nw(async()=>{v=await back('boss',q);});ok(x.out==='OK'&&same(writes(x.changed),RBASE),'one reversal and its journal, no tender | '+x.out);
  const i=o.item=await F.position(A,e.open_item_id);ok(i.outstanding==='0'&&i.state==='TAKEN_BACK'&&i.original==='300','nothing is owed any more');ok(await F.balance(F.ACC.a.AP)===ap0&&await F.balance(ACC.POWER)==='0','the suppliers\' account and the expense are as before');
  const l1=await listed(),was=await listed(m0),id=e.open_item_id;o.lists=[l0,l1,was].map(l=>[l.owed,l.deskOwed,l.bills.includes(id),l.open.includes(id),l.desk.includes(id)]);
  ok(l0.bills.includes(id)&&l0.open.includes(id)&&l0.desk.includes(id)&&!l1.bills.includes(id)&&!l1.open.includes(id)&&!l1.desk.includes(id),'the lists of bills, of what is owed and of what can be paid showed it before and do not now');
  ok(-Number(ap0)===l1.owed&&l1.owed===l1.deskOwed&&l0.owed===l1.owed+300,'both lists come to what the suppliers\' account says');ok(was.bills.includes(id)&&was.owed===l0.owed,'as of the moment before, the report still shows it');
  const y=o.row=await inList(e.expense_voucher_id);ok(y.open==='0'&&y.amount==='300'&&y.taken_back.reason===WHY&&!isNaN(Date.parse(y.taken_back.at)),'the shop\'s list of expenses keeps it, with nothing open, and says when and why it was taken back');
  const z=await inList((await spent('PAYABLE',7,{party_id:F.TRADER})).expense_voucher_id);ok(z.open==='7'&&z.taken_back===null,'an expense that stands: still open, not taken back');
  o.late=await refusal(()=>F.pay('payer',A,late));ok(o.late==='23514:supplier_payment_over_allocated','a payment approved before pays it no more | '+o.late);
  // a report in two pages, and between them commits a reversal that is older than the report's moment: the second page is refused
  const e3=of(await spent('PAYABLE',11,{party_id:F.TRADER}));await rapprove('boss',e3);let go,ready;const gate=new Promise(r=>{go=r;}),written=new Promise(r=>{ready=r;});
  const slow=as('boss',async tx=>{await tx`SELECT * FROM api.reverse_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(e3)},${key('slow')})`;ready();await gate;});await Promise.race([written,slow]);
  const T=(await admin`SELECT clock_timestamp()::text t`)[0].t,page=snap=>as('payer',tx=>tx`SELECT api.ui_supplier_report(${S('payer')},${A.T}::uuid,${EA.L}::uuid,${F.BAKERY.id}::uuid,NULL,'supplier_payables',${T}::timestamptz,0,${snap}) r`.then(r=>r[0].r)),s1=(await page(null)).snapshot;
  o.same=await refusal(async()=>{await page(s1);return 'OK';});go();await slow;o.page=await refusal(()=>page(s1));ok(o.same==='OK'&&o.page.startsWith('55000:HELD: REPORT_CHANGED'),'a report begun before goes on until the reversal is there, then starts again | '+o.page);
  const e2=await spent('PAYABLE',100,{party_id:F.TRADER}),pay=await F.payment(BANK,[[e2.open_item_id,40]],{party_id:F.TRADER});await F.payApproved(pay);await F.pay('payer',A,pay);
  o.paid=await why(()=>rplan(of(e2)));ok(o.paid==='23514:expense_reversal_is_paid [40]','40 of 100 is paid: not taken back | '+o.paid);ok((await F.position(A,e2.open_item_id)).outstanding==='60','and 60 is still owed');
});

// ======================================================================== out of the owner's pocket, and the right expense afterwards
await test('PEB-06',async(o,ok)=>{
  const rent=await F.balance(ACC.RENT),e=await spent('OWNER',55.25);let v;const q=of(e,{reason:'ভুল হিসাবে লেখা'});await rapprove('boss',q);const x=await nw(async()=>{v=await back('boss',q);});
  ok(x.out==='OK'&&same(writes(x.changed),RBASE)&&await F.balance(ACC.OWN)==='0'&&await F.balance(ACC.RENT)===rent,'one reversal and its journal; the owner is owed nothing | '+x.out);ok((await admin`SELECT reason r FROM fin.expense_reversal WHERE id=${v.result_id}`)[0].r===q.reason,'the reason is kept as it was written');
  await refused(o,ok,'the same expense a second time',()=>back('boss',q),'23505:expense_reversal_already');
  const old=(await admin`SELECT evidence_id ev, site_id, expense_account_id, amount::text, currency, actual_at, description FROM fin.expense_voucher WHERE id=${e.expense_voucher_id}`)[0];
  o.again=await why(()=>plan({site_id:old.site_id,expense_account_id:old.expense_account_id,amount:'55.25',currency:'XTS',actual_at:old.actual_at.toISOString(),paid_from:'OWNER',description:old.description,evidence_id:old.ev}));ok(o.again.startsWith('23505:expense_voucher_used'),'its voucher stays used | '+o.again);
  const right=await spent('OWNER',55.25,{expense_account_id:ACC.POWER});ok(await F.balance(ACC.OWN)==='-55.25'&&await F.balance(ACC.POWER)==='55.25'&&right.expense_voucher_id!==e.expense_voucher_id,'the right one is a new voucher');await undone('boss',of(right));
});

// ======================================================================== a bank account
await test('PEB-07',async(o,ok)=>{
  const f={bank_account_id:BANK,external_ref:'EXB-1',actual_at:iso(-50)},bank_evidence_id=await F.advice({...f,amount:'70',currency:'XTS'},{who:'payer'}),e=await done('boss',await req('BANK',70,{...f,bank_evidence_id}));
  await refused(o,ok,'an expense the bank paid, without the bank\'s own document (197)',()=>back('boss',of(e)),'23514:expense_reversal_request_invalid');ok(await F.balance(ACC.LED)!=='0','the bank account still says that it left');
});

// ======================================================================== one key
await test('PEB-08',async(o,ok)=>{
  const e=await spent('OWNER',12),q=of(e),k=key('one');await rapprove('boss',q);const v=await back('boss',q,k);let z;
  const x=await nw(async()=>{z=await back('boss',{...q,expense_voucher_id:q.expense_voucher_id.toUpperCase(),custodian_id:null},k);});ok(x.out==='OK'&&z.replayed&&z.result_id===v.result_id&&String(z.audit_seq)===String(v.audit_seq)&&empty(writes(x.changed)),'the same key and request, spelled otherwise: the stored answer | '+x.out);
  await refused(o,ok,'the same key, another reason',()=>back('boss',{...q,reason:'x'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key, another person',()=>back('karim',q,k),'23505:idempotency_key_reused_by_another_actor');
});

// ======================================================================== authority
await test('PEB-09',async(o,ok)=>{
  const e=await spent('OWNER',5),q=of(e),r=(l,f,want)=>refused(o,ok,l,f,want);await rapprove('boss',q);
  await r('no right at the shop',()=>back('setter',q),AUTH);await r('the right at another shop only',()=>back('nob',q),AUTH);await r('another tenant',()=>back('other',q,key('x'),B),AUTH);await r('an expense that does not exist',()=>back('boss',of({expense_voucher_id:uuid()})),AUTH);
  o.telling=[await why(()=>back('setter',q)),await why(()=>back('setter',of({expense_voucher_id:uuid()})))];ok(o.telling[0]===o.telling[1],'without the right nobody learns whether an expense exists | '+o.telling);
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.reverse_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('u')})`));ok(o.unbound.startsWith(UNBOUND),'nobody signed in | '+o.unbound);
  await F.whileSuspended(A,async()=>r('a suspended workspace',()=>back('boss',q),'55000:HELD: tenant not ACTIVE'));
  for(const [k,f] of [['no idempotency key',()=>back('boss',q,'')],['a list',()=>back('boss',[q])]])await r(k,f,'23514:reverse_operating_expense_request_invalid');await r('an unknown field',()=>back('boss',{...q,note:'x'}),'23514:expense_reversal_request_invalid');
  await r('the right at the shop and not at the root: an approval of money cannot be used',()=>back('noroot',q),AUTH);ok((await back('boss',q)).replayed===false,'(the one who asked may)');
});

// ======================================================================== what is wrong is said before the approval is asked
await test('PEB-10',async(o,ok)=>{
  const no=async(k,f,want)=>{const x=await why(async()=>rplan(await f()));o[k]=x;ok(x===want,k+': '+want+' | '+x);};
  const own=await spent('OWNER',5);await no('an unknown expense',async()=>of({expense_voucher_id:uuid()}),'23503:expense_reversal_unknown');await no('a cashier for what no drawer paid',async()=>of(own,{custodian_id:P.karim}),'23514:expense_reversal_request_invalid [custodian_id]');
  await till('karim');const e=await spent('CASH',50,{custodian_id:P.karim}),K=of(e,{custodian_id:P.karim}),R=of(e,{custodian_id:P.rahim});
  await no('cash without a cashier',async()=>of(e),'23514:expense_reversal_request_invalid [custodian_id]');await no('a cashier without a drawer',async()=>R,'23503:expense_reversal_no_shift');await no('somebody of another tenant',async()=>of(e,{custodian_id:P.other}),'23503:expense_reversal_custodian_unknown');
  await till('rahim');await no('another drawer while the one that paid is running',async()=>R,'23514:expense_reversal_other_drawer');
  await drawer('karim','HOLD');await no('a drawer on hold',async()=>K,'23514:expense_reversal_shift_state [HELD]');await no('another drawer while the one that paid is on hold',async()=>R,'23514:expense_reversal_other_drawer');
  const rel={site_id:MAIN.id,custodian_id:P.karim,action:'RELEASE',actual_at:at(),currency:'XTS'};await F.shift('boss',A,{...rel,evidence_id:await F.sheet('boss',SHIFT,rel)});ok(await why(()=>rplan(K))==='OK','(released: it passes)');
  o.suspended=await rolled(`UPDATE iam.membership SET state='SUSPENDED' WHERE tenant_id='${A.T}' AND principal_id='${P.karim}'`,planOf(K));ok(o.suspended==='23503:expense_reversal_custodian_unknown','a suspended cashier gets no money | '+o.suspended);
  o.account=await rolled(`UPDATE pay.cash_shift SET cash_ledger_account_id='${ACC.CASH2}' WHERE custodian_id='${P.karim}'`,planOf(K));ok(o.account==='23514:expense_reversal_cash_account','a drawer of another cash account | '+o.account);
  o.shop=await rolled(`UPDATE pay.cash_shift SET site_id='${BRANCH.id}' WHERE custodian_id='${P.karim}'`,planOf(K));ok(o.shop==='23503:expense_reversal_no_shift','a drawer of another shop | '+o.shop);
  o.period=await rolled(`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id='${EA.E}'`,planOf(of(own)));ok(o.period==='23514:expense_reversal_period_closed','a closed period | '+o.period);
  for(const [k,a] of [['the expense account no longer used',ACC.RENT],['the owner\'s account no longer used',ACC.OWN]]){o[k]=await rolled(`UPDATE fin.account SET state='INACTIVE' WHERE id='${a}'`,planOf(of(own)));ok(o[k]==='23514:expense_reversal_account_invalid',k+' | '+o[k]);}
  const d0=(await rplan(K)).effect_digest,d1=(await rplan({...K,reason:'another'})).effect_digest;ok(d0!==d1,'the approval covers the reason');await shut('karim');await till('karim');const d3=(await rplan(K)).effect_digest;ok(d3!==d0,'and the drawer: after a closing the next one needs another approval');await shut('karim');await no('the drawer that paid is closed',async()=>K,'23503:expense_reversal_no_shift');
  const d2=await rplan(R);ok(d2.effect_digest!==d0&&d2.paid_by===P.karim,'another drawer needs another approval');await shut('rahim');
});

// ======================================================================== the second person
await test('PEB-11',async(o,ok)=>{
  const e=await spent('OWNER',20),q=of(e);await refused(o,ok,'no approval',()=>back('boss',q),NO);const p=await rplan(q),rq=await F.approve(A,'boss',BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest},['rev1']);await refused(o,ok,'one of two reviewers',()=>back('boss',q),NO);
  await F.vote('rev2',A,rq);await refused(o,ok,'one who approved it does it',()=>back('rev1',q),'23514:expense_reversal_same_person');const twin=await spent('OWNER',20);await refused(o,ok,'the approval of another expense',()=>back('boss',of(twin)),NO);ok((await back('boss',q)).replayed===false,'with its own approval: taken back');
  const spoiled=async(k,q3,rv)=>{await rapprove('boss',q3,rv);const x=await why(()=>back('boss',q3));o[k]=x;ok(x==='23514:expense_reversal_same_person [approval]',k+' | '+x);await refused(o,ok,k+', nothing written',()=>back('boss',q3),'23514:expense_reversal_same_person');return q3;};
  const s=await spoiled('approved by the one who recorded the expense',of(await spent('OWNER',21,{},'rahim')),['rev1','rahim']);await rapprove('boss',s);ok((await back('boss',s)).replayed===false,'the same one, approved by two uninvolved people: taken back');
  const pq=await req('OWNER',22,{by:'rev1'});await approve('boss',pq,['rev2','rahim']);await spoiled('approved by the one who registered the voucher',of(await F.projection(await spend('boss',pq))));
  await till('rev1');const cq=await req('CASH',5,{custodian_id:P.rev1});await approve('boss',cq,['rev2','rahim']);const c=await F.projection(await spend('boss',cq));await spoiled('approved by the cashier who paid',of(c,{custodian_id:P.rev1}));
  await shut('rev1');await till('karim');await spoiled('approved by the cashier who paid, now that another gets it',of(c,{custodian_id:P.karim}));const g=await spent('CASH',6,{custodian_id:P.karim});await shut('karim');const G=await till('rev1');await spoiled('approved by the cashier who gets the money',of(g,{custodian_id:P.rev1}));ok((await pos(G)).expected==='995','the drawer has got nothing');await shut('rev1');
});

// ======================================================================== at the same time
await test('PEB-12',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)})))),outs=r=>r.map(x=>x.e??'OK').sort().join();
  const q=of(await spent('OWNER',31));await rapprove('boss',q);o.twice=outs(await settle([back('boss',q),back('boss',q)]));ok(o.twice==='23505:expense_reversal_already,OK','one expense under two keys: once | '+o.twice);
  const k=key('same'),q1=of(await spent('OWNER',32));await rapprove('boss',q1);const z=await settle([back('boss',q1,k),back('boss',q1,k),back('boss',q1,k)]);ok(z.every(x=>x.v)&&new Set(z.map(x=>x.v.result_id)).size===1&&z.filter(x=>x.v.replayed===false).length===1,'one key sent three times: once | '+outs(z));
  o.pay=[];for(let i=0;i<3;i++){const e=await spent('PAYABLE',60+i,{party_id:F.TRADER}),b=of(e),pay=await F.payment(BANK,[[e.open_item_id,60+i]],{party_id:F.TRADER});await rapprove('boss',b);await F.payApproved(pay);
    const both=[()=>back('boss',b),()=>F.pay('payer',A,pay)];if(i)both.reverse();const x=outs(await settle(both.map(f=>f()))),n=await F.position(A,e.open_item_id);o.pay.push(x+' '+n.state);ok((x==='23514:supplier_payment_over_allocated,OK'&&n.state==='TAKEN_BACK')||(x==='23514:expense_reversal_is_paid,OK'&&n.state==='CLEARED'),'paid or taken back, never both | '+x+' '+n.state);}
  const D=await till('karim'),full=LAST.karim,c=await spent('CASH',300,{custodian_id:P.karim}),cq=of(c,{custodian_id:P.karim});await rapprove('boss',cq);o.close=outs(await settle([back('boss',cq),drawer('karim','CLOSE',full)]));const l=await pos(D);
  ok(/^(OK,OK|23503:expense_reversal_no_shift,OK|23514:cash_shift_before_last_event,OK)$/.test(o.close)&&(l.state!=='CLOSED'||l.close.expected===(o.close==='OK,OK'?String(full):String(full-300))),'beside the closing count: counted before or after, never both | '+o.close);LAST.karim=full;if((await pos(D)).state==='OPEN')await shut('karim');
  // while another transaction holds the expense, its bill, or a cashier whose drawer paid or gets the money, the plan waits; for anything else it does not
  await till('karim');const h=await spent('CASH',7,{custodian_id:P.karim});await shut('karim');await till('rahim');const hq=of(h,{custodian_id:P.rahim}),y=await spent('PAYABLE',7,{party_id:F.TRADER});
  const held=async(name,q)=>{let e;await admin.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;e=await refusal(()=>admin.begin(async t2=>{await t2`SET LOCAL lock_timeout='300ms'`;await planOf(q)(t2);}));});return e.slice(0,5);};
  o.waits=[await held('fin.expense_reversal:'+A.T+':'+h.expense_voucher_id,hq),await held('pay.cash_custodian:'+A.T+':'+P.karim,hq),await held('pay.cash_custodian:'+A.T+':'+P.rahim,hq),await held('fin.open_item:'+A.T+':'+y.open_item_id,of(y)),await held('nothing',hq),await held('nothing',of(y))];
  ok(o.waits.join()==='55P03,55P03,55P03,55P03,OK,OK','the plan waits for the expense, for both cashiers and for the bill | '+o.waits);await shut('rahim');
});

// ======================================================================== below the command: the tables refuse what does not agree
await test('PEB-13',async(o,ok)=>{
  // rows are read as jsonb, which keeps the microseconds of a moment
  const put=(row,{role='c10_definer',flag='1',table='fin.expense_reversal'}={})=>refusal(()=>admin.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE '+role);await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer',${flag},true)`;await tx`INSERT INTO ${tx(table)} SELECT * FROM jsonb_populate_record(NULL::${tx(table)}, ${tx.json(row)}::jsonb)`;await tx`SET CONSTRAINTS ALL IMMEDIATE`;throw new Error('accepted, rolled back');}));
  const is=(k,x,want)=>{o[k]=x;ok(x.startsWith(want),k+': '+want+' | '+x);},from=async(s,n=0)=>(await admin`SELECT to_jsonb(r) j FROM fin.expense_reversal r JOIN fin.expense_voucher v ON v.id=r.expense_voucher_id WHERE v.paid_from=${s} ORDER BY r.created_at LIMIT 1 OFFSET ${n}`)[0].j,r=await from('OWNER'),r1=await from('OWNER',1),c=await from('CASH'),c1=await from('CASH',1);
  const bank=(await admin`SELECT id FROM fin.expense_voucher WHERE paid_from='BANK' LIMIT 1`)[0].id;
  is('no writer',await put({...r,id:uuid()},{flag:''}),'55000:HELD: fin.expense_reversal is produced only by its B04 S3 writer');is('the application itself',await put({...r,id:uuid()},{role:'c10_app_writer'}),'42501:');is('the same expense twice',await put({...r,id:uuid()}),'23505:');
  is('the journal of another expense',await put({...r1,id:uuid(),expense_voucher_id:r.expense_voucher_id}),'23514:expense_reversal_journal_mismatch');is('another amount',await put({...r,id:uuid(),amount:'1'}),'23514:expense_reversal_voucher_mismatch');is('what the bank paid',await put({...r,id:uuid(),expense_voucher_id:bank}),'23514:expense_reversal_voucher_mismatch');
  is('another day than its journal',await put({...r,id:uuid(),actual_at:new Date()}),'23514:expense_reversal_journal_mismatch');is('cash without a tender',await put({...c,id:uuid(),tender_id:null}),'23514:expense_reversal_voucher_mismatch');is('a tender for what no drawer paid',await put({...r,id:uuid(),tender_id:c.tender_id}),'23514:expense_reversal_voucher_mismatch');
  is('the tender of another reversal',await put({...c,id:uuid(),tender_id:c1.tender_id}),'23514:expense_reversal_tender_mismatch');is('approved by who asked',await put({...r,id:uuid(),approver_id:r.actor_id}),'23514:');is('approved by who recorded the expense',await put({...r,id:uuid(),actor_id:P.rahim,approver_id:P.boss}),'23514:expense_reversal_voucher_mismatch');
  // a payment that got onto the bill in spite of every guard: the reversal still refuses it
  const p1=await from('PAYABLE'),[{a1}]=await admin`SELECT to_jsonb(x) a1 FROM fin.open_item_allocation x LIMIT 1`,bill=(await admin`SELECT open_item_id id FROM fin.expense_voucher WHERE id=${p1.expense_voucher_id}`)[0].id;
  o.paid=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO fin.open_item_allocation SELECT * FROM jsonb_populate_record(NULL::fin.open_item_allocation, ${tx.json({...a1,id:uuid(),open_item_id:bill,occurrence_id:uuid(),original_allocation_id:null,amount:1})}::jsonb)`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;await tx`INSERT INTO fin.expense_reversal SELECT * FROM jsonb_populate_record(NULL::fin.expense_reversal, ${tx.json({...p1,id:uuid()})}::jsonb)`;throw new Error('accepted, rolled back');}));
  ok(o.paid==='23514:expense_reversal_is_paid','what is paid on is not taken back, whoever writes it | '+o.paid);
  o.change=await refusal(()=>admin`UPDATE fin.expense_reversal SET reason='x' WHERE id=${r.id}`);ok(o.change!=='OK','a reversal is never changed | '+o.change);
  const D=await till('karim'),[{t}]=await admin`SELECT to_jsonb(x) t FROM pay.tender x WHERE id=${c.tender_id}`,T={table:'pay.tender'},O2=uuid(),[oc]=await admin`SELECT * FROM ops.occurrence WHERE id=${t.occurrence_id}`;await admin`INSERT INTO ops.occurrence ${admin({...oc,id:O2,origin_id:O2})}`;
  const n={...t,id:uuid(),occurrence_id:O2,cash_shift_id:D,actual_at:new Date(),expense_reversal_id:uuid()};
  is('money into a drawer without its reversal',await put(n,T),'23503:insert or update on table "tender" violates foreign key constraint "tender_has_its_expense_reversal"');is('money into a drawer for the reversal of what no drawer paid',await put({...n,expense_reversal_id:r.id},T),'23503:');is('money that goes neither in nor out',await put({...n,direction:null},T),'23514:');is('money into a drawer for nothing',await put({...n,expense_reversal_id:null},T),'23514:');is('a taken back expense that takes money out',await put({...n,direction:'OUTFLOW'},T),'23514:');is('with a payee',await put({...n,party_id:F.TRADER},T),'23514:');
  is('a second tender for one reversal',await put({...n,expense_reversal_id:t.expense_reversal_id},T),'23505:');is('of a bank',await put({...n,cash_shift_id:null,bank_account_id:BANK,kind:'MANUAL_BANK'},T),'23514:');is('into a closed drawer',await put({...n,cash_shift_id:t.cash_shift_id},T),'23514:tender_cash_shift_mismatch');await shut('karim');
  const [gone]=await admin`SELECT v.open_item_id id FROM fin.expense_reversal r JOIN fin.expense_voucher v ON v.id=r.expense_voucher_id WHERE v.open_item_id IS NOT NULL LIMIT 1`,[{al}]=await admin`SELECT to_jsonb(x) al FROM fin.open_item_allocation x LIMIT 1`;is('a payment on what was taken back',await put({...al,id:uuid(),open_item_id:gone.id,amount:'1'},{table:'fin.open_item_allocation'}),'23514:open_item_allocation_taken_back');
});

// ======================================================================== the books at the end
await test('PEB-14',async(o,ok)=>{
  const [z]=o.z=await admin`SELECT (SELECT count(*)::int FROM fin.expense_reversal r WHERE NOT EXISTS (SELECT FROM ops.command_receipt c JOIN aud.audit_record a ON a.occurrence_id=c.occurrence_id WHERE c.occurrence_id=r.occurrence_id AND c.action_key=${BACK})) loose,
      (SELECT count(*)::int FROM fin.journal j WHERE j.effect_slot='fin.expense_reversal' AND NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.journal_id=j.id)) journals, (SELECT count(*)::int FROM pay.tender t WHERE t.expense_reversal_id IS NOT NULL AND NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.tender_id=t.id)) tenders,
      (SELECT trim_scale(sum(v.amount))::text FROM fin.expense_voucher v WHERE NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.expense_voucher_id=v.id)) stands, (SELECT trim_scale(coalesce(sum(v.amount),0))::text FROM fin.expense_voucher v WHERE v.paid_from='CASH' AND NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.expense_voucher_id=v.id)) cash,
      (SELECT trim_scale(sum(debit_base-credit_base))::text FROM fin.journal_line) net, (SELECT count(*)::int FROM fin.expense_reversal) n`;
  ok(z.n>10&&z.loose===0&&z.journals===0&&z.tenders===0,'every reversal has its receipt and audit row, every such journal and tender its reversal');ok(z.net==='0','all books balance');
  const e=Number(await F.balance(ACC.RENT))+Number(await F.balance(ACC.POWER));ok(Math.abs(e-Number(z.stands))<1e-9,'the expense accounts hold exactly the vouchers that stand | '+e);ok(Number(await F.balance(ACC.CASH))===-Number(z.cash),'cash fell by exactly the cash vouchers that stand');
});

notRun('PEB-15','Not built in r1: taking back what a bank account paid; taking back a part; an entry from one expense account to another; taking back a reversal; taking back an expense of a shop whose scope has ended; the document of the approval on the reviewer\'s screen.',
  ['the bank\'s document of money that comes back','a ruling who may do it for a closed shop','a card for an entry between expense accounts','K-156 document of a money approval','Operational Activation']);

await finish('b04_peb_postgres');
