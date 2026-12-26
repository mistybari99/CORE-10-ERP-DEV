// Card W3 #179 (lane L2, C10-PURCHASE): the public commands of a supplier payment from a bank: RegisterBankAccount and the bank's document (migration 147),
// C-261 RecordManualBankTender r1 (148), C-202 AllocateOpenItem r1 (149). PostgreSQL 17, synthetic data only, one throwaway database migrated through the
// whole chain. Orders, receipts, bills, bank accounts, documents and payments are made by their public commands (tests/lib-b04.mjs says what is not).
//   PBC-01 structure   PBC-02 no live marker   PBC-03 a bank account   PBC-04 its refusals   PBC-05 the bank's document   PBC-06 the worked payment
//   PBC-07 one key   PBC-08 authority   PBC-09 the second person   PBC-10 refusals   PBC-11 what is left over   PBC-12 an advance is used
//   PBC-13 refusals of that   PBC-14 below the commands   PBC-15 at the same time   PBC-16 the books at the end   PBC-17 NOT_RUN
// Usage: node tests/b04-pay-bank-command-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep,sha} from './lib-b04.mjs';

const H=await harness('b04pbc',['buyer','shop','clerk','payer','payer2','setter','nob','noroot','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const PAY='RecordManualBankTender',USE='AllocateOpenItem',BANKACT='RegisterBankAccount',DOC='RegisterBankPaymentEvidence';
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','clerk','payer','payer2','setter','nob','noroot'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{await H.routePolicy(o.a,'AuthorizePurchase');const pay=await H.routePolicy(o.a,PAY),use=await H.routePolicy(o.a,USE);await H.routePolicy(o.b,'AuthorizePurchase');return {pay,use};}});
const A=worlds.a,B=worlds.b;
const F=await purchaseWorld(H,A,B);
for(const e of [F.EA,F.EA2]){await F.grantAt(A,'clerk','MatchSupplierInvoice',e.L);await F.grantAt(A,'setter',BANKACT,e.L);
  for(const a of [PAY,USE,DOC,'OpenEvidenceIntent'])await F.grantAt(A,'payer',a,e.L);}
for(const a of [PAY,USE]){await A.grant('payer',a);await A.grant('payer2',a);await F.grantAt(A,'payer2',a,F.EA.L);await A.grant('rev1',a);await A.grant('rev2',a);await F.grantAt(A,'rev1',a,F.EA.L);
  await A.grant('nob',a);await F.grantAt(A,'nob',a,F.EA2.L);await F.grantAt(A,'noroot',a,F.EA.L);}
for(const p of ['setter','payer2'])await A.grant(p,BANKACT);await F.grantAt(A,'payer2',BANKACT,F.EA.L);   // the one who asks for the review needs the right at the root too (K-157 (1))
for(const a of ['MatchSupplierInvoice',PAY,USE,BANKACT,DOC,'OpenEvidenceIntent'])await F.grantAt(B,'other',a,F.EB.L);
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};

// ======================================================================== structure
await test('PBC-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}',T='(text,uuid,jsonb,text)';
  for(const n of ['register_bank_account','record_manual_bank_tender','allocate_open_item','open_evidence_intent','register_evidence_artifact']){const c=await fn('api.'+n+T);ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub,n+': definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const s of ['api._entity_scope(uuid,uuid)','api._bank_account_needs_review(uuid,uuid)','api._manual_bank_tender_request(jsonb)','api._manual_bank_tender_plan(uuid,jsonb)','api._advance_items(uuid,uuid)','api._advance_use_plan(uuid,jsonb)','api._post_advance_use(uuid,uuid,uuid,timestamptz,jsonb,jsonb)','pay.guard_bank_account_insert()','pay.guard_role_not_a_bank()','ops.bank_payment_advice_violation(bytea)','ops.bank_payment_advice_schema()']){
    const c=await fn(s);ok(c.cfg.includes('pg_catalog')&&!c.app&&!c.reader&&!c.pub,s+': private');}
  o.k=await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT string_agg(h.from_state||'>'||h.to_state||':'||h.from_migration,',') FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key IN (${PAY},${USE},${BANKACT},${DOC}) ORDER BY 1`;
  ok(JSON.stringify(o.k.map(r=>[r.a,r.sk,r.s,r.f,r.hist,r.k5]))===JSON.stringify([[USE,'MONETARY','SUPPORTED',false,'HELD>SUPPORTED:069','MANDATORY:{allocate_open_item}'],[PAY,'MONETARY','SUPPORTED',false,'HELD>SUPPORTED:074','MANDATORY:{record_manual_bank_tender}'],
    [BANKACT,'NONMONETARY','SUPPORTED',false,null,'MANDATORY:{register_bank_account}'],[DOC,'NONMONETARY','SUPPORTED',false,null,'MANDATORY:{register_evidence_artifact}']]),'K-1 and K-5: the two payment commands promoted, the two new keys SUPPORTED, no default grant');
  const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') upd,
      has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') OR has_any_column_privilege('c10_app_reader',c.oid,'SELECT') app,
      (SELECT bool_and(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%') AND count(*)=2 FROM pg_policy p WHERE p.polrelid=c.oid) pol FROM pg_class c WHERE c.oid='pay.bank_account'::regclass`;o.table=t;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.pol,'bank accounts: forced row security bound to tenant and live marker, insert only, nothing for the application');
  o.fk=(await admin`SELECT count(*)::int n FROM pg_constraint c WHERE c.contype='f' AND c.convalidated AND c.conname IN ('tender_credits_its_bank','bank_account_ledger_account_id_fkey','artifact_typed_subject_bank_payment')`)[0].n;ok(o.fk===3,'the three new links are validated');
});

// ======================================================================== no live marker
await test('PBC-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const t={bank_account_id:uuid(),party_id:uuid(),amount:'1',currency:'XTS',direction:'OUTFLOW',actual_at:iso(-50),external_ref:'T-1',evidence_id:uuid(),allocations:[{open_item_id:uuid(),amount:'1'}]};
  const H55='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ';
  for(const [k,f,want] of [['bank account',()=>F.registerBank('setter',A,F.bankReq(F.EA,uuid())),H55+BANKACT],['payment',()=>F.pay('payer',A,t),H55+PAY],['use of an advance',()=>F.use('payer',A,{open_item_id:uuid(),tender_id:uuid(),amount:'1',currency:'XTS'}),H55+USE],
    ['intent',()=>F.bankIntent('payer',A,F.EA,'x'),H55+'OpenEvidenceIntent BANK_PAYMENT'],['document',()=>F.bankArtifact('payer',A,F.EA,uuid(),F.adviceText(t)),H55+'RegisterEvidenceArtifact BANK_PAYMENT_ADVICE']])await refused(o,ok,k,f,want);
});
await H.normalMode();await F.open();
const {ACC}=F,led=(kind='ASSET',E=F.EA,X=A)=>F.account(X.T,E.E,'10-'+uuid().slice(0,6),kind);

// ======================================================================== a bank account
let BANK,LED;
await test('PBC-03',async(o,ok)=>{
  LED=await led();const q=F.bankReq(F.EA,LED,{account_alias:'main-bank'}),k=key('first');let v;
  await refused(o,ok,'without another person',()=>F.registerBank('setter',A,q),'55000:HELD: BANK_ACCOUNT_NEEDS_REVIEW');
  const rq=await F.bankAsk('setter',A,q);await refused(o,ok,'the vote of the person who asked',()=>F.bankVote('setter',A,rq.request_id),AUTH);const v1=await F.bankVote('rev1',A,rq.request_id);
  await refused(o,ok,'the first of two votes',()=>F.registerBank('setter',A,{...q,review_id:v1.review_id}),'23514:request_not_approved');const v2=await F.bankVote('rev2',A,rq.request_id),qr={...q,review_id:v2.review_id};
  await refused(o,ok,'the review of another account',()=>F.registerBank('setter',A,{...qr,masked_reference:'**** 0002'}),'23514:adopt_effect_digest_mismatch');await refused(o,ok,'by somebody else than the one who asked',()=>F.registerBank('payer2',A,qr),'42501:adopter_not_requester');
  await refused(o,ok,'an unknown review',()=>F.registerBank('setter',A,{...q,review_id:uuid()}),'23503:bank_account_review_unknown');
  // an approved request that belongs to another legal entity (moved there directly: an action is registered at one scope only, here the root)
  const move=to=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.action_request SET scope_id=${to} WHERE id=${rq.request_id}`;});await move(F.EA2.L);
  await refused(o,ok,'a review given at another legal entity',()=>F.registerBank('setter',A,qr),'23503:bank_account_review_unknown');await move(A.R);
  const x=await nw(async()=>{v=await F.registerBank('setter',A,qr,k);});BANK=v?.result_id;o.changed=x.changed;
  ok(x.out==='OK'&&same(writes(x.changed),{'pay.bank_account':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':2,'pol.review_intent_consumption':1}),'registered after the review: one row, receipt and occurrence, the review used up, audit rows of both | '+x.out);
  const p=o.projection=await F.projection(v);ok(p.bank_account_id===BANK&&p.ledger_account_id===LED&&p.account_state==='ACTIVE'&&p.request_id===rq.request_id&&p.entity_id===F.EA.E,'the stored result names the account and its ledger account');
  const [r]=await admin`SELECT b.entity_id=${F.EA.E} e, b.ledger_account_id=${LED} l, b.state s, a.seq::text seq, a.actor_id=${P.setter} actor, a.scope_id=${F.EA.L} sc FROM pay.bank_account b JOIN aud.audit_record a ON a.subject_id=b.id WHERE b.id=${BANK}`;ok(r.e&&r.l&&r.s==='ACTIVE'&&r.actor&&r.sc&&r.seq===String(v.audit_seq),'the row and its audit agree');
  const again=await nw(async()=>{v=await F.registerBank('setter',A,{...qr,entity_id:qr.entity_id.toUpperCase(),review_id:qr.review_id.toUpperCase()},k);});ok(again.out==='OK'&&v.replayed&&v.result_id===BANK&&empty(writes(again.changed)),'the same key and request, spelled otherwise: the stored answer');
  await refused(o,ok,'the same key for another account',()=>F.registerBank('setter',A,{...qr,account_alias:'second'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key by another person',()=>F.registerBank('payer2',A,qr,k),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same review a second time',()=>F.registerBank('setter',A,qr),'23505:request_already_adopted');
  const no=await F.bankAsk('setter',A,F.bankReq(F.EA,await led()));const vr=await F.bankVote('rev1',A,no.request_id,'REJECT');await refused(o,ok,'a review that says no',()=>F.registerBank('setter',A,{...F.bankReq(F.EA,uuid()),review_id:vr.review_id}),'23514:review_not_an_approval');
});
await test('PBC-04',async(o,ok)=>{
  const L=await led(),q=F.bankReq(F.EA,L),R='23514:bank_account_request_invalid',r=(l,over,want,who='setter')=>refused(o,ok,l,()=>F.registerBank(who,A,{...q,...over}),want);
  await r('a request that is right, but unreviewed',{},'55000:HELD: BANK_ACCOUNT_NEEDS_REVIEW');await r('a review that is no id',{review_id:'x'},R);await r('an empty review',{review_id:null},R);
  await r('a field missing',{currency:undefined},R);await r('an unknown field',{note:'x'},R);await r('a number as alias',{account_alias:5},R);await r('a space in the alias',{account_alias:'a b'},R);
  await r('a full account number',{masked_reference:'1234567890'},'23514:bank_account_reference_not_masked');await r('an account number as the alias',{account_alias:'1234567890'},'23514:bank_account_reference_not_masked');await r('five digits',{masked_reference:'**12 345'},'23514:bank_account_reference_not_masked');
  await r('a person without the right',{},AUTH,'payer');await r('an unknown legal entity',{entity_id:uuid()},AUTH);await r('another tenant\'s legal entity',{entity_id:F.EB.E},AUTH);
  await r('another currency',{currency:'XTT'},'55000:HELD: BANK_ACCOUNT_CURRENCY_HELD');await r('an unknown ledger account',{ledger_account_id:uuid()},'23503:account_unknown');
  await r('the ledger account of another legal entity',{ledger_account_id:await led('ASSET',F.EA2)},'23503:account_unknown');await r('a liability as ledger account',{ledger_account_id:await led('LIABILITY')},'23514:bank_account_ledger_account_invalid');
  await r('the alias of another bank account',{account_alias:'main-bank'},'23505:bank_account_alias_exists');await r('the ledger account of another bank account',{ledger_account_id:LED},'23505:bank_account_ledger_account_taken');
  await r('the inventory account',{ledger_account_id:ACC.a.INV},'23514:bank_account_ledger_account_in_use');await r('the advance account',{ledger_account_id:ACC.a.ADV},'23514:bank_account_ledger_account_in_use');
  const used=await led(),LO=uuid(),LL=await led('LIABILITY');await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${LO},${A.T},1,now(),now(),'synthetic.journal',${LO},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;
  await admin`SELECT api._post_native_journal(${A.T}::uuid,${F.EA.E}::uuid,${LO}::uuid,'FIN_JOURNAL','x.used',${worlds.extra.pay.policyVersionId}::uuid,clock_timestamp(),api._w3_two_lines(${used},${LL},${F.MAIN.business??F.BAKERY.id},${F.MAIN.id},'1','XTS'),NULL)`;
  await r('an account that is already in the books',{ledger_account_id:used},'23514:bank_account_ledger_account_in_use');
  await F.whileSuspended(A,()=>r('a suspended workspace',{},'55000:HELD: tenant not ACTIVE'));
  await admin`UPDATE fin.account SET state='INACTIVE' WHERE id=${L}`.catch(async()=>{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state='INACTIVE' WHERE id=${L}`;});});await r('an inactive ledger account',{},'23514:bank_account_ledger_account_not_active');
  const asked=await F.roleApproved('setter',F.EA,'SUPPLIER_ADVANCE',LED,{business_id:F.SWEETS.id,effective_from:iso(2500)});   // the review itself is written; the change is not
  await refused(o,ok,'a bank\'s ledger account as an account role',()=>F.roleSet('setter',A,asked),'23514:account_role_account_is_a_bank');
});

// ======================================================================== the bank's document
await test('PBC-05',async(o,ok)=>{
  const t={bank_account_id:BANK,external_ref:'DOC-1',amount:'600.50',currency:'XTS',actual_at:'2026-12-24T15:30:00+06:00'},good=F.adviceText(t);
  const viol=async b=>(await admin`SELECT ops.bank_payment_advice_violation(${b===null?null:Buffer.from(b)}) v`)[0].v,j=o2=>JSON.stringify({...JSON.parse(good),...o2});
  o.v={};for(const [k,b,want] of [['good',good,null],['empty','','size'],['too large',' '.repeat(65537),'size'],['no json','x','not_json'],['no utf-8',null,'size'],['an array','[]','not_object'],['a member twice',good.replace('{','{"label":"x",'),'duplicate_member'],['a member missing',j({label:undefined}),'members'],
    ['another member',j({x:1}),'members'],['another schema',j({schema:'x'}),'schema'],['an empty label',j({label:''}),'label'],['an amount as a number',j({amount:5}),'amount'],['a time without its offset',j({actual_at:'2026-12-24T15:30:00'}),'actual_at'],['no reference',j({external_ref:''}),'external_ref'],['a bank account that is no id',j({bank_account_id:'x'}),'bank_account_id']]){
    const v=o.v[k]=await viol(b);ok(v===want,k+': '+want+' | '+v);}
  let id,art;const x=await nw(async()=>{id=await F.bankIntent('payer',A,F.EA,good);art=await F.bankArtifact('payer',A,F.EA,id,good);});o.changed=x.changed;
  ok(x.out==='OK'&&x.changed['ops.evidence_intent']===1&&x.changed['ops.evidence_artifact']===1&&x.changed['ops.artifact_typed_subject']===1,'the document is registered | '+x.out);
  const [r]=await admin`SELECT p.kind, p.subject_kind sk, p.intent_kind ik, s.subject_kind tk, s.subject_ref=${id} ref, p.scope_id=${F.EA.L} sc FROM ops.artifact_provenance p JOIN ops.artifact_typed_subject s ON s.provenance_id=p.id WHERE p.artifact_id=${art}`;o.row=r;
  ok(r.kind==='BANK_PAYMENT_ADVICE'&&r.sk==='BANK_PAYMENT_INTENT'&&r.ik==='BANK_PAYMENT'&&r.tk==='BANK_PAYMENT_INTENT'&&r.ref&&r.sc,'its provenance and typed subject name the intent');
  await refused(o,ok,'another target',()=>F.bankIntent('payer',A,F.EA,good,{target_key:'goods_receipt'}),'23514:evidence_intent_bank_payment_target_invalid');
  await F.grantAt(A,'payer','OpenEvidenceIntent',F.MAIN.scope);await refused(o,ok,'at a shop',()=>F.bankIntent('payer',A,{L:F.MAIN.scope},good),'23514:evidence_intent_bank_payment_scope_not_entity');
  await refused(o,ok,'a second document for one intent',()=>F.bankArtifact('payer',A,F.EA,id,good),'23505:evidence_intent_already_consumed');
  const id2=await F.bankIntent('payer',A,F.EA,'x');await refused(o,ok,'other content than announced',()=>F.bankArtifact('payer',A,F.EA,id2,good),'23514:evidence_intent_digest_mismatch');await refused(o,ok,'content that is no advice',()=>F.bankArtifact('payer',A,F.EA,id2,'x'),'23514:bank_payment_advice_invalid');
  await refused(o,ok,'a person without the right',()=>F.bankArtifact('clerk',A,F.EA,id2,good),AUTH);
});

// ======================================================================== the worked payment
let W1;const bal=()=>Promise.all([LED,ACC.a.AP,ACC.a.ADV].map(F.balance));
await test('PBC-06',async(o,ok)=>{
  const p1=await F.payable(),p2=await F.payable({s:F.BRANCH,qty:4}),b0=await bal();                                                    // 600 at the main shop, 240 at the branch
  const req=await F.payment(BANK,[[p1,600],[p2,100]]),k=key('pay');const plan=o.plan=await F.payApproved(req);
  ok(plan.amount==='700'&&plan.totals.unallocated==='0'&&/^[0-9a-f]{64}$/.test(plan.effect_digest)&&!('advance_account_id' in plan.basis),'the plan: 700 on two bills, nothing left');
  let v;const x=await nw(async()=>{v=await F.pay('payer',A,req,k);});o.changed=x.changed;W1={req,k,v,p1,p2};
  ok(x.out==='OK'&&same(writes(x.changed),{'pay.tender':1,'fin.open_item_allocation':2,'fin.journal':2,'fin.journal_line':4,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1}),'one tender, two allocations, two journals, one approval spent, one receipt, occurrence and audit row | '+x.out);
  const b1=await bal();o.b=[b0,b1];ok(Number(b1[0])-Number(b0[0])===-700&&Number(b1[1])-Number(b0[1])===700&&b1[2]===b0[2],'the bank falls by 700, the payable falls by 700, no advance');
  const pos=[await F.position(A,p1),await F.position(A,p2)];ok(pos[0].state==='CLEARED'&&pos[1].state==='PARTIAL'&&pos[1].outstanding==='140','the first bill is paid, the second still owes 140');
  const p=o.projection=await F.projection(v);ok(p.tender_id===v.result_id&&p.allocations.length===2&&p.advance===null&&p.external_ref===req.external_ref&&p.entity_id===F.EA.E&&p.policy_version_id===worlds.extra.pay.policyVersionId,'the stored result: the tender, its allocations, the bank facts and the policy version');
  const [r]=await admin`SELECT t.bank_ledger_account_id=${LED} led, t.evidence_id=${req.evidence_id} ev, o.actor_id=${P.payer} actor, o.occurred_at=t.actual_at occ, bool_and(j.posted_at=t.actual_at AND j.policy_version_id=${worlds.extra.pay.policyVersionId}) j, a.seq::text seq, a.scope_id=${F.EA.L} sc
    FROM pay.tender t JOIN ops.occurrence o ON o.id=t.occurrence_id JOIN fin.journal j ON j.occurrence_id=o.id JOIN aud.audit_record a ON a.subject_id=t.id WHERE t.id=${v.result_id} GROUP BY 1,2,3,4,6,7`;o.row=r;
  ok(r.led&&r.ev&&r.actor&&r.occ&&r.j&&r.sc&&r.seq===String(v.audit_seq),'ledger account, document, person, date, policy version and audit hang together');
});
await test('PBC-07',async(o,ok)=>{
  const {req,k,v}=W1;let z;const again=await nw(async()=>{z=await F.pay('payer',A,{...req,allocations:[...req.allocations].reverse(),amount:'700.00'},k);});
  ok(again.out==='OK'&&z.replayed&&z.result_id===v.result_id&&String(z.audit_seq)===String(v.audit_seq)&&empty(writes(again.changed)),'the same key and payment, spelled otherwise: the stored answer');
  await refused(o,ok,'the same key, another payment',()=>F.pay('payer',A,{...req,external_ref:'OTHER'},k),'23505:idempotency_key_reused_with_different_payload');
  await refused(o,ok,'the same key, another person',()=>F.pay('payer2',A,req,k),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same bank payment under a new key',()=>F.pay('payer',A,{...req,allocations:[{open_item_id:W1.p2,amount:'100'}]}),'23505:supplier_payment_duplicate_reference');
});

// ======================================================================== authority and the second person
await test('PBC-08',async(o,ok)=>{
  const p=await F.payable(),req=await F.payment(BANK,[[p,600]]);await F.payApproved(req);
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.record_manual_bank_tender(${S('payer')},${A.T}::uuid,${tx.json(req)},${key('u')})`));ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  for(const [k,f] of Object.entries({'the right at the tenant root and at another entity only':()=>F.pay('nob',A,req),'an unknown bank account':()=>F.pay('payer',A,{...req,bank_account_id:uuid()}),'another tenant\'s bank account':()=>F.pay('other',B,req),'a person of another tenant':()=>F.pay('other',A,req),'the bill\'s clerk':()=>F.pay('clerk',A,req)}))await refused(o,ok,k,f,AUTH);
  await refused(o,ok,'the right at the entity but not at the root',()=>F.pay('noroot',A,req),AUTH);
  await refused(o,ok,'one who approved it',()=>F.pay('rev1',A,req),'C1E01:enforcement_held:APPROVAL_INVALID');
  ok((await F.pay('payer',A,req)).replayed===false,'the person who asked records it');
  // the frame of the three commands: a key that is no key, a request that is no object
  for(const [n,who,fn] of [['bank_account','setter','register_bank_account'],['record_manual_bank_tender','payer','record_manual_bank_tender'],['allocate_open_item','payer','allocate_open_item']])
    for(const [k,ik,body] of [['no key',null,{}],['a key with a space','a b',{}],['a list as the request',key('l'),[]]])
      await refused(o,ok,fn+', '+k,()=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),A.T,body,ik])),'23514:'+n+'_request_invalid');
});
await test('PBC-09',async(o,ok)=>{
  const NO='C1E01:enforcement_held:APPROVAL_INVALID',p=await F.payable(),req=await F.payment(BANK,[[p,300]]),plan=await F.payPlan(A,req);
  // the plans are also read by the console before an approval is asked, without the command's own check of the scope
  o.no_bank=await why(()=>F.payPlan(A,{...req,bank_account_id:uuid()}));ok(o.no_bank.startsWith('23503:supplier_payment_bank_account_unknown'),'the plan of a payment from an unknown account | '+o.no_bank);
  o.no_bill=await why(()=>F.usePlan(A,{open_item_id:uuid(),tender_id:uuid(),amount:'1',currency:'XTS'}));ok(o.no_bill.startsWith('23503:allocate_open_item_unknown'),'the plan of an advance for an unknown bill | '+o.no_bill);
  await refused(o,ok,'no approval',()=>F.pay('payer',A,req),NO);
  const id=await F.approve(A,'payer',PAY,{amount:plan.amount,currency:plan.currency,digest:plan.effect_digest},['rev1']);await refused(o,ok,'one of two reviewers',()=>F.pay('payer',A,req),NO);
  o.self=await refusal(()=>F.vote('payer',A,id));ok(o.self!=='OK','the person who asks cannot approve | '+o.self);
  await F.vote('rev2',A,id);
  for(const [k,over] of [['another reference',{external_ref:'ELSE-1'}],['another supplier',{party_id:F.TRADER}],['other bills',{allocations:[{open_item_id:p,amount:'299'}]}]]){const q={...req,...over};if(over.external_ref)q.evidence_id=await F.advice(q);
    const s=await nw(()=>F.pay('payer',A,q));o[k]=s.out;ok(s.out!=='OK'&&empty(writes(s.changed)),k+' than approved: refused | '+s.out);}
  const more=await F.payment(BANK,[[p,300]],{actual_at:iso(-20)});await refused(o,ok,'another transfer of the same amount for the same bill',()=>F.pay('payer',A,more),NO);
  ok((await F.pay('payer',A,req)).replayed===false,'exactly the approved payment is recorded');
});

// ======================================================================== requests that are refused
await test('PBC-10',async(o,ok)=>{
  const p=await F.payable(),req=await F.payment(BANK,[[p,600]]),r=async(l,over,want,doc=false)=>{const q={...req,...over};if(doc)q.evidence_id=await F.advice(q);const x=await nw(()=>F.pay('payer',A,q)),s=await why(()=>F.pay('payer',A,q));o[l]=s;ok(s.startsWith(want)&&empty(writes(x.changed)),l+': '+want+' | '+s);};
  const T='23514:bank_tender_request_invalid',L='23514:supplier_payment_request_invalid';
  await r('no bills member',{allocations:undefined},L+' [allocations]');await r('an unknown field',{note:'x'},T);await r('an amount as a number',{amount:600},T+' [amount]');await r('a bill twice',{allocations:[{open_item_id:p,amount:'1'},{open_item_id:p,amount:'2'}]},L);
  await r('an unknown document',{evidence_id:uuid()},'23503:supplier_payment_evidence_unknown');await r('a document of another kind',{evidence_id:(await admin`SELECT evidence_ref id FROM pur.receipt_evidence LIMIT 1`)[0].id},'23503:supplier_payment_evidence_unknown');
  for(const [k,v] of [['amount','599'],['external_ref','TXN-X'],['actual_at',iso(-90)],['bank_account_id',BANK]])if(k!=='bank_account_id')await r('a document that says another '+k,{[k]:v},'23514:supplier_payment_evidence_mismatch ['+k+']');
  await r('no bill at all',{allocations:[]},'55000:HELD: PAYMENT_WITHOUT_BILL_HELD');await r('money that comes in',{direction:'INFLOW'},'55000:HELD: PAYMENT_INFLOW_HELD');
  await r('more on bills than was paid',{amount:'500'},'23514:supplier_payment_exceeds_tender',true);await r('more than the bill owes',{amount:'601',allocations:[{open_item_id:p,amount:'601'}]},'23514:supplier_payment_over_allocated',true);
  await r('a payment of tomorrow',{actual_at:iso(86_400_000)},'23514:supplier_payment_in_future',true);await r('before the bill',{actual_at:iso(-3_600_000)},'55000:HELD: PAYMENT_BEFORE_BILL_HELD',true);
  await r('another supplier\'s bill',{party_id:F.TRADER},'23514:supplier_payment_party_mismatch');await r('an unknown bill',{allocations:[{open_item_id:uuid(),amount:'600'}]},'23503:supplier_payment_open_item_unknown');
  await r('an unknown bill, and money left',{allocations:[{open_item_id:uuid(),amount:'1'}]},'23503:supplier_payment_open_item_unknown');await r('seven decimal places',{amount:'600.0000001'},'23514:supplier_payment_amount_not_enforceable',true);
  const bank2=(await F.newBank('setter',A,F.bankReq(F.EA2,await led('ASSET',F.EA2)))).result_id,q2=await F.payment(bank2,[[p,600]],{E:F.EA2});await refused(o,ok,'the bank of another legal entity',()=>F.pay('payer',A,q2),'23503:supplier_payment_open_item_unknown');
  for(const [k,over] of [['a payment',{}],['money coming in',{direction:'INFLOW'}]]){const ask=id=>why(()=>F.pay('payer',A,{...q2,...over,allocations:[{open_item_id:id,amount:'600'}]}));const x=[await ask(p),await ask(uuid())];o['foreign, unknown: '+k]=x;ok(x[0]===x[1]&&(over.direction?x[0].startsWith('55000:HELD: PAYMENT_INFLOW_HELD'):x[0]!=='OK'),k+': a bill of another legal entity and an unknown one get the same answer, word for word | '+x[0]);}
  // the document stands at an earlier scope row of the same legal entity: still that entity's document
  const p9=await F.payable(),q9=await F.payment(BANK,[[p9,600]]),old=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from,valid_to) VALUES (${old},${A.T},'ENTITY',${F.EA.E},now()-interval '900 days',now()-interval '700 days')`;await tx`UPDATE ops.artifact_provenance SET scope_id=${old} WHERE artifact_id=${q9.evidence_id}`;});
  await F.payApproved(q9);o.oldScope=await refusal(()=>F.pay('payer',A,q9));ok(['OK','fine'].includes(o.oldScope)||o.oldScope===undefined||o.oldScope===null,'a document registered at an earlier scope row of the same legal entity is taken | '+o.oldScope);
  await F.whileSuspended(A,()=>r('a suspended workspace',{},'55000:HELD: tenant not ACTIVE'));
  const doc2=await F.advice({...req},{E:F.EA2});await r('a document registered at another legal entity',{evidence_id:doc2},'23503:supplier_payment_evidence_unknown');
  ok((await F.payApproved(req)).amount==='600'&&(await F.pay('payer',A,req)).replayed===false,'the sound payment of the same bill is recorded');
});

// ======================================================================== what is left over, and its use
const paid=async(pairs,o={})=>{const req=await F.payment(o.bank??BANK,pairs,o);await F.payApproved(req);const v=await F.pay('payer',A,req);return {tender:v.result_id,p:await F.projection(v)};};
const used=async(q)=>{await F.useApproved(q);return F.use('payer',A,q);};
const reverse=async(y,amount,k=0)=>{const O=uuid();await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.reversal',${O},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;   // C-263 has no public command yet
  return admin`SELECT api._reverse_supplier_payment_allocation(${A.T}::uuid,${O}::uuid,${worlds.extra.pay.policyVersionId}::uuid,clock_timestamp(),${admin.json({allocation_id:y.p.allocations[k].allocation_id,reversal_amount:String(amount),currency:'XTS',reason:'Synthetic wrong bill',evidence_id:y.p.evidence_id,review_id:uuid(),allocation_kind:'FIN_OPEN_ITEM'})}::jsonb,${admin.json({advance_account_id:ACC.a.ADV})}::jsonb)`;};
const useReq=(open_item_id,tender_id,amount,o={})=>({open_item_id,tender_id,amount:String(amount),currency:'XTS',...o});
await test('PBC-11',async(o,ok)=>{
  const p1=await F.payable(),b0=await bal(),x=await paid([[p1,600]],{amount:1000});const b1=await bal();o.p=x.p;
  ok(x.p.advance.amount==='400'&&x.p.totals.unallocated==='400','1000 paid for a bill of 600: 400 is the supplier\'s advance');ok(Number(b1[0])-Number(b0[0])===-1000&&Number(b1[1])-Number(b0[1])===600&&Number(b1[2])-Number(b0[2])===400,'the bank falls by 1000, the payable by 600, the advance account rises by 400');
  const pos=await F.position(A,x.p.advance.open_item_id);ok(pos.side==='RECEIVABLE'&&pos.site_id===F.MAIN.id&&pos.account_id===ACC.a.ADV&&pos.outstanding==='400','the advance lies at the shop of the bill');
  const a=await F.payable(),b=await F.payable({s:F.BRANCH}),two=await F.payment(BANK,[[a,600],[b,600]],{amount:1300});await refused(o,ok,'money left on bills of two shops',()=>F.pay('payer',A,two),'55000:HELD: PAYMENT_ADVANCE_SITE_HELD');
  const [{r:gone}]=await admin`SELECT count(*)::int r FROM fin.account_role_assignment WHERE entity_id=${F.EA2.E} AND role_key='SUPPLIER_ADVANCE'`;ok(gone===1,'(the second entity names its advance account)');
});
await test('PBC-12',async(o,ok)=>{
  const {tender,p}=await paid([[await F.payable(),600]],{amount:1000}),next=await F.payable(),q=useReq(next,tender,250),b0=await bal();const plan=o.plan=await F.useApproved(q),k=key('use');let v;
  ok(plan.uses.length===1&&plan.uses[0].advance_open_item_id===p.advance.open_item_id&&plan.bill_outstanding_after==='350','the plan: 250 of that advance, 350 still owed');
  const x=await nw(async()=>{v=await F.use('payer',A,q,k);});o.changed=x.changed;
  ok(x.out==='OK'&&same(writes(x.changed),{'fin.open_item_allocation':2,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1}),'one journal and both sides of the use; no tender | '+x.out);
  const b1=await bal();ok(b1[0]===b0[0]&&Number(b1[1])-Number(b0[1])===250&&Number(b1[2])-Number(b0[2])===-250,'the bank does not move; payable and advance fall by 250');
  const pos=[await F.position(A,next),await F.position(A,p.advance.open_item_id)];ok(pos[0].outstanding==='350'&&pos[1].outstanding==='150','the bill owes 350, the advance holds 150');
  const r=o.projection=await F.projection(v),[al]=await admin`SELECT a.open_item_id=${next} bill, a.tender_id=${tender} t, trim_scale(a.amount)::text amt, j.id=${r.allocations[0].journal_id} j FROM fin.open_item_allocation a JOIN fin.journal j ON j.occurrence_id=a.occurrence_id AND j.effect_slot=a.allocation_slot WHERE a.id=${v.allocation_id}`;
  ok(r.allocation_id===v.allocation_id&&al.bill&&al.t&&al.amt==='250'&&al.j,'the answer names the allocation of the bill, with its journal');
  let z;const again=await nw(async()=>{z=await F.use('payer',A,{...q,amount:'250.0'},k);});ok(again.out==='OK'&&z.replayed&&z.allocation_id===v.allocation_id&&empty(writes(again.changed)),'the same key: the stored answer');
  await refused(o,ok,'the same key, another amount',()=>F.use('payer',A,{...q,amount:'1'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key, another person',()=>F.use('payer2',A,q,k),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same amount again without a new approval',()=>F.use('payer',A,{...q,amount:'250'}),'23514:allocate_open_item_above_advance');
  const h=useReq(next,tender,75);await used(h);await refused(o,ok,'75 once more on the old approval',()=>F.use('payer',A,h),'C1E01:enforcement_held:APPROVAL_INVALID');ok((await F.useApproved(h)).equal_use_no===2,'a new approval says it is the second');await F.use('payer',A,h);
  ok((await F.position(A,p.advance.open_item_id)).state==='CLEARED','the advance is used up');
  // two advances of one tender: the remainder, and what a reversal gave back
  const b=await F.payable(),y=await paid([[b,600]],{amount:700});await reverse(y,600);
  const big=await F.payable({qty:20}),u=useReq(big,y.tender,650);o.two=await F.useApproved(u);const vv=await F.projection(await F.use('payer',A,u));
  ok(vv.allocations.map(a=>a.amount).join()==='100,550'&&(await F.position(A,big)).outstanding==='550','650 out of two advances of the payment, the oldest first: 100 and 550');
  await used(useReq(b,y.tender,50));ok((await F.position(A,b)).outstanding==='550','the bill that was taken back can be paid from it');
});
await test('PBC-13',async(o,ok)=>{
  const {tender,p}=await paid([[await F.payable(),600]],{amount:1000}),bill=await F.payable(),branch=await F.payable({s:F.BRANCH}),other=await F.payable({sup:F.TRADER}),q=useReq(bill,tender,100),r=(l,over,want,who='payer',X=A)=>refused(o,ok,l,()=>F.use(who,X,{...q,...over}),want);
  await r('an unknown field',{allocation_basis_id:uuid()},'23514:open_item_allocation_request_invalid');await r('seven decimal places',{amount:'0.0000001'},'23514:allocate_open_item_amount_not_enforceable');await r('an amount of zero',{amount:'0'},'23514:open_item_allocation_request_invalid');
  await r('an unknown bill',{open_item_id:uuid()},AUTH);await r('the right at another entity',{},AUTH,'nob');await r('another tenant',{},AUTH,'other',B);
  await r('an unknown payment',{tender_id:uuid()},'23503:allocate_open_item_tender_unknown');await r('another supplier\'s bill',{open_item_id:other},'23514:allocate_open_item_party_mismatch');await r('another currency',{currency:'XTT'},'23514:allocate_open_item_currency_mismatch');
  await r('an advance as the bill',{open_item_id:p.advance.open_item_id},'55000:HELD: ALLOCATION_SIDE_HELD');await r('more than the bill owes',{amount:'601'},'23514:allocate_open_item_above_bill');await r('more than the advance holds',{amount:'401'},'23514:allocate_open_item_above_advance');
  const [t3]=await admin`SELECT * FROM pay.tender WHERE id=${tender}`,O3=uuid(),T3=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O3},${A.T},1,now(),now(),'synthetic.other-entity',${O3},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;
    await tx`INSERT INTO pay.tender ${tx({...t3,id:T3,occurrence_id:O3,external_ref:'OTHER-ENTITY'})}`;await tx`INSERT INTO fin.journal ${tx({...(await tx`SELECT * FROM fin.journal WHERE entity_id=${F.EA2.E} LIMIT 1`)[0]??(await tx`SELECT * FROM fin.journal WHERE occurrence_id=${t3.occurrence_id} LIMIT 1`)[0],id:uuid(),entity_id:F.EA2.E,occurrence_id:O3})}`;});
  await r('a payment of another legal entity',{tender_id:T3},'23503:allocate_open_item_tender_unknown');await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.journal WHERE occurrence_id=${O3}`;await tx`DELETE FROM pay.tender WHERE id=${T3}`;});
  await F.whileSuspended(A,()=>r('a suspended workspace',{},'55000:HELD: tenant not ACTIVE'));
  await r('a bill of another shop',{open_item_id:branch},'55000:HELD: ADVANCE_OTHER_SHOP_HELD');await r('a payment that left nothing',{tender_id:W1.v.result_id},'23514:allocate_open_item_above_advance');
  await r('no approval',{},'C1E01:enforcement_held:APPROVAL_INVALID');await F.useApproved(q);await r('one who approved it',{},'C1E01:enforcement_held:APPROVAL_INVALID','rev1');await r('another amount than approved',{amount:'99'},'C1E01:enforcement_held:APPROVAL_INVALID');
  ok((await F.use('payer2',A,q)).replayed===false,'the approved use is recorded, also by another person who holds the right and did not approve it');
});

// ======================================================================== below the commands
await test('PBC-14',async(o,ok)=>{
  const {tender,p}=await paid([[await F.payable(),600]],{amount:1000}),t2=await paid([[await F.payable(),600]],{amount:900}),bill=await F.payable();const t0=(await admin`SELECT occurrence_id o FROM pay.tender WHERE id=${tender}`)[0].o;
  const definer=(f,flag='1')=>refusal(()=>admin.begin(async tx=>{const O=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SELECT set_config('c10.w3_payment_writer',${flag},true)`;await tx`SET LOCAL ROLE c10_definer`;await f(tx,O);throw new Error('fine');}));
  const row=(O,n,open_item_id,amount,o2={})=>({id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),open_item_id,occurrence_id:O,allocation_slot:'x.'+n,amount,original_allocation_id:null,tender_id:tender,...o2});
  const put=rows=>definer(async(tx,O)=>{await tx`INSERT INTO fin.open_item_allocation ${tx(rows(O))}`;}),adv=p.advance.open_item_id;
  for(const [k,rows,want] of [['both sides, but nothing in the ledger',O=>[row(O,1,bill,'100'),row(O,2,adv,'100')],'23514:open_item_allocation_without_journal'],['a bill alone',O=>[row(O,1,bill,'100')],'23514:open_item_allocation_without_money'],['an advance alone',O=>[row(O,1,adv,'100')],'23514:open_item_allocation_without_money'],
    ['two amounts',O=>[row(O,1,bill,'100'),row(O,2,adv,'99')],'23514:open_item_allocation_without_money'],['the advance of another payment',O=>[row(O,1,bill,'100'),row(O,2,t2.p.advance.open_item_id,'100')],'23514:open_item_allocation_advance_of_another_tender'],
    ['more than the advance holds',O=>[row(O,1,bill,'401'),row(O,2,adv,'401')],'23514:open_item_over_allocated'],['an advance in the payment\'s own occurrence',()=>[row(t0,1,adv,'1')],'23514:open_item_allocation_without_money'],['more on bills than the payment',()=>[row(t0,1,bill,'401')],'23514:open_item_allocation_exceeds_tender']]){const r=await put(rows);o[k]=r;ok(r.startsWith(want),k+': '+want+' | '+r);}
  // the journal behind a use: only one of this amount, on the bill's own account and shop, in the slot of the allocation
  const j=(over={})=>definer(async(tx,O)=>{const c={debit:ACC.a.AP,site:F.MAIN.id,amount:'100',slot:'x.1',...over};
    await tx`SELECT api._post_native_journal(${A.T}::uuid,${F.EA.E}::uuid,${O}::uuid,'FIN_JOURNAL',${c.slot},${worlds.extra.pay.policyVersionId}::uuid,clock_timestamp(),api._w3_two_lines(${c.debit},${ACC.a.ADV},${F.BAKERY.id},${c.site},${c.amount},'XTS'),NULL)`;
    const rs=[row(O,1,bill,'100'),row(O,2,adv,'100')];await tx`INSERT INTO fin.open_item_allocation ${tx(rs)}`;});
  for(const [k,over,want] of [['with its journal',{},'fine'],['a journal of another amount',{amount:'99'},0],['a journal on another account',{debit:ACC.a.GRNI},0],['a journal of another shop',{site:F.BRANCH.id},0],['a journal in another slot',{slot:'x.9'},0]]){const r=await j(over);o[k]=r;ok(r.includes(want||'open_item_allocation_without_journal'),k+' | '+r);}
  const branch=await F.payable({s:F.BRANCH});o.shop=await put(O=>[row(O,1,branch,'100'),row(O,2,adv,'100')]);ok(o.shop==='23514:open_item_allocation_without_money','a bill of one shop from the advance of another: refused by the table too | '+o.shop);
  const v=await used(useReq(bill,tender,100)),[a]=await admin`SELECT * FROM fin.open_item_allocation WHERE id=${v.allocation_id}`;o.back=await put(O=>[row(O,1,bill,'100',{original_allocation_id:a.id})]);ok(o.back.startsWith('55000:HELD: ADVANCE_USE_REVERSAL_HELD'),'taking a use back: held | '+o.back);
  // bank accounts
  const L=await led(),taken=await led();await F.newBank('setter',A,F.bankReq(F.EA,taken));const ba=(over={},role='c10_definer')=>refusal(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;if(role)await tx.unsafe('SET LOCAL ROLE '+role);
    await tx`INSERT INTO pay.bank_account ${tx({id:uuid(),tenant_id:A.T,entity_id:F.EA.E,account_alias:'direct',currency:'XTS',masked_reference:'**1',state:'ACTIVE',ledger_account_id:L,...over})}`;throw new Error('fine');}));
  for(const [k,over,want,role] of [['a sound bank account by the writer\'s role',{},'fine'],['by the table owner',{},'55000:HELD: BANK_ACCOUNT_PRODUCER_ONLY',null],['another entity\'s ledger account',{entity_id:F.EA2.E},'23514:bank_account_ledger_account_invalid'],['an account with a role',{ledger_account_id:ACC.a.INV},'23514:bank_account_ledger_account_in_use'],
    ['a taken ledger account',{ledger_account_id:taken},'23505:'],['an unmasked reference',{masked_reference:'123456'},'23514:'],['an account number in other digits',{masked_reference:'১২৩৪৫৬৭৮'},'23514:'],['an account number as the alias',{account_alias:'12345678'},'23514:']]){const r=await ba(over,role===undefined?'c10_definer':role);o[k]=r;ok(r.startsWith(want),k+': '+want+' | '+r);}
  o.other=await definer(async(tx,O)=>{const [t]=await tx`SELECT * FROM pay.tender WHERE id=${tender}`;await tx`INSERT INTO pay.tender ${tx({...t,id:uuid(),occurrence_id:O,external_ref:'D-1',bank_ledger_account_id:ACC.a.INV})}`;});ok(o.other.includes('tender_credits_its_bank'),'a payment on another ledger account than its bank\'s: refused by the table | '+o.other);
  o.app=await refusal(()=>w`SELECT count(*) FROM pay.bank_account`);ok(o.app.startsWith('42501:'),'the application cannot read the table');
});

// ======================================================================== at the same time
await test('PBC-15',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)})))),outs=r=>r.map(x=>x.e??'OK').sort().join();
  const p=await F.payable(),a=await F.payment(BANK,[[p,400]]),b=await F.payment(BANK,[[p,400]]);await F.payApproved(a);await F.payApproved(b);o.bill=outs(await settle([F.pay('payer',A,a),F.pay('payer',A,b)]));ok(o.bill==='23514:supplier_payment_over_allocated,OK','two payments of 400 on a bill of 600: one counts | '+o.bill);
  const c=await F.payment(BANK,[[p,100]]);await F.payApproved(c);const k=key('same'),r=await settle([F.pay('payer',A,c,k),F.pay('payer',A,c,k),F.pay('payer',A,c,k)]);o.key=r.map(x=>x.e??x.v.replayed);ok(r.every(x=>x.v)&&new Set(r.map(x=>x.v.result_id)).size===1,'one key sent three times: one payment | '+o.key);
  {const y=await paid([[await F.payable(),600]],{amount:1000}),u=useReq(await F.payable(),y.tender,100);await F.useApproved(u);const k2=key('same'),z=await settle([F.use('payer',A,u,k2),F.use('payer',A,u,k2),F.use('payer',A,u,k2)]);o.useKey=z.map(x=>x.e??x.v.replayed);
    ok(z.every(x=>x.v)&&new Set(z.map(x=>x.v.allocation_id)).size===1,'one key for the use of an advance sent three times: one use | '+o.useKey);
    const nb=await F.bankReviewed('setter',A,F.bankReq(F.EA,await led())),k3=key('same'),m=await settle([F.registerBank('setter',A,nb,k3),F.registerBank('setter',A,nb,k3),F.registerBank('setter',A,nb,k3)]);o.bankKey=m.map(x=>x.e??x.v.replayed);
    ok(m.every(x=>x.v)&&new Set(m.map(x=>x.v.result_id)).size===1,'one key for a new bank account sent three times: one account | '+o.bankKey);}
  const {tender}=await paid([[await F.payable(),600]],{amount:1000}),n1=await F.payable(),n2=await F.payable(),u1=useReq(n1,tender,300),u2=useReq(n2,tender,300);await F.useApproved(u1);await F.useApproved(u2);o.advance=outs(await settle([F.use('payer',A,u1),F.use('payer',A,u2)]));ok(o.advance==='23514:allocate_open_item_above_advance,OK','300 and 300 out of an advance of 400: one counts | '+o.advance);
  const L=await led(),ba0=await F.bankReviewed('setter',A,F.bankReq(F.EA,L)),rq=await F.roleApproved('setter',F.EA,'SUPPLIER_ADVANCE',L,{business_id:F.SWEETS.id,effective_from:iso(2500)});o.ledger=outs(await settle([F.registerBank('setter',A,ba0),F.roleSet('setter',A,rq)]));ok(['23514:account_role_account_is_a_bank,OK','23514:bank_account_ledger_account_in_use,OK'].includes(o.ledger),'one account as a bank\'s and as a role\'s: one counts | '+o.ledger);
  // a use waits for its bill while a reversal commits another advance of the same payment: that one was not locked by this use and is left alone
  const y=await paid([[await F.payable(),600]],{amount:1000}),big=await F.payable({qty:20}),ur=useReq(big,y.tender,500),dg=(await admin`SELECT api._payload_hash(jsonb_build_object('action','AllocateOpenItem','contract','c202.allocate-open-item.synthetic.r1','tenant_id',${A.T}::uuid,'request',api._open_item_allocation_request(${admin.json(ur)}::jsonb),'equal_use_no',1)) h`)[0].h;
  await F.approve(A,'payer',USE,{amount:'500',currency:'XTS',digest:dg});let go,free;const gate=new Promise(z=>free=z),started=new Promise(z=>go=z);
  const holder=admin.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended('fin.open_item:'||${A.T}::text||':'||${big}::text,0))`;go();await gate;});await started;const waiting=settle([F.use('payer',A,ur)]);await sleep(700);await reverse(y,600);free();await holder;
  o.late=outs(await waiting);ok(o.late==='23514:allocate_open_item_above_advance','an advance that appears while a use waits is not taken without its lock | '+o.late);ok((await F.use('payer',A,ur)).replayed===false,'the next request uses both advances');
  // payments of crossing bills and uses of advances, mixed: nobody deadlocks
  const bills=[];for(let i=0;i<4;i++)bills.push(await F.payable());const x=await paid([[await F.payable(),600]],{amount:1000});const jobs=[];
  for(let i=0;i<4;i++){const q=await F.payment(BANK,[[bills[i],50],[bills[(i+1)%4],50]].sort(()=>i%2?1:-1),{amount:110});await F.payApproved(q);jobs.push(()=>F.pay('payer',A,q));const u=useReq(bills[i],x.tender,60);await F.useApproved(u);jobs.push(()=>F.use('payer',A,u));}
  jobs.push(()=>reverse(x,600));
  const mix=await settle(jobs.map(f=>f()));o.mix=mix.map(z=>z.e??'OK');ok(mix.every(z=>z.v),'four payments of crossing bills, four uses of one advance and a reversal of its payment at once: all take effect | '+[...new Set(o.mix)]);
});

// ======================================================================== the books at the end
await test('PBC-16',async(o,ok)=>{
  o.books=(await admin`SELECT (SELECT trim_scale(-sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l JOIN pay.bank_account b ON b.ledger_account_id=l.account_id WHERE b.entity_id=${F.EA.E}) bank, (SELECT trim_scale(sum(t.amount))::text FROM pay.tender t JOIN pay.bank_account b ON b.id=t.bank_account_id WHERE b.entity_id=${F.EA.E}) paid,
      (SELECT trim_scale(sum(l.credit_base-l.debit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.AP}) payable, (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.ADV}) advance`)[0];
  const open=(await admin`SELECT l.account_id a, trim_scale(sum(i.original_amount-coalesce(x.n,0)))::text n, bool_or(i.original_amount<coalesce(x.n,0)) bad FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id
      LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) n FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) x ON true WHERE i.entity_id=${F.EA.E} GROUP BY 1`);o.open=open;
  const by=id=>open.find(x=>x.a===id)?.n;ok(o.books.bank===o.books.paid&&Number(o.books.paid)>5000,'what left the bank accounts in the ledger is exactly what was paid');
  ok(o.books.payable===by(ACC.a.AP)&&o.books.advance===by(ACC.a.ADV)&&open.every(x=>!x.bad),'payable account = open bills, advance account = open advances, nothing below zero');
  const [z]=await admin`SELECT (SELECT count(*)::int FROM pay.tender t WHERE NOT EXISTS(SELECT FROM ops.command_receipt c JOIN aud.audit_record a ON a.occurrence_id=c.occurrence_id WHERE c.occurrence_id=t.occurrence_id AND c.action_key=${PAY})) loose,
      (SELECT count(*)::int FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id WHERE j.effect_slot LIKE 'pay.%' GROUP BY j.id, l.site_id HAVING sum(l.debit_base-l.credit_base)<>0 LIMIT 1) crooked`;o.z=z;ok(z.loose===0&&!z.crooked,'every payment has its command receipt and audit row, and every journal balances in its shop');
});

notRun('PBC-17','Not built in r1: taking a used advance back (C-263; what a payment paid of a bill is taken back by migration 231); refund of an advance; a payment without a bill; money that comes in; another currency; another ledger account for a bank account, or closing one; an advance used in another shop; matching with a bank statement; the document of the approval on the reviewer\'s screen; real bank documents.',
  ['ReverseTenderAllocation (C-263)','C-027 refund (B06)','receivables (B05)','the FX rate rule','the transfer rule between shops (H-21.2 (a))','C-266/C-267 bank statement','K-156 document of a money approval','Operational Activation']);

await finish('b04_pbc_postgres');
