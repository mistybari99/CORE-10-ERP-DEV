// Card K-185 (6), second way (lane L2, C10-PURCHASE), migration 201: ReclassifyOperatingExpense r1, an expense written on the wrong expense account goes to the right one; no money moves.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. The expense itself is in tests/b04-pay-expense-postgres.mjs, C-324 in tests/b04-pay-expense-back-postgres.mjs.
//   PEA-01 structure   PEA-02 no live marker   PEA-03 the request   PEA-04 one move by hand, for every source   PEA-05 moved again, and back   PEA-06 taken back
//   PEA-07 one key   PEA-08 authority, and a closed shop   PEA-09 refusals before the approval   PEA-10 the second person   PEA-11 at the same time   PEA-12 below the command
//   PEA-13 the books at the end   PEA-14 NOT_RUN
// Usage: node tests/b04-pay-expense-account-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sha,sleep} from './lib-b04.mjs';

const H=await harness('b04pea',['karim','rahim','boss','payer','setter','buyer','shop','nob','head','elder','other']);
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
for(const a of ['RegisterBankPaymentEvidence','OpenEvidenceIntent'])await F.grantAt(A,'payer',a,EA.L);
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
// ---------------------------------------------------------------- moving it
const form=q=>admin`SELECT api._expense_reclassification_request(${admin.json(q)}::jsonb) r`.then(r=>r[0].r);
const mplan=async(q,sql=admin)=>(await sql`SELECT api._expense_reclassification_plan(${A.T}::uuid,api._expense_reclassification_request(${sql.json(q)}::jsonb)) p`)[0].p;
const mapprove=async(who,q,reviewers)=>{const p=await mplan(q);await F.approve(A,who,MOVE,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const move=(who,q,ik=key('mv'),X=A)=>as(who,tx=>tx`SELECT * FROM api.reclassify_operating_expense(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));
const moved=async(who,q)=>{await mapprove(who,q);return F.projection(await move(who,q));};
const WHY='Synthetic: wrong account',to=(e,a,over={})=>({expense_voucher_id:e.expense_voucher_id,expense_account_id:a,reason:WHY,...over});
const bplan=async q=>(await admin`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${admin.json(q)}::jsonb)) p`)[0].p,of=(e,over={})=>({expense_voucher_id:e.expense_voucher_id,reason:'Synthetic: typed twice',...over});
const bapprove=async(who,q)=>{const p=await bplan(q);await F.approve(A,who,BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest});return q;};
const back=(who,q,ik=key('bk'))=>as(who,tx=>tx`SELECT * FROM api.reverse_operating_expense(${S(who)},${A.T}::uuid,${tx.json(q)},${ik})`.then(one));
const lines=async(j,s=MAIN)=>(await admin`SELECT l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.business_id=${F.BAKERY.id} b, l.site_id=${s.id} s FROM fin.journal_line l WHERE l.journal_id=${j} ORDER BY l.line_no`).map(x=>[x.a,x.d,x.c,x.b,x.s]);
const MBASE={'fin.expense_reclassification':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
const standsOn=async e=>(await admin`SELECT fin.expense_account_now(${A.T}::uuid,${e.expense_voucher_id}::uuid) a`)[0].a;

// ======================================================================== structure
await test('PEA-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const c=await fn('api.reclassify_operating_expense(text,uuid,jsonb,text)');ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,'the command: definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const s of ['api._expense_reclassification_request(jsonb)','api._expense_reclassification_plan(uuid,jsonb)','api._expense_reversal_plan(uuid,jsonb)','fin.expense_account_now(uuid,uuid)','fin.check_expense_reclassification()','fin.guard_expense_reversal_not_moved()','fin.guard_role_not_an_expense()']){
    const f=await fn(s);ok(!f.def&&f.cfg.includes('pg_catalog')&&!f.app&&!f.reader&&!f.pub,s+': private');}
  const [k]=o.k=await admin`SELECT g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key=${MOVE}`;
  ok(k.sk==='MONETARY'&&k.s==='SUPPORTED'&&k.f===false&&k.k5==='MANDATORY:{reclassify_operating_expense}','K-1 and K-5: one key, no default grant');
  const [t]=o.table=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') upd,
      has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') OR has_any_column_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT bool_and(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%') AND count(*)=2 FROM pg_policy p WHERE p.polrelid=c.oid) pol FROM pg_class c WHERE c.oid='fin.expense_reclassification'::regclass`;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.pol,'moves: forced row security bound to tenant and live marker, insert only, nothing for the application');
});

// ======================================================================== no live marker
await test('PEA-02',async(o,ok)=>{
  ok(!(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m,'the database is not armed yet');await refused(o,ok,'without a synthetic context',()=>move('boss',{expense_voucher_id:uuid(),expense_account_id:uuid(),reason:WHY}),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: '+MOVE);
});
await H.normalMode();await F.open();
{const acc=(code,kind)=>F.account(A.T,EA.E,code,kind);Object.assign(ACC,{RENT:await acc('5100','EXPENSE'),POWER:await acc('5200','EXPENSE'),FUEL:await acc('5300','EXPENSE'),FREE:await acc('5400','EXPENSE'),OS:await acc('6900','EXPENSE'),OWN:await acc('2300','LIABILITY'),CASH:await acc('1010','ASSET'),LED:await acc('1020','ASSET')});}
ACC.ELSE=await F.account(A.T,EA2.E,'5100','EXPENSE');
for(const [r,a] of [['OWNER_SUSPENSE',ACC.OWN],['CASH_ON_HAND',ACC.CASH],['CASH_OVER_SHORT',ACC.OS]])await F.role('setter',A,EA,r,a);
const BANK=(await F.newBank('setter',A,F.bankReq(EA,ACC.LED))).result_id;

// ======================================================================== the request
await test('PEA-03',async(o,ok)=>{
  const r={expense_voucher_id:uuid(),expense_account_id:uuid(),reason:WHY};
  for(const [k,q,want] of [['a list',[r],'request'],['no expense',{...r,expense_voucher_id:undefined},'expense_voucher_id'],['no account',{...r,expense_account_id:undefined},'expense_account_id'],['an account that is no id',{...r,expense_account_id:'x'},'expense_account_id'],
      ['no reason',{...r,reason:undefined},'reason'],['an empty reason',{...r,reason:''},'reason'],['only blanks',{...r,reason:'\u00a0\u200b'},'reason'],['a blank before it',{...r,reason:' x'},'reason'],['two lines',{...r,reason:'a\nb'},'reason'],
      ['a sign that turns the letters round',{...r,reason:'a\u202eb'},'reason'],['201 letters',{...r,reason:'x'.repeat(201)},'reason'],['an amount',{...r,amount:'1'},'amount: not of this request']]){
    const x=await why(()=>form(JSON.parse(JSON.stringify(q))));o[k]=x;ok(x==='23514:expense_reclassification_request_invalid ['+want+']',k+' | '+x);}
  const bn='ভুল হিসাবে লেখা';ok((await form({...r,reason:bn})).reason===bn&&(await form({...r,reason:'x'.repeat(200)})).reason.length===200,'Bangla is kept as it is; 200 letters');
  ok((await form({...r,expense_account_id:r.expense_account_id.toUpperCase()})).expense_account_id===r.expense_account_id,'one spelling of an id');
});

// ======================================================================== one move, worked out by hand, for every source
const E={};
await test('PEA-04',async(o,ok)=>{
  const D=(await drawer('karim','OPEN',1000)).result_id,f={bank_account_id:BANK,external_ref:'EXM-1',actual_at:iso(-50)};
  E.CASH=await spent('CASH',120,{custodian_id:P.karim});E.PAYABLE=await spent('PAYABLE',300,{party_id:F.TRADER});E.OWNER=await spent('OWNER',55.25);
  E.BANK=await done('boss',await req('BANK',70,{...f,bank_evidence_id:await F.advice({...f,amount:'70',currency:'XTS'},{who:'payer'})}));
  ok(await F.balance(ACC.RENT)==='545.25','all four stand on the wrong account: 120 + 300 + 55.25 + 70');
  const others=async()=>[await F.balance(ACC.CASH),await F.balance(ACC.LED),await F.balance(ACC.OWN),await F.balance(F.ACC.a.AP),(await pos(D)).expected,(await F.position(A,E.PAYABLE.open_item_id)).outstanding].join(),before=o.before=await others();let sum=0;
  for(const [src,n] of [['CASH',120],['PAYABLE',300],['OWNER',55.25],['BANK',70]]){
    const e=E[src],q=to(e,ACC.POWER),p=await mapprove('boss',q);let v;ok(p.amount===String(n)&&p.from_account_id===ACC.RENT&&p.step===1&&p.recorded_by===P.boss&&p.voucher_by===P.boss,src+': the plan');
    const x=await nw(async()=>{v=await move('boss',q);});ok(x.out==='OK'&&same(writes(x.changed),MBASE),src+': one move and its journal of two lines, no tender | '+x.out);sum+=n;
    const r=await F.projection(v);o[src]=await lines(r.journal_id);ok(JSON.stringify(o[src])===JSON.stringify([[ACC.POWER,String(n),'0',true,true],[ACC.RENT,'0',String(n),true,true]]),src+': Dr the right account, Cr the wrong one, at the same shop');
    ok(r.expense_reclassification_id===v.result_id&&r.state==='MOVED'&&r.contract==='k185.reclassify-operating-expense.synthetic.r1'&&[P.rev1,P.rev2].includes(r.approved_by),src+': the stored answer');
    ok(await F.balance(ACC.POWER)===String(sum)&&await F.balance(ACC.RENT)===String(545.25-sum)&&await standsOn(e)===ACC.POWER,src+': '+sum+' on the right account');
    const [z]=await admin`SELECT v.expense_account_id=${ACC.RENT} a, m.reason, j.original_journal_id IS NULL n, a.seq::text seq, a.scope_id=${MAIN.scope} sc, a.subject_table tb FROM fin.expense_reclassification m JOIN fin.expense_voucher v ON v.id=m.expense_voucher_id JOIN fin.journal j ON j.id=m.journal_id JOIN aud.audit_record a ON a.subject_id=m.id WHERE m.id=${v.result_id}`;
    ok(z.a&&z.reason===WHY&&z.n&&z.seq===String(v.audit_seq)&&z.sc&&z.tb==='fin.expense_reclassification',src+': the voucher keeps its account; the reason is kept; the audit row stands at the shop');}
  ok(await others()===before,'the drawer, the bank account, the debt and the owner\'s account are as they were | '+before);
  // what is owed is still paid as before
  await A.grant('payer','RecordManualBankTender');for(const p of ['rev1','rev2'])await A.grant(p,'RecordManualBankTender');await F.grantAt(A,'payer','RecordManualBankTender',EA.L);
  const pay=await F.payment(BANK,[[E.PAYABLE.open_item_id,300]],{party_id:F.TRADER});await F.payApproved(pay);await F.pay('payer',A,pay);ok((await F.position(A,E.PAYABLE.open_item_id)).state==='CLEARED','the moved debt is paid as before');
  const e=await spent('PAYABLE',9,{party_id:F.TRADER}),half=await F.payment(BANK,[[e.open_item_id,4]],{party_id:F.TRADER});await F.payApproved(half);await F.pay('payer',A,half);await moved('boss',to(e,ACC.POWER));ok(await standsOn(e)===ACC.POWER&&(await F.position(A,e.open_item_id)).outstanding==='5','a debt that is partly paid is moved too, and 5 is still owed');
});

// ======================================================================== again, and back to where it was
await test('PEA-05',async(o,ok)=>{
  const e=await spent('OWNER',40),a0=[await F.balance(ACC.RENT),await F.balance(ACC.POWER),await F.balance(ACC.FUEL)].join();
  const first=to(e,ACC.POWER);await moved('boss',first);await refused(o,ok,'to where it already stands',()=>move('boss',to(e,ACC.POWER)),'23514:expense_reclassification_same_account');
  const p=await moved('boss',to(e,ACC.FUEL));ok(p.step===2&&p.from_account_id===ACC.POWER,'the second move starts where the first ended');
  // the approval of the first move does not fit a second time: it covers the step and the account it starts from
  const again=await moved('boss',to(e,ACC.RENT));ok(again.step===3&&again.from_account_id===ACC.FUEL&&await standsOn(e)===ACC.RENT,'and back to the first account');await refused(o,ok,'the old approval',()=>move('boss',first),NO);
  ok([await F.balance(ACC.RENT),await F.balance(ACC.POWER),await F.balance(ACC.FUEL)].join()===a0,'every account holds what it did before');E.ROUND=e;
});

// ======================================================================== an expense that is taken back
await test('PEA-06',async(o,ok)=>{
  const r0=await F.balance(ACC.RENT),w0=await F.balance(ACC.OWN),e=await spent('OWNER',33),q=await bapprove('boss',of(e));await moved('boss',to(e,ACC.POWER));
  await refused(o,ok,'taken back while it stands on another account',()=>back('boss',q),'23514:expense_reversal_moved');o.plan=await why(()=>bplan(of(e)));ok(o.plan==='23514:expense_reversal_moved','said before the approval is asked | '+o.plan);await moved('boss',to(e,ACC.RENT));
  ok((await back('boss',q)).replayed===false&&await F.balance(ACC.RENT)===r0&&await F.balance(ACC.OWN)===w0,'put back first: then it is taken back whole');
  await refused(o,ok,'moved after it was taken back',()=>move('boss',to(e,ACC.POWER)),'23514:expense_reclassification_taken_back');E.GONE=e;
  o.bank=await why(()=>bplan(of(E.BANK)));ok(o.bank==='23514:expense_reversal_request_invalid [bank_evidence_id]','taking back what the bank paid waits for the bank\'s own document (197) | '+o.bank);
});

// ======================================================================== one key
await test('PEA-07',async(o,ok)=>{
  const e=await spent('OWNER',12),q=to(e,ACC.POWER),k=key('one');await mapprove('boss',q);const v=await move('boss',q,k);let z;
  const x=await nw(async()=>{z=await move('boss',{...q,expense_voucher_id:q.expense_voucher_id.toUpperCase()},k);});ok(x.out==='OK'&&z.replayed&&z.result_id===v.result_id&&String(z.audit_seq)===String(v.audit_seq)&&empty(writes(x.changed)),'the same key and request, spelled otherwise: the stored answer | '+x.out);
  await moved('boss',to(e,ACC.FUEL));ok((await move('boss',q,k)).replayed,'and the same answer after a later move');
  await refused(o,ok,'the same key, another reason',()=>move('boss',{...q,reason:'x'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key, another person',()=>move('karim',q,k),'23505:idempotency_key_reused_by_another_actor');
});

// ======================================================================== authority, and a shop that has closed
await test('PEA-08',async(o,ok)=>{
  const e=await spent('OWNER',5),q=to(e,ACC.POWER),r=(l,f,want)=>refused(o,ok,l,f,want);await mapprove('boss',q);
  await r('no right at the shop',()=>move('setter',q),AUTH);await r('the right at another shop only',()=>move('nob',q),AUTH);await r('another tenant',()=>move('other',q,key('x'),B),AUTH);await r('an expense that does not exist',()=>move('boss',{...q,expense_voucher_id:uuid()}),AUTH);
  o.telling=[await why(()=>move('setter',q)),await why(()=>move('setter',{...q,expense_voucher_id:uuid()}))];ok(o.telling[0]===o.telling[1],'without the right nobody learns whether an expense exists | '+o.telling);
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.reclassify_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('u')})`));ok(o.unbound.startsWith(UNBOUND),'nobody signed in | '+o.unbound);
  await F.whileSuspended(A,async()=>r('a suspended workspace',()=>move('boss',q),'55000:HELD: tenant not ACTIVE'));
  for(const [k,f] of [['no idempotency key',()=>move('boss',q,'')],['a list',()=>move('boss',[q])]])await r(k,f,'23514:reclassify_operating_expense_request_invalid');ok((await move('boss',q)).replayed===false,'(the one who asked may)');
  // the shop closes: the right there is gone, the one at the legal entity counts
  const s=END,c=await spent('OWNER',8,{s}),d=await spent('OWNER',9,{s}),kept=key('kept'),dq=to(d,ACC.FUEL);await mapprove('boss',dq);const dv=await move('boss',dq,kept);
  const old=new Date(Date.now()-3_600_000),ev=await H.seedEvidence(A.T,A.R,old,{key:'pea-review',body:'{"review":true}'}),rc=await H.seedEvidence(A.T,A.R,old,{key:'pea-recon',body:'{"recon":true}'}),cq=to(c,ACC.POWER);
  await r('while the shop is open the right at the legal entity is not the way',()=>move('head',cq),AUTH);
  const [{v}]=await admin`SELECT coalesce(max(seq),0)::int v FROM org.site_lifecycle WHERE site_id=${s.id}`;
  const closing=(z,tx)=>tx`SELECT * FROM api.command_close_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${z.id}::uuid,${new Date(Date.now()-40).toISOString()}::timestamptz,'Synthetic lease ended',${ev.artifact}::uuid,${[rc.artifact]}::uuid[],${z.v}::integer,${key('close')})`;
  await as('owner',tx=>closing({id:s.id,v},tx));
  await r('the right at the closed shop only',()=>move('boss',cq),AUTH);await r('the right at another legal entity',()=>move('elder',cq),AUTH);await mapprove('head',cq);const h=await F.projection(await move('head',cq));o.closed=await lines(h.journal_id,s);
  ok(JSON.stringify(o.closed)===JSON.stringify([[ACC.POWER,'8','0',true,true],[ACC.RENT,'0','8',true,true]]),'with the right at the legal entity: moved, still at that shop');
  const [z]=await admin`SELECT c.scope_id=${EA.L} c, (SELECT a.scope_id=${EA.L} FROM aud.audit_record a WHERE a.occurrence_id=c.occurrence_id) a FROM ops.command_receipt c JOIN fin.expense_reclassification m ON m.occurrence_id=c.occurrence_id WHERE m.id=${h.expense_reclassification_id}`;ok(z.c&&z.a,'the receipt and the audit row name the legal entity');
  await r('asked again after the closing by who has no right left',()=>move('boss',dq,kept),AUTH);ok(dv.replayed===false,'(it was moved before)');
  // with the right at both places: a move waits for a closing under way and goes through, and a request from before the closing gets its stored answer after it
  const e2=await spent('OWNER',10,{s:END2}),e3=await spent('OWNER',11,{s:END2}),q2=to(e2,ACC.POWER),q3=to(e3,ACC.POWER),k3=key('both');await mapprove('karim',q2);await mapprove('karim',q3);const v3=await move('karim',q3,k3);
  let go,free,over=false;const gate=new Promise(x=>free=x),started=new Promise(x=>go=x),shuts=as('owner',async tx=>{await closing({id:END2.id,v:0},tx);go();await gate;});await Promise.race([started,shuts]);
  const m=why(()=>move('karim',q2)).finally(()=>over=true);await sleep(500);o.waits=!over;free();await shuts;o.move=await m;ok(o.waits&&o.move==='OK','a move waits for the closing and goes through | '+[o.waits,o.move]);
  const z3=await move('karim',q3,k3);ok(z3.replayed&&z3.result_id===v3.result_id,'asked again after the closing: the stored answer');
});

// ======================================================================== what is wrong is said before the approval is asked
await test('PEA-09',async(o,ok)=>{
  const e=await spent('OWNER',6),no=async(k,q,want)=>{const x=await why(()=>mplan(q));o[k]=x;ok(x===want,k+': '+want+' | '+x);},bad='23514:expense_reclassification_account_invalid';
  await no('an unknown expense',{...to(e,ACC.POWER),expense_voucher_id:uuid()},'23503:expense_reclassification_unknown');await no('the account it stands on',to(e,ACC.RENT),'23514:expense_reclassification_same_account');
  await no('an account that does not exist',to(e,uuid()),bad);await no('an account of another legal entity',to(e,ACC.ELSE),bad);await no('an account that is no expense',to(e,ACC.CASH),bad);await no('the account of cash differences',to(e,ACC.OS),'23514:expense_reclassification_account_has_role');
  const q=to(e,ACC.POWER),plans=t=>mplan(q,t),un=(k,sql)=>rolled(sql,plans).then(x=>{o[k]=x;return x;});
  ok(await un('the new account no longer used',`UPDATE fin.account SET state='INACTIVE' WHERE id='${ACC.POWER}'`)===bad,'the new account no longer used | '+o['the new account no longer used']);
  ok(await un('the old account no longer used',`UPDATE fin.account SET state='INACTIVE' WHERE id='${ACC.RENT}'`)==='23514:expense_reclassification_old_account_inactive','the old account no longer used | '+o['the old account no longer used']);
  ok(await un('another currency',`UPDATE fin.account SET currency='USD' WHERE id='${ACC.POWER}'`)===bad,'an account of another currency | '+o['another currency']);
  ok(await un('a closed period',`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id='${EA.E}'`)==='23514:expense_reclassification_period_closed','a closed period | '+o['a closed period']);
  const d=(await mplan(q)).effect_digest;ok(d!==(await mplan({...q,reason:'x'})).effect_digest&&d!==(await mplan(to(e,ACC.FUEL))).effect_digest,'the approval covers the reason and the account');
  // an account that carries a moved expense gets no role, though no voucher names it
  const m=await spent('OWNER',4);await moved('boss',to(m,ACC.FREE));o.role=await why(()=>F.role('setter',A,EA,'STOCK_WASTE',ACC.FREE));ok(!(await admin`SELECT count(*)::int n FROM fin.expense_voucher WHERE expense_account_id=${ACC.FREE}`)[0].n&&o.role.startsWith('23514:account_role_account_has_expenses'),'a role for it is refused | '+o.role);
});

// ======================================================================== the second person
await test('PEA-10',async(o,ok)=>{
  const e=await spent('OWNER',20),q=to(e,ACC.POWER);await refused(o,ok,'no approval',()=>move('boss',q),NO);const p=await mplan(q),rq=await F.approve(A,'boss',MOVE,{amount:p.amount,currency:p.currency,digest:p.effect_digest},['rev1']);await refused(o,ok,'one of two reviewers',()=>move('boss',q),NO);
  await F.vote('rev2',A,rq);await refused(o,ok,'one who approved it does it',()=>move('rev1',q),'23514:expense_reclassification_same_person');const twin=await spent('OWNER',20);await refused(o,ok,'the approval of another expense',()=>move('boss',to(twin,ACC.POWER)),NO);ok((await move('boss',q)).replayed===false,'with its own approval: moved');
  const spoiled=async(k,q3,rv)=>{await mapprove('boss',q3,rv);const x=await why(()=>move('boss',q3));o[k]=x;ok(x==='23514:expense_reclassification_same_person [approval]',k+' | '+x);await refused(o,ok,k+', nothing written',()=>move('boss',q3),'23514:expense_reclassification_same_person');return q3;};
  const s=await spoiled('approved by the one who recorded the expense',to(await spent('OWNER',21,{},'rahim'),ACC.POWER),['rev1','rahim']);await mapprove('boss',s);ok((await move('boss',s)).replayed===false,'the same one, approved by two uninvolved people: moved');
  const pq=await req('OWNER',22,{by:'rev1'});await approve('boss',pq,['rev2','rahim']);await spoiled('approved by the one who registered the voucher',to(await F.projection(await spend('boss',pq)),ACC.POWER));
  const m2=await spent('OWNER',23);await moved('rahim',to(m2,ACC.POWER));const s2=await spoiled('approved by the one who made the move before',to(m2,ACC.FUEL),['rahim','rev1']);await mapprove('boss',s2);ok((await move('boss',s2)).replayed===false,'the same one, approved by two uninvolved people: moved');
  await moved('boss',to(m2,ACC.POWER,{reason:'back'}));const s3=to(m2,ACC.RENT);await mapprove('boss',s3,['rahim','rev1']);ok((await move('boss',s3)).replayed===false,'who made an earlier move, not the last one, may approve');
});

// ======================================================================== at the same time
await test('PEA-11',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)})))),outs=r=>r.map(x=>x.e??'OK').sort().join();
  const e=await spent('OWNER',31),q=to(e,ACC.POWER);await mapprove('boss',q);o.twice=outs(await settle([move('boss',q),move('boss',q)]));ok(o.twice==='23514:expense_reclassification_same_account,OK','one move under two keys: once | '+o.twice);
  const k=key('same'),q1=to(await spent('OWNER',32),ACC.POWER);await mapprove('boss',q1);const z=await settle([move('boss',q1,k),move('boss',q1,k),move('boss',q1,k)]);ok(z.every(x=>x.v)&&new Set(z.map(x=>x.v.result_id)).size===1&&z.filter(x=>x.v.replayed===false).length===1,'one key sent three times: once | '+outs(z));
  const e2=await spent('OWNER',33),a=to(e2,ACC.POWER),b=to(e2,ACC.FUEL);await mapprove('boss',a);await mapprove('boss',b);o.two=outs(await settle([move('boss',a),move('boss',b)]));ok(o.two===NO+',OK','to two accounts at once: one of them, and the other needs a new approval | '+o.two);
  o.back=[];for(let i=0;i<3;i++){const x=await spent('OWNER',60+i),m=to(x,ACC.POWER),t=of(x);await mapprove('boss',m);await bapprove('boss',t);const both=[()=>move('boss',m),()=>back('boss',t)];if(i)both.reverse();const y=outs(await settle(both.map(f=>f())));o.back.push(y);
    ok(y==='23514:expense_reclassification_taken_back,OK'||y==='23514:expense_reversal_moved,OK','moved or taken back, never both | '+y);}
  // while another transaction holds the expense or the roles of the accounts, the plan waits; for anything else it does not
  const f=to(await spent('OWNER',7),ACC.POWER),held=async name=>{let r;await admin.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;r=await refusal(()=>admin.begin(async t2=>{await t2`SET LOCAL lock_timeout='300ms'`;await mplan(f,t2);}));});return r.slice(0,5);};
  o.waits=[await held('fin.expense_reversal:'+A.T+':'+f.expense_voucher_id),await held('fin.account_role:'+A.T+':'+EA.E),await held('nothing')];ok(o.waits.join()==='55P03,55P03,OK','the plan waits for the expense and for the roles | '+o.waits);
});

// ======================================================================== below the command: the tables refuse what does not agree
await test('PEA-12',async(o,ok)=>{
  const put=(row,{role='c10_definer',flag='1',table='fin.expense_reclassification'}={})=>refusal(()=>admin.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE '+role);await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer',${flag},true)`;await tx`INSERT INTO ${tx(table)} SELECT * FROM jsonb_populate_record(NULL::${tx(table)}, ${tx.json(row)}::jsonb)`;await tx`SET CONSTRAINTS ALL IMMEDIATE`;throw new Error('accepted, rolled back');}));
  const is=(k,x,want)=>{o[k]=x;ok(x.startsWith(want),k+': '+want+' | '+x);},[{r}]=await admin`SELECT to_jsonb(m) r FROM fin.expense_reclassification m WHERE m.expense_voucher_id=${E.OWNER.expense_voucher_id}`,V='23514:expense_reclassification_voucher_mismatch',J='23514:expense_reclassification_journal_mismatch';
  const n={...r,id:uuid(),step:2,from_account_id:ACC.POWER,to_account_id:ACC.FUEL};
  is('no writer',await put(n,{flag:''}),'55000:HELD: fin.expense_reclassification is produced only by its B04 S3 writer');is('the application itself',await put(n,{role:'c10_app_writer'}),'42501:');
  is('the journal of the move before',await put(n),J);is('another amount',await put({...n,amount:'1'}),V);is('a step left out',await put({...n,step:3}),V);is('from where it does not stand',await put({...n,from_account_id:ACC.RENT}),V);is('before the expense',await put({...n,actual_at:'2020-01-01T00:00:00Z'}),V);
  is('to the account of cash differences',await put({...n,to_account_id:ACC.OS}),'23514:expense_reclassification_account_mismatch');is('to an account that is no expense and has no role',await put({...n,to_account_id:ACC.LED}),'23514:expense_reclassification_account_mismatch');is('to another legal entity',await put({...n,to_account_id:ACC.ELSE}),'23514:expense_reclassification_account_mismatch');
  is('to where it stands',await put({...n,to_account_id:ACC.POWER}),'23514:');is('approved by who asked',await put({...n,approver_id:n.actor_id}),'23514:');is('approved by who recorded the expense',await put({...n,actor_id:P.rahim,approver_id:P.boss}),V);{const x=await spent('OWNER',45);await moved('rahim',to(x,ACC.POWER));const [{m}]=await admin`SELECT to_jsonb(m) m FROM fin.expense_reclassification m WHERE m.expense_voucher_id=${x.expense_voucher_id}`;is('approved by who made the move before',await put({...m,id:uuid(),step:2,from_account_id:ACC.POWER,to_account_id:ACC.FUEL,actor_id:P.boss,approver_id:P.rahim}),V);}
  is('of an expense that was taken back',await put({...n,expense_voucher_id:E.GONE.expense_voucher_id,step:3,from_account_id:ACC.RENT,amount:'33',actual_at:new Date()}),'23514:expense_reclassification_taken_back');
  const [{b}]=await admin`SELECT to_jsonb(x) b FROM fin.expense_reversal x LIMIT 1`;// its own guard, also where the check of 172 were not there
  o.past=await refusal(()=>admin.begin(async tx=>{await tx`ALTER TABLE fin.expense_reversal DISABLE TRIGGER check_expense_reversal`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO fin.expense_reversal SELECT * FROM jsonb_populate_record(NULL::fin.expense_reversal, ${tx.json({...b,id:uuid(),expense_voucher_id:E.OWNER.expense_voucher_id})}::jsonb)`;throw new Error('accepted, rolled back');}));ok(o.past==='23514:expense_reversal_moved','a moved expense taken back past the command | '+o.past);
  // the journal of one expense, used for another of the same amount: the lines must fit the accounts too
  const x=await spent('OWNER',44),y=await spent('OWNER',44);await moved('boss',to(x,ACC.POWER));const [{m}]=await admin`SELECT to_jsonb(m) m FROM fin.expense_reclassification m WHERE m.expense_voucher_id=${x.expense_voucher_id}`;
  is('the lines name another account',await put({...m,id:uuid(),expense_voucher_id:y.expense_voucher_id,to_account_id:ACC.FUEL}),J);is('a journal belongs to one move',await put({...m,id:uuid(),expense_voucher_id:y.expense_voucher_id}),'23505:');
  o.change=await refusal(()=>admin`UPDATE fin.expense_reclassification SET reason='x' WHERE id=${r.id}`);o.gone=await refusal(()=>admin`DELETE FROM fin.expense_reclassification WHERE id=${r.id}`);ok(o.change!=='OK'&&o.gone!=='OK','a move is never changed or removed | '+o.change);
});

// ======================================================================== the books at the end
await test('PEA-13',async(o,ok)=>{
  const [z]=o.z=await admin`SELECT (SELECT count(*)::int FROM fin.expense_reclassification r WHERE NOT EXISTS (SELECT FROM ops.command_receipt c JOIN aud.audit_record a ON a.occurrence_id=c.occurrence_id WHERE c.occurrence_id=r.occurrence_id AND c.action_key=${MOVE})) loose,
      (SELECT count(*)::int FROM fin.journal j WHERE j.effect_slot='fin.expense_reclassification' AND NOT EXISTS (SELECT FROM fin.expense_reclassification r WHERE r.journal_id=j.id)) journals, (SELECT trim_scale(sum(debit_base-credit_base))::text FROM fin.journal_line) net, (SELECT count(*)::int FROM fin.expense_reclassification) n`;
  ok(z.n>20&&z.loose===0&&z.journals===0,'every move has its receipt and audit row, every such journal its move | '+z.n);ok(z.net==='0','all books balance');
  const want=await admin`SELECT fin.expense_account_now(v.tenant_id,v.id) a, trim_scale(sum(v.amount))::text n FROM fin.expense_voucher v WHERE NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.expense_voucher_id=v.id) GROUP BY 1`;
  for(const k of ['RENT','POWER','FUEL','FREE']){const n=want.find(x=>x.a===ACC[k])?.n??'0',b=await F.balance(ACC[k]);o[k]=[b,n];ok(b===n,k+' holds exactly the expenses that stand there | '+b+' '+n);}
});

notRun('PEA-14','Not built in r1: taking back what a bank account paid; moving a part of an expense, or to another shop, business or legal entity; the shop\'s list of running costs still shows the account of the voucher; the document of the approval on the reviewer\'s screen.',
  ['the bank\'s document of money that comes back','the list of running costs (C10-CONNECT)','K-156 document of a money approval','Operational Activation']);

await finish('b04_pea_postgres');
