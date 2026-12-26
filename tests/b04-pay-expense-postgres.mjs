// Card K-139 (lane L2, C10-PURCHASE): RecordOperatingExpense r1 (migration 167), a shop's running cost paid from a drawer or a bank account, owed, or paid by the owner;
// the expense voucher on C/301 and C/299; the account role OWNER_SUSPENSE. PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain.
//   PEX-01 structure   PEX-02 no live marker   PEX-03 the owner's account   PEX-04 the voucher   PEX-05 the request   PEX-06 from a drawer   PEX-07 from a bank account
//   PEX-08 owed, then paid   PEX-09 paid by the owner   PEX-10 one key   PEX-11 authority   PEX-12 refusals before the approval   PEX-13 the second person
//   PEX-14 at the same time   PEX-15 below the command   PEX-16 the books at the end   PEX-17 NOT_RUN
// Usage: node tests/b04-pay-expense-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep,sha} from './lib-b04.mjs';

const H=await harness('b04pex',['karim','rahim','boss','payer','setter','buyer','shop','nob','noroot','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const EXP='RecordOperatingExpense',DOC='RegisterExpenseEvidence',SHIFT='ManageCashShift',PAY='RecordManualBankTender',NO='C1E01:enforcement_held:APPROVAL_INVALID';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','boss','payer','setter','buyer','shop','nob','noroot'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{await H.routePolicy(o.a,EXP);await H.routePolicy(o.a,PAY);}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,STORE,EA}=F;
for(const p of ['karim','rahim','boss','noroot','rev1','rev2'])for(const a of [EXP,DOC,SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,MAIN.scope);
for(const p of ['boss','nob'])for(const s of [BRANCH,STORE])for(const a of [EXP,DOC,'OpenEvidenceIntent'])await F.grantAt(A,p,a,s.scope);
for(const p of ['karim','rahim','boss','rev1','rev2'])await A.grant(p,EXP);await A.grant('rahim','ReviewAction');for(const p of ['payer','rev1','rev2'])await A.grant(p,PAY);
for(const a of ['RegisterBankPaymentEvidence','OpenEvidenceIntent'])await F.grantAt(A,'payer',a,F.EA2.L);
await F.grantAt(A,'setter','RegisterBankAccount',EA.L);await A.grant('setter','RegisterBankAccount');
for(const p of ['payer','rev1'])for(const a of [PAY,'RegisterBankPaymentEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,EA.L);
for(const a of [EXP,DOC])await F.grantAt(B,'other',a,F.SB.scope);await B.grant('other',EXP);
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

// ======================================================================== structure
await test('PEX-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}',T='(text,uuid,jsonb,text)';
  for(const n of ['record_operating_expense','open_evidence_intent','register_evidence_artifact','set_account_role']){const c=await fn('api.'+n+T);ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub,n+': definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const s of ['api._operating_expense_request(jsonb)','api._operating_expense_plan(uuid,jsonb)','ops.expense_voucher_schema()','ops.expense_voucher_violation(bytea)','fin.check_expense_voucher()']){const c=await fn(s);ok(!c.def&&c.cfg.includes('pg_catalog')&&!c.app&&!c.reader&&!c.pub,s+': private');}
  o.k=(await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key IN (${EXP},${DOC},'RecordCashTender') ORDER BY 1`).map(r=>[r.a,r.sk,r.s,r.f,r.k5]);
  ok(JSON.stringify(o.k.filter(r=>r[0]!=='RecordCashTender'))===JSON.stringify([[EXP,'MONETARY','SUPPORTED',false,'MANDATORY:{record_operating_expense}'],[DOC,'NONMONETARY','SUPPORTED',false,'MANDATORY:{register_evidence_artifact}']]),'K-1 and K-5: the two new keys, no default grant');
  const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') upd, has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') OR has_any_column_privilege('c10_app_reader',c.oid,'SELECT') app,
      (SELECT bool_and(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%') AND count(*)=2 FROM pg_policy p WHERE p.polrelid=c.oid) pol FROM pg_class c WHERE c.oid='fin.expense_voucher'::regclass`;o.table=t;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.pol,'vouchers: forced row security bound to tenant and live marker, insert only, nothing for the application');
});

// ======================================================================== no live marker
await test('PEX-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const r={site_id:MAIN.id,expense_account_id:uuid(),amount:'1',currency:'XTS',actual_at:iso(-50),paid_from:'OWNER',description:'x'},H55='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ';
  for(const [k,f,want] of [['an expense',()=>spend('boss',{...r,evidence_id:uuid()}),H55+EXP],['intent',()=>intent('boss',A,MAIN,TEXT(r)),H55+'OpenEvidenceIntent EXPENSE'],['voucher',()=>artifact('boss',A,MAIN,uuid(),TEXT(r)),H55+'RegisterEvidenceArtifact EXPENSE_VOUCHER']])await refused(o,ok,k,f,want);
});
await H.normalMode();await F.open();
let BANK;

// ======================================================================== the owner's account
await test('PEX-03',async(o,ok)=>{
  const acc=(code,kind)=>F.account(A.T,EA.E,code,kind),role=(k,a,over)=>F.role('setter',A,EA,k,a,over);
  Object.assign(ACC,{RENT:await acc('5100','EXPENSE'),POWER:await acc('5200','EXPENSE'),OWN:await acc('2300','LIABILITY'),CASH:await acc('1010','ASSET'),LED:await acc('1020','ASSET'),COST:await acc('5000','EXPENSE'),OTHER:await F.account(A.T,F.EA2.E,'5100','EXPENSE'),OB:await F.account(B.T,F.EB.E,'5100','EXPENSE')});
  const early=await req('OWNER',5);await refused(o,ok,'an expense paid by the owner before that account is named',()=>plan(early),'55000:HELD: ACCOUNT_ROLE_UNASSIGNED: OWNER_SUSPENSE');
  o.kind=await why(()=>role('OWNER_SUSPENSE',ACC.POWER));ok(o.kind==='23514:account_role_account_kind [LIABILITY]','an expense account cannot be the owner\'s | '+o.kind);
  o.taken=await why(()=>role('OWNER_SUSPENSE',F.ACC.a.AP));ok(o.taken==='23514:account_role_account_has_another_role','nor the suppliers\' account | '+o.taken);
  await role('OWNER_SUSPENSE',ACC.OWN);await role('CASH_ON_HAND',ACC.CASH);await role('COST_OF_GOODS',ACC.COST);
  o.back=await why(()=>role('SUPPLIER_PAYABLE',ACC.OWN,{business_id:F.SWEETS.id}));ok(o.back.startsWith('23514:'),'and nothing else becomes the owner\'s account | '+o.back);
  const [{t}]=await admin`SELECT pg_get_constraintdef(oid) t FROM pg_constraint WHERE conname='ara_role_known'`;ok((t.match(/'[A-Z_]+'/g)??[]).length===17,'seventeen roles, with the four of a sale (174, 189), the one of making goods (213) and the one of goods on the way (224)');
  BANK=(await F.newBank('setter',A,F.bankReq(EA,ACC.LED))).result_id;ok(BANK,'the bank account');
});

// ======================================================================== the voucher
await test('PEX-04',async(o,ok)=>{
  const r={site_id:MAIN.id,expense_account_id:ACC.RENT,amount:'10',currency:'XTS',actual_at:iso(-50),paid_from:'OWNER',description:'দোকান ভাড়া'},D=JSON.parse(TEXT(r)),J=JSON.stringify;
  const v=async text=>(await admin`SELECT ops.expense_voucher_violation(${text===null?null:Buffer.isBuffer(text)?text:Buffer.from(text)}::bytea) v`)[0].v;
  for(const [k,x] of [['by the owner, in Bangla',r],['from a drawer',{...r,paid_from:'CASH',custodian_id:P.karim}],['from a bank',{...r,paid_from:'BANK',bank_account_id:BANK,external_ref:'T-1',bank_evidence_id:uuid()}],['owed',{...r,paid_from:'PAYABLE',party_id:F.MILL}]]){const y=await v(TEXT(x));ok(y===null,k+': a valid voucher | '+y);}
  const no={};for(const [k,t,want] of [['nothing',null,'size'],['an empty file','','size'],['too long',J({...D,label:'x'.repeat(65536)}),'size'],['no JSON','{','not_json'],['bytes that are no text',Buffer.from([0xff,0xfe]),'not_json'],['a list','[]','not_object'],['a member twice',J(D).replace('{','{"label":"y",'),'duplicate_member'],
      ['a missing member',J({schema:D.schema,label:D.label}),'members'],['a member too many',J({...D,note:'x'}),'members'],['another schema',J({...D,schema:'x'}),'schema'],['no label',J({...D,label:''}),'label'],['a label that is no text',J({...D,label:7}),'label'],['a request that is no object',J({...D,request:[]}),'request'],
      ['a voucher that names an evidence',TEXT({...r,evidence_id:uuid()}),'request'],['a field of the request twice',J(D).replace('"request":{','"request":{"amount":"11",'),'duplicate_member'],['no amount',TEXT({...r,amount:undefined}),'amount'],['an unknown field',TEXT({...r,note:'x'}),'note: not of this request']]){const x=await v(t);no[k]=x;ok(x===want,k+': '+want+' | '+x);}
  o.violations=no;
  const text=TEXT(r),it=await intent('boss',A,MAIN,text),reg=(over,t=text,who='boss',i=it)=>()=>artifact(who,A,MAIN,i,t,over);
  await refused(o,ok,'an intent with another target',()=>intent('boss',A,MAIN,text,{target_key:'cash_count'}),'23514:evidence_intent_expense_target_invalid');
  await F.grantAt(A,'boss','OpenEvidenceIntent',EA.L);await refused(o,ok,'an intent at the legal entity',()=>intent('boss',A,{scope:EA.L},text),'23514:evidence_intent_expense_scope_not_site');
  await refused(o,ok,'other bytes than announced',reg({content_base64:Buffer.from(text+' ').toString('base64')}),'23514:evidence_artifact_content_mismatch');await refused(o,ok,'a person without the right',reg({},text,'setter'),AUTH);
  const bad=TEXT({...r,amount:'0'}),bi=await intent('boss',A,MAIN,bad);o.bad=await why(reg({},bad,'boss',bi));ok(o.bad==='23514:expense_voucher_invalid [amount: out of range]','a voucher over nothing | '+o.bad);
  const ci=await intent('boss',A,MAIN,text,{intent_kind:'CASH_COUNT',target_key:'cash_count'});await refused(o,ok,'a sound voucher under the intent of a count sheet',reg({},text,'boss',ci),'23503:evidence_intent_unknown');
  const id=await reg({})();const [p]=await admin`SELECT p.kind, p.intent_kind ik, t.subject_kind sk, t.subject_ref=${it}::uuid ref, a.state FROM ops.artifact_provenance p JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id JOIN ops.evidence_artifact a ON a.id=p.artifact_id WHERE p.artifact_id=${id}`;
  o.row=p;ok(p.kind==='EXPENSE_VOUCHER'&&p.ik==='EXPENSE'&&p.sk==='EXPENSE_INTENT'&&p.ref&&p.state==='QUARANTINED','the voucher is registered under its intent');await refused(o,ok,'the intent a second time',reg({}),'23505:');
});

// ======================================================================== the request: one canonical form
await test('PEX-05',async(o,ok)=>{
  const r={site_id:MAIN.id,expense_account_id:ACC.RENT,amount:'10.50',currency:'XTS',actual_at:'2026-01-02T03:04:05+06:00',paid_from:'OWNER',description:'Rent',evidence_id:uuid()},form=async q=>(await admin`SELECT api._operating_expense_request(${admin.json(q)}::jsonb) r`)[0].r;
  const f=o.form=await form({...r,site_id:r.site_id.toUpperCase()});ok(f.site_id===MAIN.id&&f.amount==='10.5'&&f.actual_at==='2026-01-01T21:04:05.000000Z'&&f.party_id===null&&!('due_date' in f),'spelling and offset do not matter');
  const d=await form({...r,paid_from:'PAYABLE',party_id:F.MILL}),d2=await form({...r,paid_from:'PAYABLE',party_id:F.MILL,due_date:'2026-02-28'});ok(d.due_date==='2026-01-01'&&d2.due_date==='2026-02-28','owed: due on its own day unless the request says another');
  const C={...r,paid_from:'CASH',custodian_id:P.karim},K={...r,paid_from:'BANK',bank_account_id:BANK,external_ref:'T-1',bank_evidence_id:uuid()},Y={...r,paid_from:'PAYABLE',party_id:F.MILL};
  for(const [k,q,want] of [['nothing',null,'request'],['a list',[],'request'],['no source',{...r,paid_from:undefined},'paid_from'],['another source',{...r,paid_from:'CARD'},'paid_from'],['a source that is no text',{...r,paid_from:['CASH']},'paid_from'],['no shop',{...r,site_id:undefined},'site_id'],['no account',{...r,expense_account_id:'x'},'expense_account_id'],
      ['an amount as a number',{...r,amount:10},'amount'],['nothing spent',{...r,amount:'0'},'amount: out of range'],['less than nothing',{...r,amount:'-1'},'amount'],['no currency',{...r,currency:'taka'},'currency'],['a day without a time',{...r,actual_at:'2026-01-02'},'actual_at'],['a day that does not exist',{...r,actual_at:'2026-02-30T00:00:00Z'},'actual_at'],
      ['no description',{...r,description:''},'description'],['a description of blanks',{...r,description:'  '},'description'],['one that starts with a blank',{...r,description:' Rent'},'description'],['one of two lines',{...r,description:'a\nb'},'description'],['one that is too long',{...r,description:'x'.repeat(201)},'description'],['only a no-break space',{...r,description:'\u00a0'},'description'],['only invisible signs',{...r,description:'\u200b\u200d'},'description'],['a sign that turns the letters round',{...r,description:'Rent \u202e001'},'description'],['no voucher',{...r,evidence_id:null},'evidence_id'],
      ['a payee that is no id',{...r,party_id:'x'},'party_id'],['cash without a cashier',{...C,custodian_id:undefined},'custodian_id'],['a cashier who did not pay',{...r,custodian_id:P.karim},'custodian_id: not of this request'],['a bank without its reference',{...K,external_ref:undefined},'external_ref'],['a bank without its document',{...K,bank_evidence_id:undefined},'bank_evidence_id'],
      ['no bank account',{...K,bank_account_id:undefined},'bank_account_id'],['a due date on what is paid',{...r,due_date:'2026-02-28'},'due_date: not of this request'],['owed to nobody',{...Y,party_id:null},'party_id'],['due before it was spent',{...Y,due_date:'2025-12-31'},'due_date: before the expense'],['a due day that does not exist',{...Y,due_date:'2026-02-30'},'due_date'],['a due date as a number',{...Y,due_date:5},'due_date']]){
    const x=await why(()=>form(q));o[k]=x;ok(x===`23514:expense_request_invalid [${want}]`,k+': '+want+' | '+x);}
  const bn='র‍্যাবের জন্য বিদ্যুৎ বিল';ok((await form({...r,description:bn})).description===bn,'Bangla with its joiners is kept as it is');
  ok((await form({...r,description:'x'.repeat(200)})).description.length===200&&(await form({...Y,due_date:null})).due_date==='2026-01-01','200 letters; an empty due date is none');
});

// ======================================================================== from a drawer, worked out by hand
let DAY;
await test('PEX-06',async(o,ok)=>{
  DAY=(await drawer('karim','OPEN',1000)).result_id;const q=await req('CASH',120,{by:'karim',custodian_id:P.karim,description:'Synthetic rickshaw fare'}),p=o.plan=await approve('karim',q);let v;
  ok(p.credit_account_id===ACC.CASH&&p.cash_shift_id===DAY&&p.voucher_by===P.karim&&p.amount==='120'&&p.business_id===F.BAKERY.id,'the plan: 120 out of the drawer\'s cash account');
  const x=await nw(async()=>{v=await spend('karim',q);});o.changed=writes(x.changed);ok(x.out==='OK'&&same(o.changed,{...BASE,'pay.tender':1}),'one voucher, one journal of two lines, one tender | '+x.out);
  const r=o.projection=await F.projection(v);ok(r.expense_voucher_id===v.result_id&&r.tender_id&&r.open_item_id===null&&['rev1','rev2'].some(k=>P[k]===r.approved_by)&&r.contract==='c318.record-operating-expense.synthetic.r1','the stored answer');
  o.lines=await lines(r.journal_id);ok(JSON.stringify(o.lines)===JSON.stringify([[ACC.RENT,'120','0',true,true],[ACC.CASH,'0','120',true,true]]),'Dr expense 120, Cr cash 120, at the bakery\'s main shop');
  const [t]=await admin`SELECT kind, party_id, cash_shift_id=${DAY} s, expense_account_id=${ACC.RENT} e, evidence_id=${q.evidence_id} ev, actor_id=${P.karim} a, approver_id=${r.approved_by} b FROM pay.tender WHERE id=${r.tender_id}`;ok(t.kind==='MANUAL_CASH'&&t.party_id===null&&t.s&&t.e&&t.ev&&t.a&&t.b,'the tender stands on the drawer, without a payee');
  ok((await pos(DAY)).expected==='880','1000 - 120: the drawer must hold 880');
  const n=await done('boss',await req('CASH',80,{custodian_id:P.karim,party_id:F.TRADER,expense_account_id:ACC.POWER}));ok(n.party_id===F.TRADER&&(await pos(DAY)).expected==='800','a second one, to a named person, recorded by somebody else: 800');
  const c=await F.projection(await drawer('karim','CLOSE',800));ok(c.state==='CLOSED'&&c.difference==='0','counted 800: no difference');ok(await F.balance(ACC.CASH)==='-200','the cash account fell by both');
  const [a]=await admin`SELECT a.seq::text seq, a.scope_id=${MAIN.scope} sc, a.subject_table tb FROM aud.audit_record a WHERE a.subject_id=${v.result_id}`;ok(a.seq===String(v.audit_seq)&&a.sc&&a.tb==='fin.expense_voucher','the audit row stands at the shop');
});

// ======================================================================== from a bank account
let ref=0;const bank=async(amount,{by='boss',doc='payer',advice={},evidence_id,...over}={})=>{const f={bank_account_id:BANK,external_ref:'EXP-'+(++ref),actual_at:iso(-50),...over};
  const bank_evidence_id=evidence_id??await F.advice({...f,amount:String(amount),currency:'XTS'},{who:doc,over:advice});return req('BANK',amount,{by,...f,bank_evidence_id});};
await test('PEX-07',async(o,ok)=>{
  const q=await bank(450),p=o.plan=await approve('boss',q);let v;ok(p.credit_account_id===ACC.LED&&p.bank_document_by===P.payer&&p.cash_shift_id===null,'the plan: the bank account\'s own ledger account');
  const x=await nw(async()=>{v=await spend('boss',q);});ok(x.out==='OK'&&same(writes(x.changed),{...BASE,'pay.tender':1}),'one voucher, journal and tender | '+x.out);const r=await F.projection(v);
  ok(JSON.stringify(await lines(r.journal_id))===JSON.stringify([[ACC.RENT,'450','0',true,true],[ACC.LED,'0','450',true,true]])&&await F.balance(ACC.LED)==='-450','Dr expense 450, Cr bank 450');
  const [t]=await admin`SELECT kind, external_ref er, evidence_id=${q.bank_evidence_id} ev, bank_ledger_account_id=${ACC.LED} l, cash_shift_id cs, actor_id a FROM pay.tender WHERE id=${r.tender_id}`;ok(t.kind==='MANUAL_BANK'&&t.er===q.external_ref&&t.ev&&t.l&&t.cs===null&&t.a===null,'the tender carries the bank\'s reference and document');
  const again=await bank(450,{external_ref:q.external_ref});await refused(o,ok,'the same bank reference again',()=>plan(again),'23505:expense_bank_reference_used');
  for(const [k,over,want] of [['another amount than the bank\'s',{amount:'451'},'amount'],['another reference',{external_ref:'X-1'},'external_ref'],['another moment',{actual_at:iso(-90_000)},'actual_at'],['another account',{bank_account_id:uuid()},'bank_account_id']]){const y=await why(async()=>plan(await bank(450,{advice:over})));o[k]=y;ok(y===`23514:expense_bank_evidence_mismatch [${want}]`,k+' | '+y);}
  const g={bank_account_id:BANK,external_ref:'EXP-E2',actual_at:iso(-50)},e2=await F.advice({...g,amount:'9',currency:'XTS'},{E:F.EA2});o.otherEntity=await why(async()=>plan(await bank(9,{...g,evidence_id:e2})));ok(o.otherEntity==='23503:expense_bank_evidence_unknown','a bank document registered at another legal entity | '+o.otherEntity);
  o.noDoc=await why(async()=>plan(await bank(1,{evidence_id:uuid()})));ok(o.noDoc==='23503:expense_bank_evidence_unknown','an unknown bank document | '+o.noDoc);o.voucherAsDoc=await why(async()=>plan(await bank(1,{evidence_id:q.evidence_id})));ok(o.voucherAsDoc==='23503:expense_bank_evidence_unknown','a voucher is no bank document | '+o.voucherAsDoc);
  o.unknown=await why(async()=>plan(await bank(1,{bank_account_id:uuid(),evidence_id:q.bank_evidence_id})));ok(o.unknown==='23503:expense_bank_account_unknown','an unknown bank account | '+o.unknown);
  o.foreign=await why(async()=>plan({...await bank(1,{s:STORE,expense_account_id:ACC.OTHER,evidence_id:q.bank_evidence_id})}));ok(o.foreign==='23503:expense_bank_account_unknown','the bank account of another legal entity of the workspace | '+o.foreign);
});

// ======================================================================== owed now, paid later like a bill
await test('PEX-08',async(o,ok)=>{
  const due=new Date(Date.now()+20*864e5).toISOString().slice(0,10),q=await req('PAYABLE',300,{party_id:F.TRADER,due_date:due,expense_account_id:ACC.POWER});await approve('boss',q);let v;
  const x=await nw(async()=>{v=await spend('boss',q);});ok(x.out==='OK'&&same(writes(x.changed),{...BASE,'fin.open_item':1}),'one voucher, one journal, one payable, no tender | '+x.out);const r=o.projection=await F.projection(v);
  ok(JSON.stringify(await lines(r.journal_id))===JSON.stringify([[ACC.POWER,'300','0',true,true],[F.ACC.a.AP,'0','300',true,true]]),'Dr expense 300, Cr payable 300');
  const i=o.item=await F.position(A,r.open_item_id);ok(i.side==='PAYABLE'&&i.outstanding==='300'&&i.due_date===due&&i.party_id===F.TRADER&&i.site_id===MAIN.id,'owed to the trader, due when the request says');
  const b0=Number(await F.balance(ACC.LED)),pay=await F.payment(BANK,[[r.open_item_id,200]],{party_id:F.TRADER});o.clerks=(await F.payPlan(A,pay)).bills_entered_by;ok(o.clerks.join()===P.boss,'its later payment knows who recorded it: that person\'s vote will not count (K-162 (3))');await F.payApproved(pay);await F.pay('payer',A,pay);const j=await F.position(A,r.open_item_id);
  ok(j.outstanding==='100'&&j.state==='PARTIAL'&&Number(await F.balance(ACC.LED))===b0-200,'C-261 pays 200 of it: 100 left');
  const taken=(await admin`SELECT external_ref r FROM pay.tender WHERE expense_account_id IS NOT NULL AND bank_account_id=${BANK} LIMIT 1`)[0].r,dup=await F.payment(BANK,[[r.open_item_id,1]],{party_id:F.TRADER,external_ref:taken});o.dup=await why(async()=>{await F.payApproved(dup);await F.pay('payer',A,dup);});ok(o.dup==='23505:supplier_payment_duplicate_reference','the bank reference of an expense pays no supplier | '+o.dup);
  const p2=await F.payment(BANK,[[r.open_item_id,100]],{party_id:F.TRADER});await F.payApproved(p2);await F.pay('payer',A,p2);
  ok((await F.position(A,r.open_item_id)).state==='CLEARED'&&await F.balance(F.ACC.a.AP)==='0','and the rest: nothing is owed');
  const d=await done('boss',await req('PAYABLE',7,{party_id:F.TRADER}));ok((await F.position(A,d.open_item_id)).due_date===iso().slice(0,10),'without a due date: due on its own day');
});

// ======================================================================== paid out of the owner's pocket
await test('PEX-09',async(o,ok)=>{
  const q=await req('OWNER',55.25,{description:'দোকানের ভাড়া'}),p=await approve('boss',q);let v;ok(p.credit_account_id===ACC.OWN,'the plan: the owner\'s account');const x=await nw(async()=>{v=await spend('boss',q);});
  ok(x.out==='OK'&&same(writes(x.changed),BASE),'one voucher and its journal, no tender, no payable | '+x.out);ok(JSON.stringify(await lines((await F.projection(v)).journal_id))===JSON.stringify([[ACC.RENT,'55.25','0',true,true],[ACC.OWN,'0','55.25',true,true]]),'Dr expense, Cr owner\'s account');
  o.text=(await admin`SELECT description d FROM fin.expense_voucher WHERE id=${v.result_id}`)[0].d;ok(o.text===q.description,'the description is kept as it was written');
});

// ======================================================================== one key
await test('PEX-10',async(o,ok)=>{
  const q=await req('OWNER',12),k=key('one');await approve('boss',q);const v=await spend('boss',q,k);let z;
  const x=await nw(async()=>{z=await spend('boss',{...q,amount:'12.00',site_id:q.site_id.toUpperCase(),party_id:null},k);});ok(x.out==='OK'&&z.replayed&&z.result_id===v.result_id&&String(z.audit_seq)===String(v.audit_seq)&&empty(writes(x.changed)),'the same key and request, spelled otherwise: the stored answer | '+x.out);
  await refused(o,ok,'the same key, another amount',()=>spend('boss',{...q,amount:'13'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key, another person',()=>spend('karim',q,k),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same expense under a new key',()=>spend('boss',q),'23505:expense_voucher_used');
  // the same paper handed in a second time, also with another label or registered by somebody else, is the same expense
  const {evidence_id:_,...r}=q,text=TEXT(r),again=async(who,t)=>({...q,evidence_id:await artifact(who,A,MAIN,await intent(who,A,MAIN,t),t)});
  for(const [k,who,t] of [['the same paper, registered again','boss',text],['the same words under another label','karim',TEXT(r,{label:'SYNTHETIC copy'})]]){const z=await again(who,t);await refused(o,ok,k,()=>plan(z),'23505:expense_voucher_used');}
});

// ======================================================================== authority
await test('PEX-11',async(o,ok)=>{
  const q=await req('OWNER',5),r=(l,f,want)=>refused(o,ok,l,f,want);await approve('boss',q);
  await r('no right at the shop',()=>spend('setter',q),AUTH);await r('the right at another shop only',()=>spend('nob',q),AUTH);await r('another tenant',()=>spend('other',q,key('x'),B),AUTH);await r('an unknown voucher',()=>spend('boss',{...q,evidence_id:uuid()}),AUTH);
  await r('a shop that is not the voucher\'s',()=>spend('boss',{...q,site_id:BRANCH.id}),AUTH);const sheet=(await admin`SELECT artifact_id id FROM ops.artifact_provenance WHERE kind='CASH_COUNT_SHEET' AND tenant_id=${A.T} LIMIT 1`)[0].id;await r('a count sheet as the voucher',()=>spend('boss',{...q,evidence_id:sheet}),AUTH);
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.record_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('u')})`));ok(o.unbound.startsWith(UNBOUND),'nobody signed in | '+o.unbound);
  await F.whileSuspended(A,async()=>r('a suspended workspace',()=>spend('boss',q),'55000:HELD: tenant not ACTIVE'));
  for(const [k,f] of [['no idempotency key',()=>spend('boss',q,'')],['a list',()=>spend('boss',[q])]])await r(k,f,'23514:record_operating_expense_request_invalid');await r('an unknown field',()=>spend('boss',{...q,note:'x'}),'23514:expense_request_invalid');
  const nq=await req('OWNER',5,{by:'noroot'});await approve('boss',nq);await r('the right at the shop and not at the root: an approval of money cannot be used',()=>spend('noroot',nq),AUTH);
});

// ======================================================================== what is wrong is said before the approval is asked
await test('PEX-12',async(o,ok)=>{
  const no=async(k,f,want)=>{const x=await why(async()=>plan(await f()));o[k]=x;ok(want.startsWith('55000')?x.startsWith(want):x===want,k+': '+want+' | '+x);};
  for(const [k,said,want] of [['another amount',{amount:'6'},'amount'],['another account',{expense_account_id:ACC.POWER},'expense_account_id'],['another source',{paid_from:'PAYABLE',party_id:F.MILL},'due_date'],['a payee the request does not name',{party_id:F.MILL},'party_id'],['another description',{description:'x'},'description'],['another moment',{actual_at:iso(-9000)},'actual_at']])await no('the voucher says '+k,()=>req('OWNER',5,{said}),`23514:expense_evidence_mismatch [${want}]`);
  await no('another currency',()=>req('OWNER',5,{currency:'USD'}),'55000:HELD: EXPENSE_CURRENCY_HELD');await no('tomorrow',()=>req('OWNER',5,{actual_at:iso(864e5)}),'23514:expense_in_future');await no('seven decimals',()=>req('OWNER','0.0000001'),'23514:expense_amount_not_enforceable');
  await no('before the shop was there',()=>req('OWNER',5,{actual_at:'2024-06-01T00:00:00Z'}),'23503:expense_site_unknown');await no('an unknown shop',async()=>({...await req('OWNER',5),site_id:uuid()}),'23503:expense_site_unknown');await no('an unknown voucher',async()=>({...await req('OWNER',5),evidence_id:uuid()}),'23503:expense_evidence_unknown');
  await no('the voucher of another shop',async()=>({...await req('OWNER',5,{s:BRANCH}),site_id:MAIN.id}),'23503:expense_evidence_unknown');await no('an unknown payee',()=>req('OWNER',5,{party_id:uuid()}),'23503:expense_party_unknown');await no('a payee of another tenant',()=>req('PAYABLE',5,{party_id:F.SUPB}),'23503:expense_party_unknown');
  for(const [k,a] of [['an unknown account',uuid()],['an asset as the expense',F.ACC.a.INV],['a liability',F.ACC.a.AP],['the account of another legal entity',ACC.OTHER],['the account of another tenant',ACC.OB]])await no(k,()=>req('OWNER',5,{expense_account_id:a}),'23514:expense_account_invalid');
  await no('the cost of goods account',()=>req('OWNER',5,{expense_account_id:ACC.COST}),'23514:expense_account_has_role');
  const cash=(n,over={})=>req('CASH',n,{custodian_id:P.rahim,...over});await no('a cashier without a drawer',()=>cash(5),'23503:expense_no_shift');const t0=iso(-50),D=(await drawer('rahim','OPEN',100)).result_id;
  await no('more than the drawer holds',()=>cash('100.01'),'23514:expense_not_enough_cash');await no('before the drawer opened',()=>cash(5,{actual_at:t0}),'23514:expense_before_last_event');await no('a drawer of another shop',()=>cash(5,{s:BRANCH}),'23503:expense_no_shift');
  await drawer('rahim','HOLD');await no('a drawer on hold',()=>cash(5),'23514:expense_shift_state [HELD]');const r={site_id:MAIN.id,custodian_id:P.rahim,action:'RELEASE',actual_at:at(),currency:'XTS'};await F.shift('boss',A,{...r,evidence_id:await F.sheet('boss',SHIFT,r)});
  const all=await done('boss',await cash(100));ok(all.cash_shift_id===D&&(await pos(D)).expected==='0','exactly what the drawer holds: accepted, 0 left');await no('one more from the empty drawer',()=>cash('0.01'),'23514:expense_not_enough_cash');await drawer('rahim','CLOSE',0);await no('a closed drawer',()=>cash(5),'23503:expense_no_shift');
  const rolled=async(sql,f)=>{let e;try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;e=await refusal(()=>tx.savepoint(async t=>{await f(t);}));throw new Error('undo');});}catch(x){if(x.message!=='undo')throw x;}return e;};
  const q=await req('OWNER',5),pl=t=>t`SELECT api._operating_expense_plan(${A.T}::uuid,api._operating_expense_request(${t.json(q)}::jsonb))`;ok(await rolled('SELECT 1',pl)==='OK','(the same request passes)');
  const old=await req('OWNER',5,{actual_at:'2024-06-01T00:00:00Z'});o.site=await rolled(`UPDATE org.business_entity SET valid_from='2020-01-01' WHERE entity_id='${EA.E}'`,x=>x`SELECT api._operating_expense_plan(${A.T}::uuid,api._operating_expense_request(${x.json(old)}::jsonb))`);ok(o.site==='23503:expense_site_unknown','before the shop opened, although its business was there | '+o.site);
  o.joined=await rolled(`UPDATE org.business_entity SET valid_to=now()-interval '1 day' WHERE entity_id='${EA.E}'`,pl);ok(o.joined==='23503:expense_site_unknown','a business that left this legal entity yesterday | '+o.joined);
  // the approval covers where the money comes from, not only the request: another account behind the same request is another proof
  const d0=(await plan(q)).effect_digest;let d1,d2;await rolled('SELECT 1',async x=>{d1=(await pl(x))[0]._operating_expense_plan.effect_digest;});await rolled(`UPDATE fin.account_role_assignment SET account_id='${ACC.CASH}' WHERE account_id='${ACC.OWN}'`,async x=>{d2=(await pl(x))[0]._operating_expense_plan;});
  ok(d1===d0&&d2.credit_account_id===ACC.CASH&&d2.effect_digest!==d0,'another credit account needs another approval');
  const kid=await F.shift('karim',A,await (async()=>{const x={site_id:MAIN.id,custodian_id:P.karim,action:'OPEN',actual_at:at(),currency:'XTS',counted_amount:'800'};return {...x,evidence_id:await F.sheet('karim',SHIFT,x)};})()),cq=await req('CASH',5,{custodian_id:P.karim}),bq=await bank(5),of=z=>x=>x`SELECT api._operating_expense_plan(${A.T}::uuid,api._operating_expense_request(${x.json(z)}::jsonb))`;
  ok(await rolled('SELECT 1',of(cq))==='OK'&&await rolled('SELECT 1',of(bq))==='OK','(from a drawer and from a bank both pass)');
  o.suspended=await rolled(`UPDATE iam.membership SET state='SUSPENDED' WHERE tenant_id='${A.T}' AND principal_id='${P.karim}'`,of(cq));ok(o.suspended==='23503:expense_custodian_unknown','the drawer of a suspended cashier is not spent | '+o.suspended);
  for(const [k,z,a] of [['the drawer\'s cash account no longer used',cq,ACC.CASH],['the bank\'s ledger account no longer used',bq,ACC.LED]]){const x=await rolled(`UPDATE fin.account SET state='INACTIVE' WHERE id='${a}'`,of(z));o[k]=x;ok(x==='23514:expense_credit_account_invalid',k+' | '+x);}
  o.accountCurrency=await rolled(`UPDATE fin.account SET currency='USD' WHERE id='${ACC.RENT}'`,pl);ok(o.accountCurrency==='23514:expense_account_invalid','an expense account in another currency | '+o.accountCurrency);
  await drawer('karim','CLOSE',800);ok(kid.result_id,'(the drawer is closed again)');
  o.period=await rolled(`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id='${EA.E}'`,pl);ok(o.period==='23514:expense_period_closed','a closed period | '+o.period);o.inactive=await rolled(`UPDATE fin.account SET state='INACTIVE' WHERE id='${ACC.RENT}'`,pl);ok(o.inactive==='23514:expense_account_invalid'||o.inactive.includes('account_state'),'an account that is no longer used | '+o.inactive);
});

// ======================================================================== the second person
await test('PEX-13',async(o,ok)=>{
  const q=await req('OWNER',20);await refused(o,ok,'no approval',()=>spend('boss',q),NO);const p=await plan(q),ask={amount:p.amount,currency:p.currency,digest:p.effect_digest},rq=await F.approve(A,'boss',EXP,ask,['rev1']);await refused(o,ok,'one of two reviewers',()=>spend('boss',q),NO);
  const own=await req('OWNER',19),op=await plan(own),orq=await F.approve(A,'rahim',EXP,{amount:op.amount,currency:op.currency,digest:op.effect_digest},[]);o.self=await refusal(()=>F.vote('rahim',A,orq));ok(o.self!=='OK'&&o.self!==AUTH,'the one who asks cannot vote, although they review for others | '+o.self);
  await F.vote('rev2',A,rq);await refused(o,ok,'one who approved it records it',()=>spend('rev1',q),'23514:expense_same_person');
  const q2=await req('OWNER',21),twin=await req('OWNER',21);await approve('boss',q2);await refused(o,ok,'the approval of another expense',()=>spend('boss',twin),NO);ok((await spend('boss',q)).replayed===false&&(await spend('boss',q2)).replayed===false,'each with its own approval: recorded');
  const spoiled=async(k,q3,rv)=>{await approve('boss',q3,rv);const x=await why(()=>spend('boss',q3));o[k]=x;ok(x==='23514:expense_same_person [approval]',k+' | '+x);await refused(o,ok,k+', nothing written',()=>spend('boss',q3),'23514:expense_same_person');return q3;};
  const v=await spoiled('approved by the one who registered the voucher',await req('OWNER',22,{by:'rev1'}));await approve('boss',v,['rev2','rahim']);ok((await spend('boss',v)).replayed===false,'the same expense, approved by two uninvolved people: recorded');
  await spoiled('approved by the one who registered the bank\'s document',await bank(23,{doc:'rev1'}));
  const d=await drawer('rev1','OPEN',50);await spoiled('approved by the cashier who pays',await req('CASH',24,{custodian_id:P.rev1}));ok((await pos(d.result_id)).expected==='50','the drawer still holds all');
  const s=await req('OWNER',25,{by:'rahim'});await approve('boss',s);await approve('boss',s,['rev1','rahim']);const z=await F.projection(await spend('boss',s));ok([P.rev1,P.rev2].includes(z.approved_by),'a sound approval is used although a later one carries an involved vote');
});

// ======================================================================== at the same time
await test('PEX-14',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)})))),outs=r=>r.map(x=>x.e??'OK').sort().join();
  const q=await req('OWNER',31);await approve('boss',q);o.voucher=outs(await settle([spend('boss',q),spend('boss',q)]));ok(o.voucher==='23505:expense_voucher_used,OK','one voucher under two keys: one expense | '+o.voucher);
  const c1=await req('OWNER',30),{evidence_id:_,...cr}=c1,c2={...c1,evidence_id:await paper('karim',cr)};await approve('boss',c1);await approve('boss',c2);o.copy=outs(await settle([spend('boss',c1),spend('boss',c2)]));ok(o.copy==='23505:expense_voucher_used,OK','two copies of one paper, both approved: one expense | '+o.copy);
  const k=key('same'),q1=await req('OWNER',32);await approve('boss',q1);const z=await settle([spend('boss',q1,k),spend('boss',q1,k),spend('boss',q1,k)]);ok(z.every(x=>x.v)&&new Set(z.map(x=>x.v.result_id)).size===1&&z.filter(x=>x.v.replayed===false).length===1,'one key sent three times: one expense | '+outs(z));
  const first=await F.projection(await drawer('karim','OPEN',800)),D=first.cash_shift_id,two=[];for(let i=0;i<2;i++){const e=await req('CASH',500,{custodian_id:P.karim});await approve('boss',e);two.push(e);}
  o.cash=outs(await settle(two.map(e=>spend('boss',e))));ok(o.cash==='23514:expense_not_enough_cash,OK'&&(await pos(D)).expected==='300','500 twice out of 800: once | '+o.cash);
  const b1=await bank(5),b2=await bank(5,{external_ref:b1.external_ref,actual_at:b1.actual_at});await approve('boss',b1);await approve('boss',b2);o.bank=outs(await settle([spend('boss',b1),spend('boss',b2)]));ok(o.bank==='23505:expense_bank_reference_used,OK','one bank reference on two vouchers: one expense | '+o.bank);
  const c=await req('CASH',300,{custodian_id:P.karim});await approve('boss',c);o.close=outs(await settle([spend('boss',c),drawer('karim','CLOSE',300)]));const l=await pos(D);ok(/^(OK,OK|23503:expense_no_shift,OK|23514:cash_shift_before_last_event,OK)$/.test(o.close)&&(l.state!=='CLOSED'||l.close.expected===(o.close==='OK,OK'?'0':'300')),'an expense beside the closing count: counted before or after, never both | '+o.close);
  if((await pos(D)).state==='OPEN')await drawer('karim','CLOSE',Number((await pos(D)).expected));
  // while another transaction holds the voucher, or gives an account of this legal entity a role, the plan waits
  const lq=await bank(33),held=async name=>{let e;await admin.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;e=await refusal(()=>admin.begin(async t2=>{await t2`SET LOCAL lock_timeout='300ms'`;await t2`SELECT api._operating_expense_plan(${A.T}::uuid,api._operating_expense_request(${t2.json(lq)}::jsonb))`;}));});return e;};
  o.waits=[await held('fin.expense_voucher:'+A.T+':'+(await plan(lq)).request_digest),await held('fin.account_role:'+A.T+':'+EA.E),await held('nothing')];ok(o.waits[0].startsWith('55P03')&&o.waits[1].startsWith('55P03')&&o.waits[2]==='OK','the plan waits for the voucher and for the account roles, and for nothing else | '+o.waits);
  const mix=[];for(let i=0;i<4;i++){const e=await req('OWNER',40+i);await approve('boss',e);mix.push(spend('boss',e));}mix.push(F.role('setter',A,EA,'STOCK_WASTE',await F.account(A.T,EA.E,'5300','EXPENSE')));o.mix=outs(await settle(mix));ok(o.mix==='OK,OK,OK,OK,OK','four expenses beside the naming of an account: nobody deadlocks | '+o.mix);
});

// ======================================================================== below the command: the table and the tender refuse what does not agree
await test('PEX-15',async(o,ok)=>{
  const [v]=await admin`SELECT * FROM fin.expense_voucher WHERE paid_from='CASH' LIMIT 1`,[y]=await admin`SELECT * FROM fin.expense_voucher WHERE paid_from='PAYABLE' LIMIT 1`,[w0]=await admin`SELECT * FROM fin.expense_voucher WHERE paid_from='OWNER' LIMIT 1`;
  const dig=()=>sha(uuid());
  const put=(row,{role='c10_definer',flag='1',table='fin.expense_voucher'}={})=>refusal(()=>admin.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE '+role);await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer',${flag},true)`;await tx`INSERT INTO ${tx(table)} ${tx(table==='fin.expense_voucher'?{...row,request_digest:dig()}:row)}`;await tx`SET CONSTRAINTS ALL IMMEDIATE`;throw new Error('accepted, rolled back');}));
  const is=(k,x,want)=>{o[k]=x;ok(x.startsWith(want),k+': '+want+' | '+x);};
  is('no writer',await put({...w0,id:uuid()},{flag:''}),'55000:HELD: fin.expense_voucher is produced only by its B04 S3 writer');is('the application itself',await put({...w0,id:uuid()},{role:'c10_app_writer'}),'42501:');
  is('another amount than the journal\'s',await put({...w0,id:uuid(),amount:'1'}),'23514:expense_voucher_journal_mismatch');is('another account',await put({...w0,id:uuid(),expense_account_id:ACC.COST}),'23514:expense_voucher_journal_mismatch');is('another credit account',await put({...w0,id:uuid(),credit_account_id:ACC.CASH}),'23514:expense_voucher_journal_mismatch');
  is('another shop',await put({...w0,id:uuid(),site_id:BRANCH.id}),'23514:expense_voucher_journal_mismatch');is('another day',await put({...w0,id:uuid(),actual_at:new Date(Date.now()-5000)}),'23514:expense_voucher_journal_mismatch');
  const [t2]=await admin`SELECT tender_id FROM fin.expense_voucher WHERE paid_from='CASH' AND id<>${v.id} LIMIT 1`;is('the tender of another expense',await put({...v,id:uuid(),tender_id:t2.tender_id}),'23514:expense_voucher_tender_mismatch');is('a payee the tender does not name',await put({...v,id:uuid(),party_id:F.MILL}),'23514:expense_voucher_tender_mismatch');is('a drawer\'s tender said to be a bank\'s',await put({...v,id:uuid(),paid_from:'BANK'}),'23514:expense_voucher_tender_mismatch');
  is('a payable of somebody else',await put({...y,id:uuid(),party_id:F.MILL}),'23514:expense_voucher_open_item_mismatch');is('cash without a tender',await put({...v,id:uuid(),tender_id:null}),'23514:');is('owed without a payable',await put({...y,id:uuid(),open_item_id:null}),'23514:');is('an unknown source',await put({...w0,id:uuid(),paid_from:'CARD'}),'23514:');
  is('approved by who asked',await put({...w0,id:uuid(),approver_id:w0.actor_id}),'23514:');is('the voucher twice',await put({...w0,id:uuid()}),'23505:');
  is('another kind of paper',await put({...w0,id:uuid(),evidence_id:(await admin`SELECT artifact_id id FROM ops.artifact_provenance WHERE kind='BANK_PAYMENT_ADVICE' AND tenant_id=${A.T} LIMIT 1`)[0].id}),'23514:expense_voucher_evidence_mismatch');is('a payable of another amount',await put({...y,id:uuid(),amount:'1'}),'23514:expense_voucher_');
  o.change=await refusal(()=>admin`UPDATE fin.expense_voucher SET amount=1 WHERE id=${w0.id}`);ok(o.change!=='OK','a voucher is never changed | '+o.change);
  const [t]=await admin`SELECT * FROM pay.tender WHERE id=${v.tender_id}`,[b]=await admin`SELECT t.* FROM pay.tender t JOIN fin.expense_voucher e ON e.tender_id=t.id WHERE e.paid_from='BANK' LIMIT 1`,T={table:'pay.tender'};
  is('a bank tender for nobody and nothing',await put({...b,id:uuid(),external_ref:'Z-1',expense_account_id:null,party_id:null},T),'23514:');is('an expense that brings money in',await put({...b,id:uuid(),external_ref:'Z-2',direction:'INFLOW'},T),'23514:');is('an expense account on another kind of tender',await put({...b,id:uuid(),kind:'CARD',bank_account_id:null,party_id:null,direction:null,actual_at:null,external_ref:null,evidence_id:null,bank_ledger_account_id:null},T),'23514:');
  const O2=uuid(),[oc]=await admin`SELECT * FROM ops.occurrence WHERE id=${b.occurrence_id}`;await admin`INSERT INTO ops.occurrence ${admin({...oc,id:O2,origin_id:O2})}`;
  is('an expense tender without its voucher',await put({...b,id:uuid(),external_ref:'Z-4',occurrence_id:O2},T),'23503:insert or update on table "tender" violates foreign key constraint "tender_expense_has_voucher"');
  const role=k=>refusal(()=>F.role('setter',A,EA,'STOCK_COUNT_DIFFERENCE',k));is('a role for an account that carries expenses',await role(ACC.RENT),'23514:account_role_account_has_expenses');
  const [oi]=await admin`SELECT open_item_id id FROM fin.expense_voucher WHERE paid_from='PAYABLE' AND amount=7`,[al]=await admin`SELECT * FROM fin.open_item_allocation LIMIT 1`;is('an expense\'s tender on a bill',await put({...al,id:uuid(),tender_id:b.id,open_item_id:oi.id,amount:'1'},{table:'fin.open_item_allocation'}),'23514:open_item_allocation_of_an_expense');
  is('a drawer\'s tender on a closed drawer',await put({...t,id:uuid(),evidence_id:w0.evidence_id},T),'23514:tender_cash_shift_mismatch');
});

// ======================================================================== the books at the end
await test('PEX-16',async(o,ok)=>{
  const [z]=o.z=await admin`SELECT (SELECT count(*)::int FROM fin.expense_voucher v WHERE NOT EXISTS (SELECT FROM ops.command_receipt c JOIN aud.audit_record a ON a.occurrence_id=c.occurrence_id WHERE c.occurrence_id=v.occurrence_id AND c.action_key=${EXP})) loose,
      (SELECT count(*)::int FROM fin.journal j WHERE j.effect_slot='fin.expense' AND NOT EXISTS (SELECT FROM fin.expense_voucher v WHERE v.journal_id=j.id)) journals, (SELECT count(*)::int FROM pay.tender t WHERE t.expense_account_id IS NOT NULL AND NOT EXISTS (SELECT FROM fin.expense_voucher v WHERE v.tender_id=t.id)) tenders,
      (SELECT trim_scale(sum(amount))::text FROM fin.expense_voucher) spent, (SELECT trim_scale(coalesce(sum(amount),0))::text FROM fin.expense_voucher WHERE paid_from='CASH') cash, (SELECT trim_scale(sum(amount))::text FROM fin.expense_voucher WHERE paid_from='OWNER') own, (SELECT trim_scale(sum(debit_base-credit_base))::text FROM fin.journal_line) net`;
  ok(z.loose===0&&z.journals===0&&z.tenders===0,'every voucher has its receipt and audit row, every expense journal and tender its voucher');ok(z.net==='0','all books balance');
  const e=Number(await F.balance(ACC.RENT))+Number(await F.balance(ACC.POWER));ok(Math.abs(e-Number(z.spent))<1e-9,'the expense accounts hold exactly what the vouchers say | '+e);ok(Number(await F.balance(ACC.CASH))===-Number(z.cash)&&Number(await F.balance(ACC.OWN))===-Number(z.own),'cash and the owner\'s account fell by exactly their vouchers');
});

notRun('PEX-17','Not built in r1: taking an expense back; paying the owner back; one voucher over several accounts or shops; tax on an expense; another currency; an expense below a limit without a second person; an expense that repeats every month; the document of the approval on the reviewer\'s screen; a real voucher.',
  ['a card for the reversal of an expense','a card for paying the owner back','B04 tax','K-162 (1) the store of options','K-156 document of a money approval','Operational Activation']);

await finish('b04_pex_postgres');
