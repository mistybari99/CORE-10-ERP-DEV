// Card K-185 (6), first way (lane L2, C10-PURCHASE), migration 197: an expense that a bank account paid is taken back when the bank's own document says that the money came back.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. The other sources are in tests/b04-pay-expense-back-postgres.mjs.
//   PBR-01 structure   PBR-02 the document   PBR-03 its registration   PBR-04 the money comes back   PBR-05 one key   PBR-06 refusals before the approval   PBR-07 the second person
//   PBR-08 at the same time   PBR-09 below the command   PBR-10 the books at the end   PBR-11 NOT_RUN
// Usage: node tests/b04-pay-bank-return-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sha,sleep} from './lib-b04.mjs';

const H=await harness('b04pbr',['karim','rahim','boss','payer','setter','buyer','shop','nob','head','elder','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const EXP='RecordOperatingExpense',BACK='ReverseOperatingExpense',MOVE='ReclassifyOperatingExpense',DOC='RegisterExpenseEvidence',SHIFT='ManageCashShift',NO='C1E01:enforcement_held:APPROVAL_INVALID';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','boss','payer','setter','buyer','shop','nob','head','elder'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{for(const a of [EXP,BACK,MOVE])await H.routePolicy(o.a,a);}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,EA,EA2}=F,END=await F.site(A,'owner',F.BAKERY),END2=await F.site(A,'owner',F.BAKERY);   // two shops to close
for(const s of [MAIN,END,END2])for(const p of ['karim','rahim','boss','rev1','rev2'])for(const a of [EXP,BACK,MOVE,DOC,SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,s.scope);
await F.grantAt(A,'nob',MOVE,BRANCH.scope);await F.grantAt(A,'head',MOVE,EA.L);await F.grantAt(A,'karim',MOVE,EA.L);await F.grantAt(A,'elder',MOVE,EA2.L);   // karim: the right at the shops and at their legal entity; elder: at another legal entity
for(const p of ['karim','rahim','boss','rev1','rev2'])for(const a of [EXP,BACK,MOVE])await A.grant(p,a);for(const p of ['nob','head','elder'])await A.grant(p,MOVE);await A.grant('rahim','ReviewAction');await A.grant('owner','CloseSite');
for(const a of ['RegisterBankPaymentEvidence','OpenEvidenceIntent'])for(const p of ['payer','rev1'])await F.grantAt(A,p,a,EA.L);
await F.grantAt(A,'setter','RegisterBankAccount',EA.L);await A.grant('setter','RegisterBankAccount');await F.grantAt(B,'other',MOVE,F.SB.scope);await B.grant('other',MOVE);
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing

// ---------------------------------------------------------------- the expense and its voucher
const TEXT=(request,over={})=>JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'SYNTHETIC expense voucher (NOT OPERATIONAL)',request,...over});
const intent=(who,X,s,text,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'EXPENSE',intent_key:'ex-'+uuid().slice(0,12),target_key:'operating_expense',version_key:'k139-r1',target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one)).then(r=>r.intent_id);
const artifact=(who,X,s,id,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT',subject_id:id,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC expense voucher (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
const paper=async(who,request,{X=A,s=MAIN}={})=>{const t=TEXT(request);return artifact(who,X,s,await intent(who,X,s,t),t);};
const ACC={};
const req=async(paid_from,amount,{by='boss',s=MAIN,X=A,said={},...over}={})=>{const r={site_id:s.id,expense_account_id:ACC.RENT,amount:String(amount),currency:'XTS',actual_at:at(),paid_from,description:'Synthetic electricity bill',...over};
  return {...r,evidence_id:await paper(by,{...r,...said},{X,s})};};
const plan=async(q,X=A)=>(await admin`SELECT api._operating_expense_plan(${X.T}::uuid,api._operating_expense_request(${admin.json(q)}::jsonb)) p`)[0].p;
const approve=async(who,q,reviewers)=>{const p=await plan(q);await F.approve(A,who,EXP,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const spend=(who,q,ik=key('ex'),X=A,conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_operating_expense(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const done=async(who,q)=>{await approve(who,q);return F.projection(await spend(who,q));};
const drawer=async(who,action,n)=>{const r={site_id:MAIN.id,custodian_id:P[who],action,actual_at:at(),currency:'XTS',...(n===undefined?{}:{counted_amount:String(n)})};return F.shift(who,A,{...r,evidence_id:await F.sheet(who,SHIFT,r)});};
const pos=id=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._cash_shift_position(${A.T}::uuid,${id}::uuid) r`)[0].r;});
const rolled=async(sql,f)=>{let e;try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;e=await refusal(()=>tx.savepoint(async t=>{await f(t);}));throw new Error('undo');});}catch(x){if(x.message!=='undo')throw x;}return e;};
const spent=async(from,n,over={},who='boss')=>done(who,await req(from,n,over));
// ---------------------------------------------------------------- the bank's document of money that came back
const moveTo=async(e,a)=>{const q={expense_voucher_id:e.expense_voucher_id,expense_account_id:a,reason:'Synthetic: wrong account'},p=(await admin`SELECT api._expense_reclassification_plan(${A.T}::uuid,api._expense_reclassification_request(${admin.json(q)}::jsonb)) p`)[0].p;await F.approve(A,'boss',MOVE,{amount:p.amount,currency:p.currency,digest:p.effect_digest});await as('boss',tx=>tx`SELECT * FROM api.reclassify_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('mv')})`);};
const RTEXT=(t,over={})=>JSON.stringify({schema:'k185.bank-return-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:t.bank_account_id,external_ref:t.external_ref,amount:String(t.amount),currency:t.currency??'XTS',actual_at:t.actual_at,...over});
const rintent=(who,text,{scope=EA.L,X=A,...over}={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:scope,intent_kind:'BANK_RETURN',intent_key:'br-'+uuid().slice(0,12),target_key:'bank_return',version_key:'k185-r1',target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('int')})`.then(one)).then(r=>r.intent_id);
const rartifact=(who,id,text,{scope=EA.L,X=A,...over}={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:scope,kind:'BANK_RETURN_ADVICE',subject_kind:'BANK_RETURN_INTENT',subject_id:id,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC bank document (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
const returned=async(t,{who='payer',over={},...p}={})=>{const text=RTEXT(t,over);return rartifact(who,await rintent(who,text,p),text,p);};
let nr=0;const BANKS={},ref=()=>'RET-'+(++nr);
// an expense paid by the bank, and the document of its return
const paid=async(n,over={},who='boss')=>{const f={bank_account_id:BANKS.ONE,external_ref:'PAID-'+(++nr),actual_at:at()},bank_evidence_id=await F.advice({...f,amount:String(n),currency:'XTS'},{who:'payer'});const e=await done(who,await req('BANK',n,{...f,bank_evidence_id,...over}));return {...e,amount:String(n),at:f.actual_at};};
const doc=async(e,over={},p={})=>returned({bank_account_id:BANKS.ONE,external_ref:ref(),amount:e.amount,actual_at:at(),...over},p);
const WHY='Synthetic: the shop paid twice',of=(e,bank_evidence_id,over={})=>({expense_voucher_id:e.expense_voucher_id,reason:WHY,...(bank_evidence_id?{bank_evidence_id}:{}),...over});
const form=q=>admin`SELECT api._expense_reversal_request(${admin.json(q)}::jsonb) r`.then(r=>r[0].r);
const rplan=async(q,sql=admin)=>(await sql`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${sql.json(q)}::jsonb)) p`)[0].p;
const rapprove=async(who,q,reviewers)=>{const p=await rplan(q);await F.approve(A,who,BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const back=(who,q,ik=key('bk'))=>as(who,tx=>tx`SELECT * FROM api.reverse_operating_expense(${S(who)},${A.T}::uuid,${tx.json(q)},${ik})`.then(one));
const undone=async(who,q)=>{await rapprove(who,q);return F.projection(await back(who,q));};
const lines=async j=>(await admin`SELECT l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.business_id=${F.BAKERY.id} b, l.site_id=${MAIN.id} s FROM fin.journal_line l WHERE l.journal_id=${j} ORDER BY l.line_no`).map(x=>[x.a,x.d,x.c,x.b,x.s]);
const RBASE={'fin.expense_reversal':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1,'pay.tender':1};
const MOVED={},MIS='23514:expense_reversal_bank_evidence_mismatch',FORM='23514:expense_reversal_request_invalid';

// ======================================================================== structure
await test('PBR-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const s of ['api.reverse_operating_expense(text,uuid,jsonb,text)','api.open_evidence_intent(text,uuid,jsonb,text)','api.register_evidence_artifact(text,uuid,jsonb,text)']){const f=await fn(s);ok(f.def&&f.owner==='c10_definer'&&f.app&&!f.reader&&!f.pub,s+' keeps its owner and its rights');}
  for(const s of ['ops.bank_return_advice_schema()','ops.bank_return_advice_violation(bytea)','api._expense_reversal_request(jsonb)','api._expense_reversal_plan(uuid,jsonb)','fin.check_expense_reversal()']){const f=await fn(s);ok(!f.def&&!f.app&&!f.reader&&!f.pub,s+': private');}
  const [c]=o.c=await admin`SELECT ops.bank_return_advice_schema()->>'authority_action' a, (SELECT count(*)::int FROM iam.grantable_action WHERE handler_migration='197') n`;ok(c.a==='RegisterBankPaymentEvidence'&&c.n===0,'no new right: who registers the bank\'s documents registers this one');
});

// ======================================================================== the document, in the rules of C/301 and C/299
await test('PBR-02',async(o,ok)=>{
  const t={bank_account_id:uuid(),external_ref:'X-1',amount:'5',actual_at:iso(-50)},body=RTEXT(t),bad=async(text)=>(await admin`SELECT ops.bank_return_advice_violation(${Buffer.from(text)}) v`)[0].v;ok(await bad(body)===null,'a good document');
  for(const [k,text,want] of [['no JSON','x','not_json'],['a list','[]','not_object'],['a member twice',body.slice(0,-1)+',"amount":"6"}','duplicate_member'],['one more member',RTEXT(t,{note:'x'}),'members'],['the schema of a payment',RTEXT(t,{schema:'c261.bank-payment-advice.synthetic.r1'}),'schema'],['no label',RTEXT(t,{label:''}),'label'],['no amount of money',RTEXT(t,{amount:'0'}),'amount: out of range'],['an account that is no id',RTEXT(t,{bank_account_id:'x'}),'bank_account_id'],['a time without a zone',RTEXT(t,{actual_at:'2026-01-01'}),'actual_at']])
    {const x=await bad(text);o[k]=x;ok(x===want,k+' | '+x);}
  await refused(o,ok,'without a synthetic context',async()=>rartifact('payer',uuid(),body),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact BANK_RETURN_ADVICE');
});
await H.normalMode();await F.open();
{const acc=(code,kind)=>F.account(A.T,EA.E,code,kind);Object.assign(ACC,{RENT:await acc('5100','EXPENSE'),POWER:await acc('5200','EXPENSE'),OWN:await acc('2300','LIABILITY'),CASH:await acc('1010','ASSET'),LED:await acc('1020','ASSET'),LED2:await acc('1021','ASSET')});}
for(const [r,a] of [['OWNER_SUSPENSE',ACC.OWN],['CASH_ON_HAND',ACC.CASH]])await F.role('setter',A,EA,r,a);
BANKS.ONE=(await F.newBank('setter',A,F.bankReq(EA,ACC.LED))).result_id;BANKS.TWO=(await F.newBank('setter',A,F.bankReq(EA,ACC.LED2))).result_id;
await test('PBR-03',async(o,ok)=>{
  const t={bank_account_id:BANKS.ONE,external_ref:'DOC-1',amount:'5',currency:'XTS',actual_at:iso(-50)},text=RTEXT(t),r=(l,f,want)=>refused(o,ok,l,f,want);
  await r('another target',()=>rintent('payer',text,{target_key:'bank_payment'}),'23514:evidence_intent_bank_return_target_invalid');await F.grantAt(A,'payer','OpenEvidenceIntent',MAIN.scope);await r('at a shop',()=>rintent('payer',text,{scope:MAIN.scope}),'23514:evidence_intent_bank_return_scope_not_entity');
  const id=await rintent('payer',text);await r('without the right to register the bank\'s documents',()=>rartifact('buyer',id,text),AUTH);
  await r('as a document of a payment',()=>F.bankArtifact('payer',A,EA,id,text),'23514:bank_payment_advice_invalid');await r('other bytes',()=>rartifact('payer',id,RTEXT(t,{amount:'6'})),'23514:evidence_intent_digest_mismatch');
  const pay=F.adviceText(t),pid=await rintent('payer',pay);await r('a payment\'s document as a return',()=>rartifact('payer',pid,pay),'23514:bank_return_advice_invalid');
  const a=await rartifact('payer',id,text);const [p]=await admin`SELECT p.kind k, p.subject_kind s, p.intent_kind i, t.subject_kind ts, t.subject_ref=${id} r, num_nonnulls(t.bank_return_intent_id)=1 one FROM ops.artifact_provenance p JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id WHERE p.artifact_id=${a}`;
  ok(p.k==='BANK_RETURN_ADVICE'&&p.s==='BANK_RETURN_INTENT'&&p.i==='BANK_RETURN'&&p.ts==='BANK_RETURN_INTENT'&&p.r&&p.one,'registered, with its own kind and intent');
  // and it proves no payment
  const x=await req('BANK',5,{bank_account_id:BANKS.ONE,external_ref:'DOC-1',actual_at:t.actual_at,bank_evidence_id:a});o.out=await why(()=>plan(x));ok(o.out==='23503:expense_bank_evidence_unknown','a return pays no expense | '+o.out);
});

// ======================================================================== the money comes back, worked out by hand
await test('PBR-04',async(o,ok)=>{
  const led=await F.balance(ACC.LED),rent=await F.balance(ACC.RENT),e=await paid(70);ok(await F.balance(ACC.LED)===String(Number(led)-70),'70 left the bank account');
  const when=at(),d=await doc(e,{external_ref:'BACK-1',actual_at:when}),q=of(e,d),p=o.plan=await rapprove('boss',q);let v;ok(p.amount==='70'&&p.bank_account_id===BANKS.ONE&&p.external_ref==='BACK-1'&&p.bank_document_by===P.payer&&p.cash_shift_id===null,'the plan: what the bank\'s document says');
  await sleep(30);const x=await nw(async()=>{v=await back('boss',q);});ok(x.out==='OK'&&same(writes(x.changed),RBASE),'one reversal, one journal of two lines, one tender | '+x.out);const r=o.projection=await F.projection(v);
  o.lines=await lines(r.journal_id);ok(JSON.stringify(o.lines)===JSON.stringify([[ACC.RENT,'0','70',true,true],[ACC.LED,'70','0',true,true]]),'Cr expense 70, Dr bank 70, at the same shop');ok(await F.balance(ACC.LED)===led&&await F.balance(ACC.RENT)===rent,'both accounts are as before');
  const [t]=o.tender=await admin`SELECT t.kind, t.direction d, t.bank_account_id=${BANKS.ONE} b, t.external_ref ref, t.evidence_id=${d} ev, t.actual_at=${when}::timestamptz a, num_nonnulls(t.party_id,t.expense_account_id,t.cash_shift_id,t.actor_id,t.approver_id) n, j.posted_at=${when}::timestamptz p, r.actual_at=${when}::timestamptz ra, j.original_journal_id=${e.journal_id} o FROM pay.tender t JOIN fin.expense_reversal r ON r.tender_id=t.id JOIN fin.journal j ON j.id=r.journal_id WHERE t.id=${r.tender_id}`;
  ok(t.kind==='MANUAL_BANK'&&t.d==='INFLOW'&&t.b&&t.ref==='BACK-1'&&t.ev&&t.n===0,'the tender brings the money into that account, with the bank\'s reference and document');ok(t.a&&t.p&&t.ra&&t.o,'all dated when the bank says that it came; the journal is the linked opposite');
  await refused(o,ok,'the same expense a second time',()=>back('boss',of(e,d)),'23505:expense_reversal_already');
});

// ======================================================================== one key
await test('PBR-05',async(o,ok)=>{
  const e=await paid(12),d=await doc(e),q=of(e,d),k=key('one');await rapprove('boss',q);const v=await back('boss',q,k);let z;
  const x=await nw(async()=>{z=await back('boss',{...q,bank_evidence_id:d.toUpperCase(),custodian_id:null},k);});ok(x.out==='OK'&&z.replayed&&z.result_id===v.result_id&&empty(writes(x.changed)),'the same key and request, spelled otherwise: the stored answer | '+x.out);
  await refused(o,ok,'the same key, another document',()=>back('boss',{...q,bank_evidence_id:uuid()},k),'23505:idempotency_key_reused_with_different_payload');
});

// ======================================================================== what is wrong is said before the approval is asked
await test('PBR-06',async(o,ok)=>{
  const no=async(k,q,want)=>{const x=await why(async()=>rplan(await q));o[k]=x;ok(x===want,k+': '+want+' | '+x);},e=await paid(40),own=await spent('OWNER',5),good=await doc(e);
  await no('no document',of(e),FORM+' [bank_evidence_id]');await no('a cashier for what the bank paid',of(e,good,{custodian_id:P.karim}),FORM+' [custodian_id]');await no('a bank\'s document for what the owner paid',of(own,good),FORM+' [bank_evidence_id]');await no('a document that is no id',of(e,'x'),FORM+' [bank_evidence_id]');
  await no('a document that does not exist',of(e,uuid()),'23503:expense_reversal_bank_evidence_unknown');const [pd]=await admin`SELECT evidence_id id FROM pay.tender WHERE bank_account_id=${BANKS.ONE} AND direction='OUTFLOW' LIMIT 1`;await no('the document of a payment',of(e,pd.id),'23503:expense_reversal_bank_evidence_unknown');
  await no('a part',of(e,await doc(e,{amount:'39.99'})),MIS+' [amount]');await no('more than was paid',of(e,await doc(e,{amount:'41'})),MIS+' [amount]');await no('another bank account',of(e,await doc(e,{bank_account_id:BANKS.TWO})),MIS+' [bank_account_id]');
  await no('another currency',of(e,await doc(e,{currency:'USD'})),MIS+' [currency]');await no('before it was paid',of(e,await doc(e,{actual_at:new Date(Date.parse(e.at)-1).toISOString()})),MIS+' [actual_at]');await no('in the future',of(e,await doc(e,{actual_at:iso(3_600_000)})),MIS+' [actual_at]');
  await no('two facts at once',of(e,await doc(e,{amount:'1',currency:'USD'})),MIS+' [amount,currency]');
  const [u]=await admin`SELECT external_ref r FROM pay.tender WHERE bank_account_id=${BANKS.ONE} LIMIT 1`;await no('a reference that account has already',of(e,await doc(e,{external_ref:u.r})),'23505:expense_reversal_bank_reference_used');
  const q=of(e,good),plans=t=>rplan(q,t);o.period=await rolled(`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id='${EA.E}'`,plans);ok(o.period==='23514:expense_reversal_period_closed','a closed period | '+o.period);
  o.account=await rolled(`UPDATE fin.account SET state='INACTIVE' WHERE id='${ACC.LED}'`,plans);ok(o.account==='23514:expense_reversal_account_invalid','the account of the bank no longer used | '+o.account);
  for(const a of ['RegisterBankPaymentEvidence','OpenEvidenceIntent'])await F.grantAt(A,'payer',a,EA2.L);await no('a document of another legal entity',of(e,await doc(e,{},{scope:EA2.L})),'23503:expense_reversal_bank_evidence_unknown');
  // the period is the one of the bank's date, not today's: the expense and its document made 40 and 35 days old, one period per side
  const old=await doc(e,{actual_at:iso(-35*86400_000)}),qo=of(e,old),aged=`UPDATE fin.expense_voucher SET actual_at=now()-interval '40 days' WHERE id='${e.expense_voucher_id}';UPDATE fin.fiscal_period SET `,mine=` WHERE entity_id='${EA.E}'`;
  o.today=await rolled(aged+`starts_on=current_date-1`+mine,t=>rplan(qo,t));ok(o.today==='23514:expense_reversal_period_closed','a period for today, none for the bank\'s date | '+o.today);o.then=await rolled(aged+`starts_on=current_date-60, ends_on=current_date-30`+mine,t=>rplan(qo,t));ok(o.then==='OK','a period for the bank\'s date, none for today | '+o.then);
  ok((await rplan(q)).effect_digest!==(await rplan(of(e,await doc(e)))).effect_digest,'the approval covers the document');
  await moveTo(e,ACC.POWER);await no('while it stands on another expense account',q,'55000:HELD: EXPENSE_BANK_REVERSAL_MOVED: this expense stands on another expense account than the one the bank paid it from; not built');await moveTo(e,ACC.RENT);
  await no('the bank\'s date is before the move',q,'55000:HELD: EXPENSE_BANK_REVERSAL_BEFORE_MOVE: the bank says that the money came back before this expense was last moved between expense accounts; not built');
  const late=await doc(e),r=o.late=await undone('boss',of(e,late));MOVED.r=r.expense_reversal_id;const [d]=await admin`SELECT trim_scale(coalesce(sum(l.debit_base-l.credit_base) FILTER (WHERE l.account_id=${ACC.POWER}),0))::text p, trim_scale(coalesce(sum(l.debit_base-l.credit_base) FILTER (WHERE l.account_id=${ACC.RENT}),0))::text r FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id JOIN fin.expense_reversal x ON x.id=${MOVED.r} WHERE j.posted_at<=x.actual_at AND (j.id=${e.journal_id} OR j.id=x.journal_id OR j.id IN (SELECT journal_id FROM fin.expense_reclassification WHERE expense_voucher_id=${e.expense_voucher_id}))`;ok(d.p==='0'&&d.r==='0','back after the move: at the bank\'s date both expense accounts are clean | '+JSON.stringify(d));
});

// ======================================================================== the second person
await test('PBR-07',async(o,ok)=>{
  const e=await paid(20),d=await doc(e,{},{who:'rev1'}),q=of(e,d);await refused(o,ok,'no approval',()=>back('boss',q),NO);await rapprove('boss',q);
  await refused(o,ok,'approved by the one who registered the bank\'s document',()=>back('boss',q),'23514:expense_reversal_same_person');await rapprove('boss',q,['rev2','rahim']);ok((await back('boss',q)).replayed===false,'approved by two uninvolved people: taken back');
});

// ======================================================================== at the same time
await test('PBR-08',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)})))),outs=r=>r.map(x=>x.e??'OK').sort().join();
  const e=await paid(31),q=of(e,await doc(e));await rapprove('boss',q);o.twice=outs(await settle([back('boss',q),back('boss',q)]));ok(o.twice==='23505:expense_reversal_already,OK','one expense under two keys: once | '+o.twice);
  // one return for two expenses of the same amount
  const a=await paid(32),b=await paid(32),d=await doc(b),qa=of(a,d),qb=of(b,d);await rapprove('boss',qa);await rapprove('boss',qb);o.one=outs(await settle([back('boss',qa),back('boss',qb)]));ok(o.one==='23505:expense_reversal_bank_reference_used,OK','one document takes back one expense | '+o.one);
  const c=await paid(33),qc=of(c,await doc(c)),held=async name=>{let r;await admin.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;r=await refusal(()=>admin.begin(async t2=>{await t2`SET LOCAL lock_timeout='300ms'`;await rplan(qc,t2);}));});return r.slice(0,5);};
  o.waits=[await held('fin.expense_reversal:'+A.T+':'+c.expense_voucher_id),await held('pay.bank_account:'+A.T+':'+BANKS.ONE),await held('nothing')];ok(o.waits.join()==='55P03,55P03,OK','the plan waits for the expense and for the bank account | '+o.waits);
});

// ======================================================================== below the command: the tables refuse what does not agree
await test('PBR-09',async(o,ok)=>{
  const put=(row,table='fin.expense_reversal')=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;await tx`INSERT INTO ${tx(table)} SELECT * FROM jsonb_populate_record(NULL::${tx(table)}, ${tx.json(row)}::jsonb)`;await tx`SET CONSTRAINTS ALL IMMEDIATE`;throw new Error('accepted, rolled back');}));
  const is=(k,x,want)=>{o[k]=x;ok(x.startsWith(want),k+': '+want+' | '+x);},rows=await admin`SELECT to_jsonb(r) r, to_jsonb(t) t FROM fin.expense_reversal r JOIN pay.tender t ON t.id=r.tender_id WHERE t.bank_account_id IS NOT NULL ORDER BY r.created_at`,{r,t}=rows[0],r1=rows[1].r,T='pay.tender';
  is('without the money',await put({...r,id:uuid(),tender_id:null}),'23514:expense_reversal_voucher_mismatch');is('the money of another return',await put({...r,id:uuid(),tender_id:r1.tender_id}),'23514:expense_reversal_tender_mismatch');
  const O=uuid(),[oc]=await admin`SELECT * FROM ops.occurrence WHERE id=${t.occurrence_id}`;await admin`INSERT INTO ops.occurrence ${admin({...oc,id:O,origin_id:O})}`;const n={...t,id:uuid(),occurrence_id:O,external_ref:'NEW-1',evidence_id:await doc({amount:'1'}),expense_reversal_id:uuid()};is('one document for two returns',await put({...n,evidence_id:t.evidence_id},T),'23505:');
  // the whole consistent set taken out and put in again, each time with one thing wrong; with nothing wrong it goes in
  const again=async(x,sql)=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.expense_reversal WHERE id=${x.id}`;if(sql)await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO fin.expense_reversal SELECT * FROM jsonb_populate_record(NULL::fin.expense_reversal, ${tx.json(x)}::jsonb)`;throw new Error('accepted, rolled back');}));
  const set=c=>`UPDATE pay.tender SET ${c} WHERE id='${t.id}'`,[pay]=await admin`SELECT p.evidence_id id FROM pay.tender p JOIN fin.expense_voucher v ON v.tender_id=p.id WHERE v.id=${r.expense_voucher_id}`,MM='23514:expense_reversal_tender_mismatch';
  o.whole=await again(r);ok(o.whole.includes('accepted'),'with nothing wrong it goes in | '+o.whole);is('into another bank account',await again(r,set(`bank_account_id='${BANKS.TWO}'`)),MM);is('into another ledger account',await again(r,set(`bank_ledger_account_id='${ACC.LED2}'`)),MM);is('with the document of the payment',await again(r,set(`evidence_id='${pay.id}'`)),MM);
  const [mv]=await admin`SELECT to_jsonb(x) r FROM fin.expense_reversal x WHERE id=${MOVED.r}`;o.mw=await again(mv.r);ok(o.mw.includes('accepted'),'a moved one, put back before the bank\'s date, goes in | '+o.mw);is('dated before a move',await again(mv.r,`UPDATE fin.expense_reclassification SET actual_at=now() WHERE expense_voucher_id='${mv.r.expense_voucher_id}'`),'23514:expense_reversal_before_move');
  is('money without its reversal',await put(n,T),'23503:insert or update on table "tender" violates foreign key constraint "tender_has_its_expense_reversal"');is('money that goes out for it',await put({...n,direction:'OUTFLOW'},T),'23514:');is('with a payee',await put({...n,party_id:F.TRADER},T),'23514:');is('without the bank\'s document',await put({...n,evidence_id:null},T),'23514:');
  is('without a direction',await put({...n,direction:null},T),'23514:');is('without its time',await put({...n,actual_at:null},T),'23514:');is('money in for nothing',await put({...n,expense_reversal_id:null},T),'23514:');is('with a drawer',await put({...n,cash_shift_id:uuid()},T),'23514:');is('the bank\'s reference twice',await put({...n,external_ref:t.external_ref},T),'23505:');
});

// ======================================================================== the books at the end
await test('PBR-10',async(o,ok)=>{
  const [z]=o.z=await admin`SELECT (SELECT trim_scale(sum(debit_base-credit_base))::text FROM fin.journal_line) net, (SELECT trim_scale(coalesce(sum(CASE t.direction WHEN 'INFLOW' THEN t.amount ELSE -t.amount END),0))::text FROM pay.tender t WHERE t.bank_account_id=${BANKS.ONE}) bank,
     (SELECT trim_scale(sum(v.amount))::text FROM fin.expense_voucher v WHERE NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.expense_voucher_id=v.id)) stands, (SELECT count(*)::int FROM fin.expense_reversal r JOIN pay.tender t ON t.id=r.tender_id WHERE t.bank_account_id IS NOT NULL) n`;
  ok(z.n>=6&&z.net==='0','all books balance | '+z.n);ok(await F.balance(ACC.LED)===z.bank,'the bank account holds exactly its money in and out | '+z.bank);ok(String(Number(await F.balance(ACC.RENT))+Number(await F.balance(ACC.POWER)))===z.stands,'the expense accounts hold exactly what stands | '+z.stands);
});

notRun('PBR-11','Not built in r1: money that came back before the expense was moved to another expense account (HELD); a bank that repeats the payment\'s reference; a part that comes back; money that comes back into another bank account or in cash; money that a supplier sends back; the page for the bank\'s document; the shop\'s list of running costs still offers no button for it.',
  ['a partial return of an expense','C10-CONNECT and C10-SCREENS: the document and the button','Operational Activation']);

await finish('b04_pbr_postgres');
