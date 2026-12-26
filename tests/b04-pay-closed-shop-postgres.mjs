// K-182 (3) and K-185 (7) (lane L2, C10-PURCHASE), migration 200: a site is not closed while a cash difference there is not posted, and an expense of a shop that has closed is taken back
// with the right at its legal entity. PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain.
// The running drawer is in tests/b04-pay-drawer-rules-postgres.mjs, the rest of C-324 in tests/b04-pay-expense-back-postgres.mjs.
//   PCL-01 structure   PCL-02 a difference stops the closing until it is posted   PCL-03 which counts are meant   PCL-04 a paused business   PCL-05 at the same time
//   PCL-06 an expense of a closed shop   PCL-07 whose right counts   PCL-08 a shop with two scopes   PCL-09 what a drawer paid   PCL-10 asked again after the closing
//   PCL-11 the books at the end   PCL-12 NOT_RUN
// Usage: node tests/b04-pay-closed-shop-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,fmt,one,ROUTE_MEMBERS,purchaseWorld,iso,sha,sleep} from './lib-b04.mjs';

const H=await harness('b04pcl',['karim','salma','boss','setter','buyer','shop','head','branch','elder','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const SHIFT='ManageCashShift',EXP='RecordOperatingExpense',BACK='ReverseOperatingExpense',DOC='RegisterExpenseEvidence',HELD='42501:authority held',R='23514:site_cash_difference_unposted';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','salma','boss','setter','buyer','shop','head','branch','elder'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{for(const a of [SHIFT,EXP,BACK])await H.routePolicy(o.a,a);}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,EA,EA2}=F;
const X=[];for(let i=0;i<8;i++)X.push(await F.site(A,'owner',F.BAKERY));                         // shops to close
for(const s of [MAIN,...X])for(const p of ['karim','salma','boss','rev1'])for(const a of [SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent',EXP,DOC])await F.grantAt(A,p,a,s.scope);
for(const s of [MAIN,...X])for(const p of ['boss','branch'])await F.grantAt(A,p,BACK,s.scope);
for(const p of ['boss','karim','rev1','rev2'])for(const a of [SHIFT,EXP,BACK])await A.grant(p,a);for(const p of ['head','branch','elder'])await A.grant(p,BACK);
await F.grantAt(A,'head',BACK,EA.L);await F.grantAt(A,'boss',BACK,EA.L);await F.grantAt(A,'elder',BACK,EA2.L);   // elder: the right at another legal entity
await A.grant('boss','ReviewAction');await A.grant('owner','CloseSite');await A.grant('owner','PauseSite');
const pays=['boss','rev1','rev2'];for(const p of pays)await F.grantAt(A,p,'RegisterBankPaymentEvidence',EA.L);
await F.grantAt(A,'boss','OpenEvidenceIntent',EA.L);await F.grantAt(A,'setter','RegisterBankAccount',EA.L);await A.grant('setter','RegisterBankAccount');await A.grant('owner','TransitionBusinessLifecycle');
const refused=async(o,ok,label,f,want)=>{const x=await nw(()=>f()),d=await why(f);o[label]=d;ok(d===want&&empty(writes(x.changed)),label+': '+want+' | '+d);};
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();
const act=async(who,action,custodian,counted,s,over={})=>{const r={site_id:s.id,custodian_id:P[custodian],action,actual_at:at(),currency:'XTS',...over,...(counted===undefined?{}:{counted_amount:String(counted)})};return F.shift(who,A,{...r,evidence_id:await F.sheet(who,SHIFT,r,{s})});};
const ofOpen=async id=>{const [c]=await admin`SELECT site_id, custodian_id, evidence_id, api._w4_instant(opened_at) at FROM pay.cash_shift WHERE id=${id}`;return {site_id:c.site_id,custodian_id:c.custodian_id,action:'POST_DIFFERENCE',actual_at:c.at,currency:'XTS',evidence_id:c.evidence_id,cash_shift_id:id};};
const ofClose=async id=>{const q=await ofOpen(id),[c]=await admin`SELECT evidence_id, api._w4_instant(actual_at) at FROM pay.cash_shift_event WHERE shift_id=${id} AND kind='CLOSE'`;return {...q,actual_at:c.at,evidence_id:c.evidence_id};};
const ready=async q=>{const p=await F.diffPlan(A,q);await F.approve(A,'boss',SHIFT,{amount:p.amount,currency:p.currency,digest:p.effect_digest});return q;},post=async q=>F.shift('boss',A,await ready(q));
const live=()=>new Date(Date.now()-40).toISOString(),old=new Date(Date.now()-3_600_000);
const REVIEW=await H.seedEvidence(A.T,A.R,old,{key:'pcl-review',body:'{"review":true}'}),RECON=await H.seedEvidence(A.T,A.R,old,{key:'pcl-recon',body:'{"recon":true}'});
const closeSite=async s=>{const [{v}]=await admin`SELECT coalesce(max(seq),0)::int v FROM org.site_lifecycle WHERE site_id=${s.id}`;return as('owner',tx=>tx`SELECT * FROM api.command_close_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${s.id}::uuid,${live()}::timestamptz,'Synthetic lease ended',${REVIEW.artifact}::uuid,${[RECON.artifact]}::uuid[],${v}::integer,${key('close')})`.then(one));};
const siteState=async s=>(await admin`SELECT org.site_state(${A.T}::uuid,${s.id}::uuid,clock_timestamp()) s`)[0].s;
// an expense of a shop, recorded with its voucher and its two approvals
const ACC={},spent=async(paid_from,amount,s,over={})=>{const r={site_id:s.id,expense_account_id:ACC.RENT,amount:String(amount),currency:'XTS',actual_at:at(),paid_from,description:'Synthetic electricity bill',...over},t=JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'SYNTHETIC expense voucher (NOT OPERATIONAL)',request:r});
  const i=await as('boss',tx=>tx`SELECT * FROM api.open_evidence_intent(${S('boss')},${A.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'EXPENSE',intent_key:'ex-'+uuid().slice(0,12),target_key:'operating_expense',version_key:'k139-r1',target_digest:sha(t),expires_at:iso(3_600_000)})}::jsonb,${key('intent')})`.then(one));
  const v=await as('boss',tx=>tx`SELECT * FROM api.register_evidence_artifact(${S('boss')},${A.T}::uuid,${tx.json({scope_id:s.scope,kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha(t),captured_at:iso(-1000),source_description:'SYNTHETIC expense voucher (NOT OPERATIONAL)',content_base64:Buffer.from(t).toString('base64')})}::jsonb,${key('art')})`.then(one));
  const q={...r,evidence_id:v.artifact_id},p=(await admin`SELECT api._operating_expense_plan(${A.T}::uuid,api._operating_expense_request(${admin.json(q)}::jsonb)) p`)[0].p;await F.approve(A,'boss',EXP,{amount:p.amount,currency:p.currency,digest:p.effect_digest});
  return F.projection(await as('boss',tx=>tx`SELECT * FROM api.record_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('ex')})`.then(one)));};
const of=(e,over={})=>({expense_voucher_id:e.expense_voucher_id,reason:'Synthetic: typed twice',...over});
const agreed=async(who,q)=>{const p=(await admin`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${admin.json(q)}::jsonb)) p`)[0].p;await F.approve(A,who,BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest});return q;};
const back=(who,q,ik=key('bk'),T=A)=>as(who,tx=>tx`SELECT * FROM api.reverse_operating_expense(${S(who)},${T.T}::uuid,${tx.json(q)},${ik})`.then(one));
const scopeOf=async r=>(await admin`SELECT c.scope_id c, (SELECT a.scope_id FROM aud.audit_record a WHERE a.tenant_id=c.tenant_id AND a.occurrence_id=c.occurrence_id) a FROM ops.command_receipt c WHERE c.id=${r.command_receipt_id}`)[0];

// ======================================================================== structure
await test('PCL-01',async(o,ok)=>{
  const [c]=o.fn=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid='api.reverse_operating_expense(text,uuid,jsonb,text)'::regprocedure`;
  ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,'the command keeps its owner and its rights');
  const [g]=o.guard=await admin`SELECT p.prosecdef def, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, (SELECT count(*)::int FROM pg_trigger t WHERE t.tgfoid=p.oid AND t.tgenabled='O') n, p.proowner=(SELECT z.proowner FROM pg_proc z WHERE z.oid='pay.guard_drawer_site_open()'::regprocedure) same FROM pg_proc p WHERE p.oid='pay.guard_site_close_drawers()'::regprocedure`;
  ok(!g.def&&!g.app&&!g.pub&&g.n===1&&g.same,'the guard is private, has the owner of its neighbour and stands in one trigger');
});
await H.normalMode();await F.open();
{const acc=(code,kind)=>F.account(A.T,EA.E,code,kind);Object.assign(ACC,{RENT:await acc('5100','EXPENSE'),OWN:await acc('2300','LIABILITY'),CASH:await acc('1010','ASSET'),OS:await acc('6900','EXPENSE'),LED:await acc('1020','ASSET')});}
for(const [r,a] of [['OWNER_SUSPENSE',ACC.OWN],['CASH_ON_HAND',ACC.CASH],['CASH_OVER_SHORT',ACC.OS]])await F.role('setter',A,EA,r,a);
const BANK=(await F.newBank('setter',A,F.bankReq(EA,ACC.LED))).result_id;

// ======================================================================== a difference stops the closing until it is posted
await test('PCL-02',async(o,ok)=>{
  const s=X[0],a=await act('karim','OPEN','karim',100,s);await act('boss','CLOSE','karim',90,s);await refused(o,ok,'ten too few at the closing count',()=>closeSite(s),R+' [1]');ok(await siteState(s)==='ACTIVE','the shop stays open');
  // the next opening has 85 where 90 was counted, so it waits for a release
  const b=await act('karim','OPEN','karim',85,s);const st=(await admin`SELECT state FROM pay.cash_shift_event WHERE shift_id=${b.result_id} ORDER BY event_no DESC LIMIT 1`)[0]?.state;if(st==='HELD')await act('boss','RELEASE','karim',undefined,s,{cash_shift_id:b.result_id});
  await refused(o,ok,'a running drawer is named first',()=>closeSite(s),'23514:site_cash_drawer_running [1]');await act('boss','CLOSE','karim',86,s);await refused(o,ok,'and an opening count and a second closing count',()=>closeSite(s),R+' [3]');
  await post(await ofOpen(b.result_id));await refused(o,ok,'the opening difference posted',()=>closeSite(s),R+' [2]');await post(await ofClose(b.result_id));await refused(o,ok,'one left',()=>closeSite(s),R+' [1]');
  // a pause does not stop the posting, and does not lift the rule
  await as('owner',tx=>tx`SELECT * FROM api.command_pause_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${s.id}::uuid,'Synthetic pause',${live()}::timestamptz,${REVIEW.artifact}::uuid,${key('pause')})`);ok(await siteState(s)==='PAUSED','(paused)');
  await refused(o,ok,'a paused shop',()=>closeSite(s),R+' [1]');await post(await ofClose(a.result_id));o.closed=await why(()=>closeSite(s));ok(o.closed==='OK'&&await siteState(s)==='CLOSED','all posted: the shop is closed | '+o.closed);
  o.over=await F.balance(ACC.OS);ok(Number(o.over)===10+5-1,'every difference is in the books: 10 + 5 - 1 | '+o.over);
});

// ======================================================================== which counts are meant
await test('PCL-03',async(o,ok)=>{
  const s=X[1];await act('karim','OPEN','karim',50,s);await act('boss','CLOSE','karim','49.99',s);await refused(o,ok,'the smallest difference counts',()=>closeSite(s),R+' [1]');
  const t=X[2];await act('salma','OPEN','salma',20,t);await act('boss','CLOSE','salma',20,t);o.other=await why(()=>closeSite(t));ok(o.other==='OK','a shop whose counts agree is closed, also while another shop has a difference; a first opening has nothing to differ from | '+o.other);
  o.pause=await why(()=>as('owner',tx=>tx`SELECT * FROM api.command_pause_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${s.id}::uuid,'Synthetic pause',${live()}::timestamptz,${REVIEW.artifact}::uuid,${key('pause')})`));ok(o.pause==='OK','a pause is not a closing | '+o.pause);
  // below the command, under another tenant's context
  o.below=await why(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;await tx`INSERT INTO org.site_lifecycle SELECT ${uuid()}::uuid,tenant_id,${s.id}::uuid,2,'CLOSE',clock_timestamp(),reason,disposition_plan_id,review_id,reconciliation_ids,actor_id,authority_decision_id,clock_timestamp(),${key('c')},payload_hash FROM org.site_lifecycle WHERE site_id=${t.id} AND kind='CLOSE'`;}));
  ok(o.below===R+' [1]','whoever writes the closing: refused | '+o.below);
});

// ======================================================================== a paused business
await test('PCL-04',async(o,ok)=>{
  const Z=await F.business(A,EA.E),s=await F.site(A,'owner',Z),t=await F.site(A,'owner',Z);for(const p of ['karim','salma','boss','rev1'])for(const a of [SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,s.scope);
  const turn=async k=>{const [b]=await admin`SELECT version v FROM org.business WHERE id=${Z.id}`;return as('owner',tx=>tx`SELECT * FROM api.transition_business_lifecycle(${S('owner')},${A.T}::uuid,${A.R}::uuid,${Z.id}::uuid,${k},${live()}::timestamptz,'Synthetic',${REVIEW.artifact}::uuid,${[RECON.artifact]}::uuid[],${b.v}::bigint,${key('biz')})`.then(one));};
  const a=await act('salma','OPEN','salma',40,s);await act('boss','CLOSE','salma',38,s);const q=await ready(await ofClose(a.result_id));await turn('PAUSE');
  o.post=await why(()=>F.shift('boss',A,q));ok(o.post.startsWith(HELD),'(nobody can post there while the business is paused) | '+o.post);await refused(o,ok,'the refusal says why',()=>closeSite(s),'23514:site_cash_difference_business_paused [1]');
  o.sister=await why(()=>closeSite(t));ok(o.sister==='OK','a shop of it without a difference is closed | '+o.sister);await turn('RESUME');await refused(o,ok,'resumed',()=>closeSite(s),R+' [1]');await F.shift('boss',A,q);o.closed=await why(()=>closeSite(s));ok(o.closed==='OK','resumed, posted, closed | '+o.closed);
});

// ======================================================================== at the same time
await test('PCL-05',async(o,ok)=>{
  o.race=[];for(const [i,s] of X.slice(3,5).entries()){const a=await act('karim','OPEN','karim',30,s);await act('boss','CLOSE','karim',29,s);const q=await ready(await ofClose(a.result_id)),two=[()=>F.shift('boss',A,q),()=>closeSite(s)];if(i)two.reverse();
    const r=await Promise.all(two.map(f=>why(f)));if(i)r.reverse();const [{n}]=await admin`SELECT count(*)::int n FROM pay.cash_shift_event WHERE shift_id=${a.result_id} AND kind='DIFFERENCE'`,st=await siteState(s);o.race.push([...r,n,st]);
    ok(r[0]==='OK'&&n===1&&(r[1]==='OK'?st==='CLOSED':r[1]===R+' [1]'&&st==='ACTIVE'),'posted and closed at once: posted, and closed only when the closing saw it | '+o.race.at(-1));if(st==='ACTIVE')ok(await why(()=>closeSite(s))==='OK','then it closes');}
  // while a posting is under way the closing waits, and then sees it
  const s=X[6],a=await act('karim','OPEN','karim',30,s);await act('boss','CLOSE','karim',28,s);const q=await ready(await ofClose(a.result_id));let go,free;const gate=new Promise(z=>free=z),started=new Promise(z=>go=z);
  const posting=as('boss',async tx=>{await tx`SELECT * FROM api.manage_cash_shift(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('hold')})`;go();await gate;});await Promise.race([started,posting]);let done=false;const c=why(()=>closeSite(s)).finally(()=>done=true);await sleep(500);o.waits=!done;free();await posting;o.after=await c;
  ok(o.waits&&o.after==='OK','the closing waits for the posting and goes through | '+[o.waits,o.after]);
  // the other way round: whoever takes an expense back while the shop closes, with the right at both places, is not turned away
  const v=X[7],e=await spent('OWNER',11,v),bq=await agreed('boss',of(e));let go2,free2;const gate2=new Promise(z=>free2=z),started2=new Promise(z=>go2=z);
  const closing=as('owner',async tx=>{await tx`SELECT * FROM api.command_close_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${v.id}::uuid,${live()}::timestamptz,'Synthetic lease ended',${REVIEW.artifact}::uuid,${[RECON.artifact]}::uuid[],0,${key('close')})`;go2();await gate2;});await Promise.race([started2,closing]);
  let done2=false;const b=why(()=>back('boss',bq)).finally(()=>done2=true);await sleep(500);o.waits2=!done2;free2();await closing;o.back=await b;ok(o.waits2&&o.back==='OK','an expense taken back waits for the closing and goes through | '+[o.waits2,o.back]);
});

// ======================================================================== an expense of a closed shop
const E={},SHUT=X[5];
await test('PCL-06',async(o,ok)=>{
  for(const [k,f,n,v] of [['own','OWNER',40],['bill','PAYABLE',60,{party_id:F.TRADER}],['own2','OWNER',41],['own3','OWNER',42],['own4','OWNER',44],['own5','OWNER',45],['done','OWNER',43]])E[k]=await spent(f,n,SHUT,v);
  await act('karim','OPEN','karim',100,SHUT);E.cash=await spent('CASH',7,SHUT,{custodian_id:P.karim});await act('boss','CLOSE','karim',93,SHUT);
  await refused(o,ok,'while the shop is open the right at the legal entity is not enough',()=>back('head',of(E.own)),HELD);
  E.key=key('done');E.first=await back('boss',await agreed('boss',of(E.done)),E.key);ok((await scopeOf(E.first)).c===SHUT.scope,'(taken back while it was open: under the shop)');
  {const f={bank_account_id:BANK,external_ref:'EXB-1',actual_at:iso(-50)};E.bank=await spent('BANK',70,SHUT,{...f,bank_evidence_id:await F.advice({...f,amount:'70',currency:'XTS'},{who:'boss'})});}
  ok(await why(async()=>back('branch',await agreed('branch',of(E.own4))))==='OK','(the right at the shop works while it is open)');await agreed('branch',of(E.own3));ok(await why(()=>closeSite(SHUT))==='OK'&&await siteState(SHUT)==='CLOSED','(the shop is closed)');
  const rent=Number(await F.balance(ACC.RENT)),x=await nw(async()=>back('head',await agreed('head',of(E.own)))),r=x.value??x.result;o.own=x.out;ok(x.out==='OK'&&rent-Number(await F.balance(ACC.RENT))===40,'the owner\'s pocket: taken back with the right at the legal entity | '+x.out);
  const [z]=await admin`SELECT command_receipt_id FROM (SELECT c.id AS command_receipt_id FROM ops.command_receipt c JOIN fin.expense_reversal v ON v.occurrence_id=c.occurrence_id WHERE v.expense_voucher_id=${E.own.expense_voucher_id}) q`,sc=await scopeOf(z);ok(sc.c===EA.L&&sc.a===EA.L,'receipt and audit row name the legal entity\'s scope');
  await back('head',await agreed('head',of(E.bill)));ok((await F.position(A,E.bill.open_item_id)).state==='TAKEN_BACK','what was owed is owed no more');
  o.bank=await why(()=>back('head',of(E.bank)));ok(o.bank==='23514:expense_reversal_request_invalid [bank_evidence_id]','what the bank paid waits for the bank\'s own document (197) | '+o.bank);
  await refused(o,ok,'twice',()=>back('head',of(E.own)),'23505:expense_reversal_already');
});

// ======================================================================== whose right counts
await test('PCL-07',async(o,ok)=>{
  await refused(o,ok,'the right at the closed shop, with an approval from before',()=>back('branch',of(E.own3)),HELD);await refused(o,ok,'the right at another legal entity',()=>back('elder',of(E.own2)),HELD);
  await refused(o,ok,'an expense that does not exist',()=>back('head',{...of(E.own2),expense_voucher_id:uuid()}),HELD);await refused(o,ok,'no approval',()=>back('head',of(E.own2)),'C1E01:enforcement_held:APPROVAL_INVALID');
  o.tenant=await why(()=>back('other',of(E.own2),key('bk'),B));ok(o.tenant===HELD,'from another tenant: as if it did not exist | '+o.tenant);
  const m=await spent('OWNER',9,MAIN);await refused(o,ok,'an open shop of the same legal entity',()=>back('head',of(m)),HELD);
  // the recorder of the expense approves: that vote does not count here either
  const p=(await admin`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${admin.json(of(E.own2))}::jsonb)) p`)[0].p;await F.approve(A,'head',BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest},['rev1','boss']);
  await refused(o,ok,'approved by the one who recorded it',()=>back('head',of(E.own2)),'23514:expense_reversal_same_person [approval]');
  await F.grantAt(A,'elder',BACK,EA.L);o.elder=await why(async()=>back('elder',await agreed('elder',of(E.own5))));ok(o.elder==='OK','the same person with the right at this legal entity | '+o.elder);
});

// ======================================================================== a shop with two scopes, one ended and one running (no command makes that; the running one counts)
await test('PCL-08',async(o,ok)=>{
  const s=X[1],e=await spent('OWNER',12,s),k=key('two'),n=uuid(),e0=await spent('OWNER',13,s),r0=await back('boss',await agreed('boss',of(e0)),k);
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE id=${s.scope}`;await tx`INSERT INTO iam.scope_registry SELECT x.* FROM iam.scope_registry r, jsonb_populate_record(NULL::iam.scope_registry,to_jsonb(r)||jsonb_build_object('id',${n}::text,'valid_from',r.valid_to,'valid_to',NULL)) x WHERE r.id=${s.scope}`;});
  for(const p of ['boss','branch'])await F.grantAt(A,p,BACK,n);await agreed('head',of(e));await refused(o,ok,'the shop is open: the right at the legal entity is not enough',()=>back('head',of(e)),HELD);
  const r=await back('boss',of(e0),k);ok(r.replayed&&r.result_id===r0.result_id,'asked again: the stored answer of the earlier scope');o.running=await why(async()=>back('branch',await agreed('branch',of(e))));ok(o.running==='OK','the right at the running scope | '+o.running);
});

// ======================================================================== what a drawer paid
await test('PCL-09',async(o,ok)=>{
  await refused(o,ok,'the money has no drawer to go back into',()=>back('head',of(E.cash,{custodian_id:P.karim})),'23503:expense_reversal_no_shift');
  await act('karim','OPEN','karim',100,MAIN);await refused(o,ok,'nor into a drawer of another shop',()=>back('head',of(E.cash,{custodian_id:P.karim})),'23503:expense_reversal_no_shift');await act('boss','CLOSE','karim',100,MAIN);
});

// ======================================================================== asked again after the closing
await test('PCL-10',async(o,ok)=>{
  const x=await nw(()=>back('boss',of(E.done),E.key)),r=await back('boss',of(E.done),E.key);o.again=x.out;ok(x.out==='OK'&&empty(writes(x.changed))&&r.replayed===true&&r.result_id===E.first.result_id&&r.command_receipt_id===E.first.command_receipt_id,'done while the shop was open, asked again: the stored answer | '+x.out);
  await refused(o,ok,'the same key by another person',()=>back('head',of(E.done),E.key),'23505:idempotency_key_reused_by_another_actor');await refused(o,ok,'the same key for another expense',()=>back('boss',of(E.own2),E.key),'23505:idempotency_key_reused_with_different_payload');
});

// ======================================================================== the books at the end
await test('PCL-11',async(o,ok)=>{
  const [z]=o.end=await admin`SELECT (SELECT trim_scale(sum(debit_base-credit_base))::text FROM fin.journal_line) net, (SELECT count(*)::int FROM org.site_lifecycle l WHERE l.kind='CLOSE') closed,
      (SELECT count(*)::int FROM org.site_lifecycle l JOIN pay.cash_shift s ON s.site_id=l.site_id JOIN pay.cash_shift_event e ON e.shift_id=s.id AND e.kind='CLOSE' WHERE l.kind='CLOSE' AND e.counted_amount<>e.expected_amount AND NOT EXISTS (SELECT FROM pay.cash_shift_event d WHERE d.shift_id=s.id AND d.kind='DIFFERENCE')) loose,
      (SELECT trim_scale(sum(v.amount))::text FROM fin.expense_voucher v WHERE NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.expense_voucher_id=v.id)) stands`;
  ok(z.net==='0'&&z.closed===9&&z.loose===0,'all books balance; no closed shop has a difference outside them');ok(await F.balance(ACC.RENT)===z.stands,'the expense account holds exactly the vouchers that stand | '+z.stands);
});
notRun('PCL-12','Not built in r1: cash of a closed shop that comes back (its drawers are gone); closing a shop while other money matters of it are open (unpaid bills, stock on the shelf); a list of the differences that stop the closing; a list of the expenses of a closed shop for whoever has only the right at the legal entity; the difference of a shop whose scope was replaced.',
  ['a ruling where the cash of a closed shop goes','a card for the money matters of a shop that closes','a screen card of C10-CONNECT','Operational Activation']);

await finish('b04_pcl_postgres');
