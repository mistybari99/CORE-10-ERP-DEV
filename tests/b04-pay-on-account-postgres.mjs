// K-162 (2), (3) (lane L2, C10-PURCHASE), migration 155: a supplier payment on account to a named shop (C-261 with site_id and no bill), and who may approve a payment
// (C-261, C-202). PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. Orders, receipts, bills, bank accounts, documents and
// payments are made by their public commands (tests/lib-b04.mjs says what is not); the rest of C-261 and C-202 is in tests/b04-pay-bank-command-postgres.mjs.
//   POA-01 structure   POA-02 the worked payment on account   POA-03 one key   POA-04 refusals   POA-05 the shop is approved too   POA-06 the bill takes it later
//   POA-07 who may approve a payment   POA-08 who may approve a use   POA-09 below the command   POA-10 at the same time   POA-11 the books at the end   POA-12 NOT_RUN
// Usage: node tests/b04-pay-on-account-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,fmt,one,AUTH,ROUTE_MEMBERS,purchaseWorld,iso,sleep} from './lib-b04.mjs';

const H=await harness('b04poa',['buyer','shop','clerk','chief','payer','setter','third','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const PAY='RecordManualBankTender',USE='AllocateOpenItem',BANKACT='RegisterBankAccount',DOC='RegisterBankPaymentEvidence',MATCH='MatchSupplierInvoice';
const NO='C1E01:enforcement_held:APPROVAL_INVALID',SAME='23514:payment_same_person [approval]',BACK='23514:payment_same_person [approval of the payment]';
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','clerk','chief','payer','setter','third'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{await H.routePolicy(o.a,'AuthorizePurchase');const pay=await H.routePolicy(o.a,PAY),use=await H.routePolicy(o.a,USE);await H.routePolicy(o.b,'AuthorizePurchase');return {pay,use};}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,SWEET,STORE,EA,EA2}=F;
for(const e of [EA,EA2]){await F.grantAt(A,'setter',BANKACT,e.L);for(const p of ['payer','rev1','rev2'])for(const a of [DOC,'OpenEvidenceIntent'])await F.grantAt(A,p,a,e.L);}
for(const p of ['clerk','rev1','rev2'])await F.grantAt(A,p,MATCH,EA.L);for(const p of ['chief','rev2'])await F.grantAt(A,p,'ResolveInvoiceMatch',EA.L);
for(const a of [PAY,USE]){await F.grantAt(A,'payer',a,EA.L);for(const p of ['payer','rev1','rev2','third'])await A.grant(p,a);}
await A.grant('setter',BANKACT);await A.grant('third','ReviewAction');                       // a third reviewer, who has no hand in anything
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
await H.normalMode();await F.open();
const {ACC}=F,led=(E=EA)=>F.account(A.T,E.E,'10-'+uuid().slice(0,6),'ASSET');
const LED=await led(),BANK=(await F.newBank('setter',A,F.bankReq(EA,LED))).result_id;
const onAccount=(amount,s=MAIN,o={})=>F.payment(o.bank??BANK,[],{amount,site_id:s.id,...o}),bal=()=>Promise.all([LED,ACC.a.AP,ACC.a.ADV].map(F.balance));
// approve(req, reviewers) and pay; use the same way
const paid=async(req,reviewers)=>{await F.payApproved(req,{reviewers});const v=await F.pay('payer',A,req);return {v,tender:v.result_id,p:await F.projection(v)};};
const useReq=(open_item_id,tender_id,amount)=>({open_item_id,tender_id,amount:String(amount),currency:'XTS'});

// ======================================================================== structure
await test('POA-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const n of ['record_manual_bank_tender','allocate_open_item']){const c=await fn(`api.${n}(text,uuid,jsonb,text)`);ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,n+': as before: definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const s of ['api._bills_entered_by(uuid,uuid[])','api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[])','api._plan_supplier_payment(uuid,jsonb,jsonb)','api._post_supplier_payment(uuid,uuid,uuid,jsonb,jsonb,jsonb)','api._payment_effects(uuid,uuid,uuid)','api._manual_bank_tender_request(jsonb)','api._manual_bank_tender_plan(uuid,jsonb)']){
    const c=await fn(s);ok(c.owner==='c10_definer'&&c.cfg.includes('pg_catalog')&&!c.app&&!c.reader&&!c.pub,s+': private');}
  // with bills the request, and so the approval, is word for word the one of 148
  const t={bank_account_id:uuid(),party_id:uuid(),amount:'5',currency:'XTS',direction:'OUTFLOW',actual_at:iso(-50),external_ref:'T-1',evidence_id:uuid()},item=uuid();
  const r=o.request=(await admin`SELECT api._manual_bank_tender_request(${admin.json({...t,allocations:[{open_item_id:item,amount:'5'}]})}::jsonb) r`)[0].r;ok(Object.keys(r).sort().join()==='allocations,tender','a request with bills has no member it did not have before');
  const z=(await admin`SELECT api._manual_bank_tender_request(${admin.json({...t,allocations:[],site_id:item.toUpperCase()})}::jsonb) r`)[0].r;ok(z.site_id===item&&z.allocations.length===0&&!('site_id' in z.tender),'on account: the shop stands beside the payment, spelled one way');
});

// ======================================================================== the worked payment
let W1;
await test('POA-02',async(o,ok)=>{
  const b0=await bal(),req=await onAccount(500),k=key('pay'),plan=o.plan=await F.payApproved(req);
  ok(plan.amount==='500'&&plan.totals.allocated==='0'&&plan.totals.unallocated==='500'&&plan.allocations.length===0&&plan.basis.site_id===MAIN.id&&plan.basis.business_id===F.BAKERY.id&&plan.basis.advance_account_id===ACC.a.ADV,'the plan: 500 at the main shop, all of it the supplier\'s advance');
  ok(plan.document_by===P.payer&&plan.bills_entered_by.length===0,'the plan names who registered the document, and no bill\'s clerk');
  let v;const x=await nw(async()=>{v=await F.pay('payer',A,req,k);});o.changed=x.changed;W1={req,k,v};
  ok(x.out==='OK'&&same(writes(x.changed),{'pay.tender':1,'fin.open_item':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1}),'one tender, one advance, one journal, one approval spent, one receipt, occurrence and audit row | '+x.out);
  const b1=await bal();ok(Number(b1[0])-Number(b0[0])===-500&&b1[1]===b0[1]&&Number(b1[2])-Number(b0[2])===500,'the bank falls by 500, the advance account rises by 500, the payable does not move');
  const p=o.projection=await F.projection(v);W1.p=p;ok(p.tender_id===v.result_id&&p.site_id===MAIN.id&&Array.isArray(p.allocations)&&p.allocations.length===0&&p.advance.amount==='500','the stored result: the tender, the shop, no bill, the advance');
  const pos=await F.position(A,p.advance.open_item_id);ok(pos.side==='RECEIVABLE'&&pos.party_id===F.MILL&&pos.site_id===MAIN.id&&pos.outstanding==='500','the supplier owes 500 to the main shop');
  const j=o.lines=await admin`SELECT l.account_id a, trim_scale(l.debit_base)::text d, trim_scale(l.credit_base)::text c, l.site_id=${MAIN.id} s, j.posted_at=t.actual_at dated FROM pay.tender t JOIN fin.journal j ON j.occurrence_id=t.occurrence_id JOIN fin.journal_line l ON l.journal_id=j.id WHERE t.id=${v.result_id} ORDER BY l.debit_base DESC`;
  ok(j.length===2&&j[0].a===ACC.a.ADV&&j[0].d==='500'&&j[1].a===LED&&j[1].c==='500'&&j.every(l=>l.s&&l.dated),'Dr advance 500, Cr bank 500, both at the main shop, dated when the bank paid');
});
await test('POA-03',async(o,ok)=>{
  const {req,k,v}=W1;let z;const again=await nw(async()=>{z=await F.pay('payer',A,{...req,site_id:req.site_id.toUpperCase(),amount:'500.0'},k);});
  ok(again.out==='OK'&&z.replayed&&z.result_id===v.result_id&&empty(writes(again.changed)),'the same key and payment, spelled otherwise: the stored answer');
  await refused(o,ok,'the same key, another shop',()=>F.pay('payer',A,{...req,site_id:BRANCH.id},k),'23505:idempotency_key_reused_with_different_payload');
  await refused(o,ok,'the same bank payment for another shop under a new key',()=>F.pay('payer',A,{...req,site_id:BRANCH.id}),'23505:supplier_payment_duplicate_reference');
});

// ======================================================================== refusals
await test('POA-04',async(o,ok)=>{
  const req=await onAccount(90),bill=await F.payable(),L='23514:supplier_payment_request_invalid [site_id]';
  const r=async(l,over,want,doc=false)=>{const q={...req,...over};for(const k of Object.keys(q))if(q[k]===undefined)delete q[k];if(doc)q.evidence_id=await F.advice(q,{E:doc===true?EA:doc});const x=await nw(()=>F.pay('payer',A,q)),s=await why(()=>F.pay('payer',A,q));o[l]=s;ok(s.startsWith(want)&&empty(writes(x.changed)),l+': '+want+' | '+s);};
  await r('neither a bill nor a shop',{site_id:undefined},'55000:HELD: PAYMENT_WITHOUT_BILL_HELD: a payment that names neither a bill nor a shop');
  await r('a bill and a shop',{allocations:[{open_item_id:bill,amount:'90'}]},L);await r('a shop that is no id',{site_id:'main'},L);await r('an empty shop',{site_id:null},L);
  await r('money that comes in',{direction:'INFLOW'},'55000:HELD: PAYMENT_INFLOW_HELD');
  await r('an unknown shop',{site_id:uuid()},'23503:supplier_payment_site_unknown');await r('a shop of another legal entity',{site_id:STORE.id},'23503:supplier_payment_site_unknown');await r('another tenant\'s shop',{site_id:F.SB.id},'23503:supplier_payment_site_unknown');
  await r('paid before the shop existed',{actual_at:iso(-3_600_000)},'23503:supplier_payment_site_unknown',true);
  await r('an unknown receiver',{party_id:uuid()},'23503:supplier_payment_party_unknown');await r('another tenant\'s supplier',{party_id:F.SUPB},'23503:supplier_payment_party_unknown');
  const customer=(await as('setter',tx=>tx`SELECT * FROM api.register_party(${S('setter')},${A.T}::uuid,${tx.json({party_name:'Synthetic customer',party_kind:'ORGANIZATION',roles:[{scope_id:A.R,role_key:'customer'}]})},${key('party')})`))[0].party_id;
  await r('a receiver who is no supplier',{party_id:customer},'23514:supplier_payment_party_not_a_supplier');
  const asReplica=(f)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);});
  const [role]=await admin`SELECT * FROM mdm.party_role WHERE party_id=${F.MILL} AND role_key='supplier'`,to=(v,from=new Date(Date.now()-3_600_000))=>asReplica(tx=>tx`UPDATE mdm.party_role SET valid_from=${from}, valid_to=${v} WHERE id=${role.id}`);
  const left=await onAccount(5);await sleep(60);await to(new Date());await sleep(60);try{const gone=await onAccount(5);
    o.gone=await why(()=>F.payPlan(A,gone));ok(o.gone.startsWith('23514:supplier_payment_party_not_a_supplier'),'a supplier whose role had ended when the bank paid | '+o.gone);o.left=await why(()=>F.payPlan(A,left));ok(o.left==='OK','one who left after the bank paid: the payment can still be recorded | '+o.left);}finally{await to(role.valid_to,role.valid_from);}
  // a shop that was closed, and one that is paused (written directly: the closing itself is not under test here)
  const ev=uuid(),life=(kind,at)=>asReplica(tx=>tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,review_id,reconciliation_ids,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
    VALUES (${ev},${A.T},${SWEET.id},1,${kind},${at},'synthetic',${kind==='PAUSE'?uuid():null},${kind==='PAUSE'?null:uuid()},${kind==='PAUSE'?null:[uuid()]}::uuid[],${P.owner},${uuid()},${at},${key('life')},${'0'.repeat(64)})`),undo=()=>asReplica(tx=>tx`DELETE FROM org.site_lifecycle WHERE id=${ev}`);
  const before=await onAccount(5,SWEET);await life('CLOSE',iso());await sleep(80);try{await r('a shop that is closed',{site_id:SWEET.id,actual_at:iso(-10)},'23514:supplier_payment_site_closed',true);
    o.before=await why(()=>F.payPlan(A,before));ok(o.before==='OK','paid while the shop was still open: taken | '+o.before);}finally{await undo();}
  await life('PAUSE',iso(-10_000));try{const q=await onAccount(5,SWEET);o.paused=await why(()=>F.payPlan(A,q));ok(o.paused==='OK','a paused shop: taken | '+o.paused);}finally{await undo();}
  await r('seven decimal places',{amount:'90.0000001'},'23514:supplier_payment_amount_not_enforceable',true);await r('another person\'s right',{bank_account_id:uuid()},AUTH);
  await refused(o,ok,'no approval',()=>F.pay('payer',A,req),NO);ok((await paid(req)).p.advance.amount==='90','the sound payment is recorded');
});
await test('POA-05',async(o,ok)=>{
  const req=await onAccount(70),p1=await F.payApproved(req),p2=await F.payPlan(A,{...req,site_id:BRANCH.id});ok(p1.effect_digest!==p2.effect_digest&&p1.amount===p2.amount,'the same payment at another shop is another thing to approve');
  await refused(o,ok,'approved for one shop, recorded for another',()=>F.pay('payer',A,{...req,site_id:BRANCH.id}),NO);
  const id=await F.approve(A,'payer',PAY,{amount:p2.amount,currency:p2.currency,digest:p2.effect_digest},['rev1']);ok(Boolean(id),'(one of two votes for the branch)');await refused(o,ok,'one of two reviewers',()=>F.pay('payer',A,{...req,site_id:BRANCH.id}),NO);
  const v=await F.projection(await F.pay('payer',A,req));ok(v.site_id===MAIN.id,'the approved shop gets it');
});

// ======================================================================== the bill takes it later
await test('POA-06',async(o,ok)=>{
  const early=await paid(await onAccount(700));await sleep(20);const bill=await F.payable(),b0=await bal();          // the bank paid first, the bill of 600 came afterwards
  const late=await F.payment(BANK,[[bill,600]],{actual_at:early.p.actual_at});o.late=await why(()=>F.payPlan(A,late));ok(o.late.startsWith('55000:HELD: PAYMENT_BEFORE_BILL_HELD'),'the same money as a payment of that bill stays refused | '+o.late);
  const u=useReq(bill,early.tender,600),plan=o.plan=await F.useApproved(u);ok(plan.uses.length===1&&plan.uses[0].advance_open_item_id===early.p.advance.open_item_id&&plan.bill_outstanding_after==='0','the plan: 600 of the advance');
  await F.use('payer',A,u);const b1=await bal();ok(b1[0]===b0[0]&&Number(b1[1])-Number(b0[1])===600&&Number(b1[2])-Number(b0[2])===-600,'the bank does not move; payable and advance fall by 600');
  ok((await F.position(A,bill)).state==='CLEARED'&&(await F.position(A,early.p.advance.open_item_id)).outstanding==='100','the bill is paid, 100 is left with the supplier');
  const branch=await F.payable({s:BRANCH});await refused(o,ok,'the rest for a bill of another shop',()=>F.use('payer',A,useReq(branch,early.tender,100)),'55000:HELD: ADVANCE_OTHER_SHOP_HELD');
  await refused(o,ok,'more than is left',()=>F.use('payer',A,useReq(bill,early.tender,1)),'23514:allocate_open_item_above_bill');
});

// ======================================================================== who may approve
const similar=async(a,b,who)=>{const x=await F.delivered(),y=await F.delivered(),first=await F.match('clerk',A,x.bill({invoice_number:a})),held=await F.match(who,A,y.bill({invoice_number:b}));return [first.result_id,held.result_id];};
const release=async(who,held,others)=>as(who,tx=>tx`SELECT * FROM api.resolve_invoice_match(${S(who)},${A.T}::uuid,${tx.json({match_id:held,decision:'RELEASE',reason:'Synthetic: another bill',other_bill_ids:others})},${key('res')})`.then(one));
await test('POA-07',async(o,ok)=>{
  const t=async(label,req,reviewers,want)=>{await F.payApproved(req,{reviewers});const x=await nw(()=>F.pay('payer',A,req)),s=x.out==='OK'?'OK':await why(()=>F.pay('payer',A,req));o[label]=s;ok(s===want&&(want==='OK'||empty(writes(x.changed))),label+': '+want+' | '+s);};
  const mine=await F.payable({},'rev1'),plan=await F.payPlan(A,await F.payment(BANK,[[mine,1]]));ok(plan.bills_entered_by.join()===P.rev1,'the plan names who entered the bill');
  const two=await F.payPlan(A,await F.payment(BANK,[[mine,1],[await F.payable(),1]]));ok(two.bills_entered_by.length===2&&two.bills_entered_by.includes(P.rev1),'and of several bills everyone');
  await t('approved first by the one who entered the bill',await F.payment(BANK,[[mine,100]]),['rev1','third'],SAME);
  await t('approved last by the one who entered the bill',await F.payment(BANK,[[mine,101]]),['third','rev1'],SAME);
  await t('one of two bills entered by an approver',await F.payment(BANK,[[await F.payable(),10],[mine,10]]),['rev2','rev1'],SAME);
  await t('the same bill, approved by two others',await F.payment(BANK,[[mine,102]]),['rev2','third'],'OK');
  await t('approved by the one who registered the bank\'s document',{...await F.payment(BANK,[[await F.payable(),50]],{who:'rev2'})},['rev1','rev2'],SAME);
  await t('on account, approved by the one who registered the document',await onAccount(51,MAIN,{who:'rev2'}),['rev2','rev1'],SAME);
  await t('on account, the document registered by somebody else, approved by two others',await onAccount(52,MAIN,{who:'rev2'}),['rev1','third'],'OK');
  // a sound approval is found, whatever came after it
  const both=await F.payment(BANK,[[mine,103]]);await F.payApproved(both,{reviewers:['rev2','third']});await sleep(5);await t('a sound approval, and a later one with the clerk\'s vote',both,['rev1','rev2'],'OK');
  // a held bill: who entered it counts, who released it does not
  const [f1,h1]=await similar('OA-1-21','OA-12-1','rev1'),r1=await F.projection(await release('chief',h1,[f1])),i1=r1.open_item_ids[0];
  await t('a released bill, approved by the one who entered it',await F.payment(BANK,[[i1,11]]),['rev1','rev2'],SAME);await t('the same bill, approved by two others',await F.payment(BANK,[[i1,12]]),['rev2','third'],'OK');
  const [f2,h2]=await similar('OA-3-41','OA-34-1','clerk'),r2=await F.projection(await release('rev2',h2,[f2]));await t('a released bill, approved by the one who released it',await F.payment(BANK,[[r2.open_item_ids[0],13]]),['rev1','rev2'],'OK');
  // none at all is still another answer than a spoiled one, and one's own vote never counted
  const none=await F.payment(BANK,[[mine,15]]);await refused(o,ok,'no approval',()=>F.pay('payer',A,none),NO);
  await F.grantAt(A,'third',PAY,EA.L);const own=await F.payment(BANK,[[mine,14]]);await F.payApproved(own,{reviewers:['rev2','third']});await refused(o,ok,'recorded by one who approved it',()=>F.pay('third',A,own),NO);ok((await F.pay('payer',A,own)).replayed===false,'and by the one who asked: recorded');
});
await test('POA-08',async(o,ok)=>{
  const {tender}=await paid(await onAccount(900),['rev1','rev2']),t2=await paid(await onAccount(900,MAIN,{who:'rev2'}),['rev1','third']),mine=await F.payable({},'rev1'),clerks=await F.payable();
  const t=async(label,q,reviewers,want)=>{await F.useApproved(q,{reviewers});const x=await nw(()=>F.use('payer',A,q)),s=x.out==='OK'?'OK':await why(()=>F.use('payer',A,q));o[label]=s;ok(s===want&&(want==='OK'||empty(writes(x.changed))),label+': '+want+' | '+s);};
  await t('a payment that the one who entered the bill approved, whoever approves its use',useReq(mine,tender,11),['rev2','third'],BACK);
  const clean=(await paid(await onAccount(100),['rev2','third'])).tender;await t('a payment without that vote, its use approved by the one who entered the bill',useReq(mine,clean,10),['rev1','rev2'],SAME);await t('approved by two others',useReq(mine,clean,11),['rev2','third'],'OK');
  // the rest of a payment whose bill was somebody else's; and a bill entered after its payment was approved
  const rest=await paid(await F.payment(BANK,[[clerks,1]],{amount:'201'}),['rev1','rev2']);await t('the rest of a payment',useReq(mine,rest.tender,12),['rev2','third'],BACK);await t('for the bill of somebody else',useReq(clerks,rest.tender,12),['rev2','third'],'OK');
  const after=await F.payable({},'rev1');await t('a bill entered after the payment, by one who approved it',useReq(after,tender,15),['rev2','third'],BACK);
  await t('a use approved by the one who registered the document of the payment',useReq(clerks,t2.tender,12),['rev2','rev1'],SAME);await t('the same payment, approved by two others',useReq(clerks,t2.tender,13),['rev1','third'],'OK');
  await refused(o,ok,'no approval',()=>F.use('payer',A,useReq(clerks,tender,14)),NO);
});

// ======================================================================== below the command
await test('POA-09',async(o,ok)=>{
  const req=await onAccount(33),{site_id,allocations,...tender}=req,POL=worlds.extra.pay.policyVersionId,basis={bank_ledger_account_id:LED,advance_account_id:ACC.a.ADV,business_id:F.BAKERY.id,site_id:MAIN.id};
  const plan=o.plan=(await admin`SELECT api._plan_supplier_payment(${A.T}::uuid,${admin.json(tender)}::jsonb,'[]'::jsonb) r`)[0].r;ok(plan.allocations.length===0&&Array.isArray(plan.per_site)&&plan.per_site.length===0&&plan.totals.allocated==='0'&&/^[0-9a-f]{64}$/.test(plan.payload_hash),'the plan of no bill has empty lists, zero and a hash, never NULL');
  const occ=async()=>{const O=uuid();await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;return O;};
  const post=async(O,b)=>(await admin`SELECT api._post_supplier_payment(${A.T}::uuid,${O}::uuid,${POL}::uuid,${admin.json(tender)}::jsonb,'[]'::jsonb,${admin.json(b)}::jsonb) r`)[0].r,O1=await occ();
  o.bare=await why(()=>post(O1,{bank_ledger_account_id:LED}));ok(o.bare.startsWith('23514:supplier_payment_basis_mismatch'),'the writer takes no payment without a bill and without a shop | '+o.bare);
  o.scope=await why(()=>post(O1,{...basis,site_id:SWEET.id}));ok(o.scope.startsWith('23514:supplier_payment_scope_mismatch'),'nor a shop of another business | '+o.scope);
  const v=await post(O1,basis),again=await nw(()=>post(O1,basis)),z=await post(O1,basis);ok(z.replayed&&!v.replayed&&JSON.stringify(z.totals)===JSON.stringify(v.totals)&&z.totals.unallocated==='33'&&z.advance.open_item_id===v.advance.open_item_id&&z.allocations.length===0&&v.allocations.length===0&&empty(again.changed),'the same posting again: the stored result, nothing written');
  const [{tender_id:bare}]=await admin`SELECT id tender_id FROM pay.tender WHERE occurrence_id=${O1}`,u=useReq(await F.payable(),bare,5);await F.useApproved(u);o.unknown=await why(()=>F.use('payer',A,u));ok(o.unknown===BACK,'a payment whose approval is not on record pays no bill: not known is not nobody | '+o.unknown);
  o.other=await why(()=>post(O1,{...basis,site_id:BRANCH.id}));ok(o.other.startsWith('23505:supplier_payment_effect_conflict'),'the same occurrence for another shop | '+o.other);
  o.none=(await admin`SELECT api._bills_entered_by(${A.T}::uuid,'{}'::uuid[]) a, api._bills_entered_by(${A.T}::uuid,ARRAY[${uuid()}::uuid]) b`)[0];ok(o.none.a.length===0&&o.none.b.length===0,'no bill, or an unknown one: nobody');
});

// ======================================================================== at the same time
await test('POA-10',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)}))));
  const c=await onAccount(120);await F.payApproved(c);const k=key('same'),r=await settle([1,2,3].map(()=>F.pay('payer',A,c,k)));o.key=r.map(x=>x.e??x.v.replayed);ok(r.every(x=>x.v)&&new Set(r.map(x=>x.v.result_id)).size===1,'one key sent three times: one payment | '+o.key);
  const d=await onAccount(130);await F.payApproved(d);const z=await settle([F.pay('payer',A,d),F.pay('payer',A,d)]);o.twice=z.map(x=>x.e??'OK').sort();ok(o.twice.filter(x=>x==='OK').length===1,'one bank payment under two keys: one counts | '+o.twice);
  const many=[];for(let i=0;i<4;i++){const q=await onAccount(10+i,i%2?BRANCH:MAIN);await F.payApproved(q);many.push(q);const b=await F.payment(BANK,[[await F.payable(),20+i]]);await F.payApproved(b);many.push(b);}
  const m=await settle(many.map(q=>F.pay('payer',A,q)));o.mix=[...new Set(m.map(x=>x.e??'OK'))];ok(o.mix.join()==='OK','four payments on account and four of bills at once: all take effect | '+o.mix);
});

// ======================================================================== the books at the end
await test('POA-11',async(o,ok)=>{
  o.books=(await admin`SELECT (SELECT trim_scale(-sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${LED}) bank, (SELECT trim_scale(sum(t.amount))::text FROM pay.tender t WHERE t.bank_account_id=${BANK}) paid,
      (SELECT trim_scale(sum(l.credit_base-l.debit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.AP}) payable, (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.a.ADV}) advance`)[0];
  const open=o.open=await admin`SELECT l.account_id a, trim_scale(sum(i.original_amount-coalesce(x.n,0)))::text n, bool_or(i.original_amount<coalesce(x.n,0)) bad FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id
      LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) n FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) x ON true WHERE i.entity_id=${EA.E} GROUP BY 1`,by=id=>open.find(x=>x.a===id)?.n;
  ok(o.books.bank===o.books.paid&&Number(o.books.paid)>2000,'what left the bank in the ledger is exactly what was paid');ok(o.books.payable===by(ACC.a.AP)&&o.books.advance===by(ACC.a.ADV)&&open.every(x=>!x.bad),'payable account = open bills, advance account = open advances, nothing below zero');
  const [z]=await admin`SELECT count(*)::int n FROM (SELECT j.id FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id GROUP BY j.id, l.site_id HAVING sum(l.debit_base-l.credit_base)<>0) x`;ok(z.n===0,'every journal balances in its shop');
});

notRun('POA-12','Not built: a cash payment on account from a drawer; one payment on account for several shops; an advance used in another shop; a refund of an advance; a screen that shows who may not approve; real bank documents.',
  ['a ruling on cash advances','H-21.2 (a) transfers between shops','C-027 refund (B06)','lane L3 screens','Operational Activation']);
await finish('b04_poa_postgres');
