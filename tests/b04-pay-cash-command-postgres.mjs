// Card W4 #180 (lane L2, C10-PURCHASE): the public commands of a cashier's drawer (migration 152): C-201 ManageCashShift r1, C-052 RecordCashHandover r1, the count
// sheet on C/301 and C/299, the account role CASH_ON_HAND. PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain.
// The private engine behind them has its own suite (tests/b04-pay-cash-shift-postgres.mjs); the world is that of tests/lib-b04.mjs.
//   PCC-01 structure   PCC-02 no live marker   PCC-03 the cash account   PCC-04 the count sheet   PCC-05 one day at one drawer   PCC-06 one key
//   PCC-07 authority   PCC-08 opening, hold and release   PCC-09 handovers   PCC-10 the second person of a difference   PCC-11 its refusals
//   PCC-12 at the same time   PCC-13 the books at the end   PCC-14 NOT_RUN
//   PCC-15 an approval that ran out, on the default route
// Usage: node tests/b04-pay-cash-command-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep,sha} from './lib-b04.mjs';

const H=await harness('b04pcc',['karim','rahim','salma','boss','setter','buyer','shop','nob','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const ROLES='CASH_ON_HAND,CASH_OVER_SHORT,COST_OF_GOODS,CUSTOMER_ADVANCE,CUSTOMER_RECEIVABLE,GOODS_IN_TRANSIT,GOODS_RECEIVED_NOT_INVOICED,INVENTORY,OPENING_EQUITY,OWNER_SUSPENSE,SALES_DISCOUNT,SALES_REVENUE,STOCK_COUNT_DIFFERENCE,STOCK_WASTE,SUPPLIER_ADVANCE,SUPPLIER_PAYABLE,WORK_IN_PROGRESS';
const SHIFT='ManageCashShift',HAND='RecordCashHandover',DOC='RegisterCashCountEvidence',NO='C1E01:enforcement_held:APPROVAL_INVALID';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','salma','boss','setter','buyer','shop','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({shift:await H.routePolicy(o.a,SHIFT)})});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,EA}=F;
// the place that lib-b04 makes for a shop is its safe here; the first shop has a store room beside it
const STORE=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE org.location SET kind='SAFE' WHERE id IN (${MAIN.loc},${BRANCH.loc})`;
  await tx`INSERT INTO org.location SELECT x.* FROM org.location l, jsonb_populate_record(NULL::org.location,to_jsonb(l)||jsonb_build_object('id',${STORE}::text,'location_code','STORE-1','kind','STORE')) x WHERE l.id=${MAIN.loc}`;});
const AT_SITE=[SHIFT,HAND,DOC,'OpenEvidenceIntent'];
for(const p of ['karim','rahim','salma','boss','rev1'])for(const a of AT_SITE)await F.grantAt(A,p,a,MAIN.scope);
for(const p of ['karim','boss','nob'])for(const a of AT_SITE)await F.grantAt(A,p,a,BRANCH.scope);
for(const a of AT_SITE.slice(0,3))await F.grantAt(B,'other',a,F.SB.scope);
for(const p of ['karim','boss','rev1','rev2'])await A.grant(p,SHIFT);await A.grant('salma',SHIFT);await A.grant('salma','ReviewAction');       // who asks for an approval, and who gives it, needs the right at the root (K-157 (1))
// f: a call, or [who, request] when the request brings its own sheet: that is registered before the count of what was written begins
const refused=async(o,ok,label,f,want)=>{if(Array.isArray(f)){const [who,q]=f;f=()=>(q.evidence_ids?F.handover:F.shift)(who,A,q);}const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing
// a request of C-201 with its own sheet, registered by the person who acts
const req=async(who,action,custodian,counted,{s=MAIN,X=A,sheet={},...over}={})=>{const r={site_id:s.id,custodian_id:P[custodian],action,actual_at:at(),currency:'XTS',...(counted===undefined?{}:{counted_amount:String(counted)}),...over};
  return {...r,evidence_id:await F.sheet(who,SHIFT,{...r,...sheet},{X,s})};};
const act=async(who,action,custodian,counted,o={})=>F.shift(who,o.X??A,await req(who,action,custodian,counted,o));
const give=async(who,from,to,amount,{s=MAIN,X=A,sheet={},...over}={})=>{const r={from_custodian_id:from,to_custodian_id:to,amount:String(amount),currency:'XTS',actual_at:at(),...over};return {...r,evidence_ids:[await F.sheet(who,HAND,{...r,...sheet},{X,s})]};};
const pos=(id,X=A)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._cash_shift_position(${X.T}::uuid,${id}::uuid) r`)[0].r;});
// the posting of the difference of a closed shift: the closing count's own facts and sheet
const ofClose=async(id,over={})=>{const [c]=await admin`SELECT s.site_id, s.custodian_id, e.evidence_id, api._w4_instant(e.actual_at) at FROM pay.cash_shift s JOIN pay.cash_shift_event e ON e.shift_id=s.id AND e.kind='CLOSE' WHERE s.id=${id}`;
  return {site_id:c.site_id,custodian_id:c.custodian_id,action:'POST_DIFFERENCE',actual_at:c.at,currency:'XTS',evidence_id:c.evidence_id,cash_shift_id:id,...over};};
const approve=async(who,q,reviewers)=>{const p=await F.diffPlan(A,q);await F.approve(A,who,SHIFT,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const ACC2={};

// ======================================================================== structure
await test('PCC-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}',T='(text,uuid,jsonb,text)';
  for(const n of ['manage_cash_shift','record_cash_handover','open_evidence_intent','register_evidence_artifact','set_account_role']){const c=await fn('api.'+n+T);ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub,n+': definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const s of ['api._manage_cash_shift_request(jsonb)','api._cash_sheet_facts(text,jsonb)','api._cash_sheet_scope(uuid,uuid)','api._require_cash_sheet(uuid,uuid,text,jsonb)','api._cash_difference_plan(uuid,jsonb)','ops.cash_count_sheet_schema()','ops.cash_count_sheet_violation(bytea)']){
    const c=await fn(s);ok(!c.def&&c.cfg.includes('pg_catalog')&&!c.app&&!c.reader&&!c.pub,s+': private');}
  o.k=(await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT string_agg(h.from_state||'>'||h.to_state||':'||h.from_migration,',') FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key IN (${SHIFT},${HAND},${DOC},'RecordCashTender','ResolveDiversion') ORDER BY 1`).map(r=>[r.a,r.sk,r.s,r.f,r.hist,r.k5]);
  ok(JSON.stringify(o.k)===JSON.stringify([[SHIFT,'MONETARY','SUPPORTED',false,'HELD>SUPPORTED:074','MANDATORY:{manage_cash_shift}'],[HAND,'MONETARY','SUPPORTED',false,'HELD>SUPPORTED:074','MANDATORY:{record_cash_handover}'],['RecordCashTender','MONETARY','SUPPORTED',false,'HELD>SUPPORTED:074','MANDATORY:{record_cash_tender}'],
    [DOC,'NONMONETARY','SUPPORTED',false,null,'MANDATORY:{register_evidence_artifact}'],['ResolveDiversion','MONETARY','HELD',false,null,null]]),'K-1 and K-5: the two commands promoted, the sheet\'s key new; cash from a customer promoted by 178, a diversion HELD');
  o.fk=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE contype='f' AND convalidated AND conname='artifact_typed_subject_cash_count'`)[0].n;ok(o.fk===1,'the sheet\'s intent is linked');
});

// ======================================================================== no live marker
await test('PCC-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const r={site_id:MAIN.id,custodian_id:P.karim,action:'OPEN',actual_at:iso(-50),counted_amount:'1',currency:'XTS'},H55='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ',text=F.sheetText(SHIFT,r);
  for(const [k,f,want] of [['a drawer',()=>F.shift('karim',A,{...r,evidence_id:uuid()}),H55+SHIFT],['a handover',()=>F.handover('karim',A,{from_custodian_id:P.karim,to_custodian_id:MAIN.loc,amount:'1',currency:'XTS',actual_at:iso(-50),evidence_ids:[uuid()]}),H55+HAND],
    ['intent',()=>F.sheetIntent('karim',A,MAIN,text),H55+'OpenEvidenceIntent CASH_COUNT'],['sheet',()=>F.sheetArtifact('karim',A,MAIN,uuid(),text),H55+'RegisterEvidenceArtifact CASH_COUNT_SHEET']])await refused(o,ok,k,f,want);
});
await H.normalMode();await F.open();

// ======================================================================== the cash account
await test('PCC-03',async(o,ok)=>{
  await refused(o,ok,'a drawer before the cash account is named',['karim',await req('karim','OPEN','karim',1000)],'55000:HELD: ACCOUNT_ROLE_UNASSIGNED: CASH_ON_HAND');
  Object.assign(ACC2,{CASH:await F.account(A.T,EA.E,'1010'),OS:await F.account(A.T,EA.E,'5900','EXPENSE'),CB:await F.account(B.T,F.EB.E,'1010')});
  const role=(k,acc,over)=>F.role('setter',A,EA,k,acc,over);
  o.kind=await why(async()=>role('CASH_ON_HAND',await F.account(A.T,EA.E,'2190','LIABILITY')));ok(o.kind.startsWith('23514:'),'a liability cannot be the cash account | '+o.kind);
  o.taken=await why(()=>role('CASH_ON_HAND',F.ACC.a.INV));ok(o.taken.startsWith('23514:'),'the inventory account cannot be the cash account too | '+o.taken);
  await role('CASH_ON_HAND',ACC2.CASH);await role('CASH_OVER_SHORT',ACC2.OS);await F.role('other',B,F.EB,'CASH_ON_HAND',ACC2.CB);
  o.back=await why(()=>role('SUPPLIER_ADVANCE',ACC2.CASH,{business_id:F.SWEETS.id}));ok(o.back.startsWith('23514:'),'and nothing else becomes the cash account | '+o.back);
  const [{t}]=await admin`SELECT pg_get_constraintdef(oid) t FROM pg_constraint WHERE conname='ara_role_known'`;ok([...new Set(t.match(/'[A-Z_]+'/g)??[])].map(x=>x.slice(1,-1)).sort().join()===ROLES,'exactly the seventeen roles, with the four of a sale (174, 189), the one of making goods (200) and the one of goods on the way (209)');
});

// ======================================================================== the count sheet
await test('PCC-04',async(o,ok)=>{
  const r={site_id:MAIN.id,custodian_id:P.karim,action:'CLOSE',actual_at:iso(-50),counted_amount:'10',currency:'XTS'},g={from_custodian_id:P.karim,to_custodian_id:MAIN.loc,amount:'5',currency:'XTS',actual_at:iso(-50)},D=JSON.parse(F.sheetText(SHIFT,r)),J=JSON.stringify;
  const v=async text=>(await admin`SELECT ops.cash_count_sheet_violation(${text===null?null:Buffer.isBuffer(text)?text:Buffer.from(text)}::bytea) v`)[0].v;
  for(const [k,t] of [['a close',J(D)],['a hold without a count',F.sheetText(SHIFT,(({counted_amount,...x})=>({...x,action:'HOLD'}))(r))],['a release that names its shift',F.sheetText(SHIFT,(({counted_amount,...x})=>({...x,action:'RELEASE',cash_shift_id:uuid()}))(r))],['a handover',F.sheetText(HAND,g)]]){const x=await v(t);ok(x===null,k+': a valid sheet | '+x);}
  const no={};for(const [k,t,want] of [['nothing',null,'size'],['an empty file','','size'],['too long',J({...D,label:'x'.repeat(65536)}),'size'],['no JSON','{','not_json'],['bytes that are no text',Buffer.from([0xff,0xfe]),'not_json'],['a list','[]','not_object'],['a member twice',J(D).replace('{','{"label":"y",'),'duplicate_member'],
      ['a missing member',J({schema:D.schema,label:D.label,request:r}),'members'],['a member too many',J({...D,note:'x'}),'members'],['another schema',J({...D,schema:'x'}),'schema'],['no label',J({...D,label:''}),'label'],['a label that is no text',J({...D,label:7}),'label'],['another command',J({...D,command:'RecordCashTender'}),'command'],
      ['a request that is no object',J({...D,request:[]}),'request'],['a sheet that names an evidence',J({...D,request:{...r,evidence_id:uuid()}}),'request'],['a handover that names one',F.sheetText(HAND,{...g,evidence_ids:[uuid()]}),'request'],['a field of the request twice',J(D).replace('"request":{','"request":{"counted_amount":"11",'),'duplicate_member'],
      ['the posting of a difference',J({...D,request:{...r,action:'POST_DIFFERENCE'}}),'action'],['a close without a count',J({...D,request:{...r,counted_amount:undefined}}),'counted_amount'],['a count as a number',J({...D,request:{...r,counted_amount:10}}),'counted_amount'],['a shift named by a close',J({...D,request:{...r,cash_shift_id:uuid()}}),'cash_shift_id'],
      ['a handover of nothing',F.sheetText(HAND,{...g,amount:'0'}),'amount: out of range'],['an unknown field',J({...D,request:{...r,note:'x'}}),'request: unknown key']]){const x=await v(t);no[k]=x;ok(x===want,k+': '+want+' | '+x);}
  o.violations=no;
  const text=F.sheetText(SHIFT,r),it=await F.sheetIntent('karim',A,MAIN,text),reg=(over,t=text,who='karim',s=MAIN,i=it)=>()=>F.sheetArtifact(who,A,s,i,t,over);
  await refused(o,ok,'an intent with another target',()=>F.sheetIntent('karim',A,MAIN,text,{target_key:'goods_receipt'}),'23514:evidence_intent_cash_count_target_invalid');await refused(o,ok,'an intent at the legal entity',async()=>{await F.sheetIntent('setter',A,{scope:EA.L},text);},AUTH);
  await F.grantAt(A,'karim','OpenEvidenceIntent',EA.L);await refused(o,ok,'the same, with the right there',()=>F.sheetIntent('karim',A,{scope:EA.L},text),'23514:evidence_intent_cash_count_scope_not_site');
  await refused(o,ok,'other bytes than announced',reg({content_base64:Buffer.from(text+' ').toString('base64')}),'23514:evidence_artifact_content_mismatch');await refused(o,ok,'a person without the right',reg({},text,'setter'),AUTH);
  const bad=F.sheetText(SHIFT,{...r,action:'REOPEN'}),bi=await F.sheetIntent('karim',A,MAIN,bad);o.bad=await why(reg({},bad,'karim',MAIN,bi));ok(o.bad==='23514:cash_count_sheet_invalid [action]','a sheet with an action that does not exist | '+o.bad);
  const di=await F.sheetIntent('karim',A,MAIN,text,{intent_kind:'GOODS_RECEIPT',target_key:'goods_receipt'});await refused(o,ok,'a sound sheet under the intent of a delivery note',reg({},text,'karim',MAIN,di),'23503:evidence_intent_unknown');
  const id=await reg({})();const [p]=await admin`SELECT p.kind, p.intent_kind ik, t.subject_kind sk, t.subject_ref=${it}::uuid ref, a.state FROM ops.artifact_provenance p JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id JOIN ops.evidence_artifact a ON a.id=p.artifact_id WHERE p.artifact_id=${id}`;
  o.row=p;ok(p.kind==='CASH_COUNT_SHEET'&&p.ik==='CASH_COUNT'&&p.sk==='CASH_COUNT_INTENT'&&p.ref&&p.state==='QUARANTINED','the sheet is registered under its intent');await refused(o,ok,'the intent a second time',reg({}),'23505:');
});

// ======================================================================== one day at one drawer, worked out by hand
let DAY1;
await test('PCC-05',async(o,ok)=>{
  const q=await req('karim','OPEN','karim',1000);let v;const x=await nw(async()=>{v=await F.shift('karim',A,q);});DAY1=v?.result_id;o.open=x.changed;
  ok(x.out==='OK'&&same(writes(x.changed),{'pay.cash_shift':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1}),'opened with 1000: one shift, receipt, occurrence, audit row, no journal | '+x.out);
  const p=o.projection=await F.projection(v);ok(p.state==='OPEN'&&p.opening==='1000'&&p.expected===null&&p.cash_shift_id===DAY1&&p.contract==='c201.manage-cash-shift.synthetic.r1','the stored answer');
  const [r]=await admin`SELECT s.cash_ledger_account_id=${ACC2.CASH} led, s.custodian_id=${P.karim} who, s.actor_id=${P.karim} actor, a.seq::text seq, a.scope_id=${MAIN.scope} sc FROM pay.cash_shift s JOIN aud.audit_record a ON a.occurrence_id=s.occurrence_id WHERE s.id=${DAY1}`;
  ok(r.led&&r.who&&r.actor&&r.sc&&r.seq===String(v.audit_seq),'on the account of the role, with its audit row at the site');
  let g;const y=await nw(async()=>{g=await F.handover('karim',A,await give('karim',P.karim,MAIN.loc,300));});o.give=writes(y.changed);ok(y.out==='OK'&&y.changed['pay.cash_custody']===1&&!y.changed['fin.journal'],'300 into the safe: one custody row, no journal | '+y.out);
  const gp=await F.projection(g);ok(gp.custody_id===g.result_id&&gp.site_id===MAIN.id&&gp.cash_shift_id===DAY1&&gp.amount==='300','the handover\'s answer names the drawer and the site');
  await F.handover('karim',A,await give('karim',MAIN.loc,P.karim,50));ok((await pos(DAY1)).expected==='750','50 back from the safe: 1000 - 300 + 50 = 750 expected');
  const c=await F.shift('boss',A,await req('boss','CLOSE','karim',730)),cp=await F.projection(c);o.close=cp;ok(cp.state==='CLOSED'&&cp.expected==='750'&&cp.difference==='-20'&&(await pos(DAY1)).close.closed_by===P.boss,'an independent closer counts 730: closed, 20 short');
  ok(await F.balance(ACC2.CASH)==='0'&&await F.balance(ACC2.OS)==='0','a count posts nothing');
  const d=await ofClose(DAY1),plan=o.plan=await approve('karim',d);let z;ok(plan.amount==='20'&&plan.difference==='-20'&&plan.over_short_account_id===ACC2.OS,'the plan: 20, short');
  const zx=await nw(async()=>{z=await F.shift('karim',A,d);});o.post=writes(zx.changed);ok(zx.out==='OK'&&same(writes(zx.changed),{'pay.cash_shift_event':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1}),'posted after the approval of two others | '+zx.out);
  ok(await F.balance(ACC2.CASH)==='-20'&&await F.balance(ACC2.OS)==='20','Dr over/short 20, Cr cash 20');const zp=o.posted=await F.projection(z);ok(zp.journal_id&&['rev1','rev2'].some(k=>P[k]===zp.approved_by)&&zp.enforcement_id&&zp.action==='POST_DIFFERENCE','the answer names the journal and who approved');
  const [e]=await admin`SELECT actor_id=${zp.approved_by} who FROM pay.cash_shift_event WHERE id=${zp.event_id}`;ok(e.who,'the event keeps the approver');
});

// ======================================================================== one key
await test('PCC-06',async(o,ok)=>{
  const q=await req('rahim','OPEN','rahim',500),k=key('one');const v=await F.shift('rahim',A,q,k);let z;
  const x=await nw(async()=>{z=await F.shift('rahim',A,{...q,custodian_id:q.custodian_id.toUpperCase(),counted_amount:'500.00'},k);});ok(x.out==='OK'&&z.replayed&&z.result_id===v.result_id&&String(z.audit_seq)===String(v.audit_seq)&&empty(writes(x.changed)),'the same key and request, spelled otherwise: the stored answer');
  await refused(o,ok,'the same key, another count',()=>F.shift('rahim',A,{...q,counted_amount:'501'},k),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'the same key, another person',()=>F.shift('boss',A,q,k),'23505:idempotency_key_reused_by_another_actor');
  const g=await give('rahim',P.rahim,MAIN.loc,100),k2=key('one'),h=await F.handover('rahim',A,g,k2);const y=await nw(async()=>{z=await F.handover('rahim',A,{...g,amount:'100.0'},k2);});ok(y.out==='OK'&&z.replayed&&z.result_id===h.result_id&&empty(writes(y.changed)),'a handover: the stored answer');
  await refused(o,ok,'a handover, another amount',()=>F.handover('rahim',A,{...g,amount:'99'},k2),'23505:idempotency_key_reused_with_different_payload');await refused(o,ok,'a handover, another person',()=>F.handover('boss',A,g,k2),'23505:idempotency_key_reused_by_another_actor');
  await refused(o,ok,'the same sheet under a new key',()=>F.handover('rahim',A,g),'23505:cash_sheet_used');await refused(o,ok,'the opening sheet once more',()=>F.shift('rahim',A,q),'23505:cash_sheet_used');
  const c=await F.shift('rahim',A,await req('rahim','CLOSE','rahim',400));ok((await F.projection(c)).difference==='0','closed without a difference');await refused(o,ok,'posting a difference of zero',['boss',await ofClose(v.result_id)],'23514:cash_difference_zero');
});

// ======================================================================== who may
await test('PCC-07',async(o,ok)=>{
  const q=await req('karim','OPEN','karim',1),r=(l,f,want)=>refused(o,ok,l,f,want);
  await r('no right at the site',()=>F.shift('setter',A,q),AUTH);await r('the right at another site only',()=>F.shift('nob',A,q),AUTH);await r('another tenant',()=>F.shift('other',B,q),AUTH);await r('an unknown sheet',()=>F.shift('karim',A,{...q,evidence_id:uuid()}),AUTH);
  await r('a site that is not the sheet\'s',()=>F.shift('karim',A,{...q,site_id:BRANCH.id}),AUTH);await r('a document of another kind',['karim',{...q,evidence_id:(await admin`SELECT artifact_id id FROM ops.artifact_provenance WHERE kind<>'CASH_COUNT_SHEET' AND tenant_id=${A.T} LIMIT 1`)[0]?.id??uuid()}],AUTH);
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.manage_cash_shift(${S('karim')},${A.T}::uuid,${tx.json(q)},${key('u')})`));ok(o.unbound===UNBOUND||o.unbound.startsWith(UNBOUND),'nobody signed in | '+o.unbound);
  const g=await give('karim',P.karim,MAIN.loc,1);await r('a handover without the right',()=>F.handover('setter',A,g),AUTH);await r('a handover with the right elsewhere',()=>F.handover('nob',A,g),AUTH);await r('a handover on an unknown sheet',()=>F.handover('karim',A,{...g,evidence_ids:[uuid()]}),AUTH);
  await r('a drawer in somebody else\'s name',['boss',await req('boss','OPEN','rahim',1)],'23514:cash_shift_not_your_drawer');
  await F.whileSuspended(A,async()=>{await r('a suspended workspace',()=>F.shift('karim',A,q),'55000:HELD: tenant not ACTIVE');await r('a handover there',()=>F.handover('karim',A,g),'55000:HELD: tenant not ACTIVE');});
  for(const [k,over,want] of [['another count than the sheet\'s',{counted_amount:'2'},'counted_amount'],['another moment',{actual_at:iso(-7000)},'actual_at'],['another action',{action:'CLOSE'},'action'],['another person',{custodian_id:P.rahim},'custodian_id'],['another currency',{currency:'XTT'},'currency']]){const x=await why(()=>F.shift('karim',A,{...q,...over}));o[k]=x;ok(x===`23514:cash_sheet_mismatch [${want}]`,k+' | '+x);}
  o.crossed=await why(()=>F.handover('karim',A,{...g,evidence_ids:[q.evidence_id]}));ok(o.crossed==='23514:cash_sheet_mismatch [command]','the sheet of a drawer for a handover | '+o.crossed);
  o.names=await why(()=>F.handover('karim',A,{...g,to_custodian_id:P.rahim}));ok(o.names==='23514:cash_sheet_mismatch [to_custodian_id]','a handover to somebody the sheet does not name | '+o.names);
  for(const [k,f,want] of [['no idempotency key',()=>F.shift('karim',A,q,''),'23514:manage_cash_shift_request_invalid'],['a list',()=>F.shift('karim',A,[q]),'23514:manage_cash_shift_request_invalid'],['a handover without a key',()=>F.handover('karim',A,g,''),'23514:record_cash_handover_request_invalid'],
    ['an unknown field',()=>F.shift('karim',A,{...q,expected:'1'}),'23514:cash_shift_request_invalid'],['a shift named by an opening',()=>F.shift('karim',A,{...q,cash_shift_id:uuid()}),'23514:cash_shift_request_invalid [cash_shift_id]'],['a posting that names no shift',()=>F.shift('karim',A,{...q,action:'POST_DIFFERENCE'}),'23514:cash_shift_request_invalid [cash_shift_id]'],
    ['a posting with a count',()=>F.shift('karim',A,{...q,action:'POST_DIFFERENCE',cash_shift_id:uuid()}),'23514:cash_shift_request_invalid [counted_amount]']]){const x=await why(f);o[k]=x;ok(x.startsWith(want),k+': '+want+' | '+x);}
});

// ======================================================================== opening against the last count, hold and release
await test('PCC-08',async(o,ok)=>{
  const v=await act('karim','OPEN','karim',700),p=o.open=await F.projection(v);ok(p.state==='HELD'&&p.expected==='730'&&p.difference==='-30','730 was counted last, 700 is there now: the drawer opens on hold');
  await refused(o,ok,'cash out of a drawer on hold',['karim',await give('karim',P.karim,MAIN.loc,1)],'23514:cash_shift_state');
  await refused(o,ok,'the cashier releases it',['karim',await req('karim','RELEASE','karim',undefined,{cash_shift_id:v.result_id})],'23514:cash_shift_same_person');
  await refused(o,ok,'another person, without naming the shift',['boss',await req('boss','RELEASE','karim')],'23514:cash_shift_ambiguous');await refused(o,ok,'an unknown shift',['boss',await req('boss','RELEASE','karim',undefined,{cash_shift_id:uuid()})],'23503:cash_shift_none');
  const rl=await F.projection(await act('boss','RELEASE','karim',undefined,{cash_shift_id:v.result_id}));ok(rl.state==='OPEN'&&rl.cash_shift_id===v.result_id,'another person names the shift and releases it');
  await act('karim','HOLD','karim');ok((await pos(v.result_id)).state==='HELD','the cashier may ask for a hold');await act('boss','RELEASE','karim');ok((await pos(v.result_id)).state==='OPEN','a plain hold is released without naming the shift');
  await act('boss','HOLD','karim',699);await refused(o,ok,'the one who held it releases it',['boss',await req('boss','RELEASE','karim')],'23514:cash_shift_same_person');await act('salma','RELEASE','karim');
  await refused(o,ok,'a second drawer at the same shop',['karim',await req('karim','OPEN','karim',1)],'23505:cash_shift_already_active');
  await refused(o,ok,'a close before the last event',['karim',await req('karim','CLOSE','karim',700,{actual_at:p.actual_at})],'23514:cash_shift_before_last_event');await refused(o,ok,'a close of tomorrow',['karim',await req('karim','CLOSE','karim',700,{actual_at:iso(86_400_000)})],'23514:cash_shift_in_future');
  await refused(o,ok,'another currency',['salma',await req('salma','OPEN','salma',1,{currency:'XTT'})],'55000:HELD: CASH_CURRENCY_HELD');
  // the shop's cash account stays what its first drawer opened on (the later revision is written directly here: its review has its own suite)
  const other=await F.account(A.T,EA.E,'1011'),RV=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const [x]=await tx`SELECT * FROM fin.account_role_assignment WHERE account_id=${ACC2.CASH}`;await tx`INSERT INTO fin.account_role_assignment ${tx({...x,id:RV,account_id:other,revision:2,predecessor_id:x.id,command_receipt_id:uuid(),effective_from:new Date()})}`;});
  await sleep(20);await refused(o,ok,'a drawer after the role got another account',['salma',await req('salma','OPEN','salma',5)],'23514:cash_shift_site_ledger_mismatch');await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.account_role_assignment WHERE id=${RV}`;});
  await act('salma','OPEN','salma',5);
  // the first drawer of a shop, dated before the role got another account
  const RV2=uuid(),before=iso(-1);await sleep(20);await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const [x]=await tx`SELECT * FROM fin.account_role_assignment WHERE account_id=${ACC2.CASH}`;await tx`INSERT INTO fin.account_role_assignment ${tx({...x,id:RV2,account_id:other,revision:2,predecessor_id:x.id,command_receipt_id:uuid(),effective_from:new Date()})}`;});
  await sleep(20);await refused(o,ok,'a first drawer dated before the role changed',['karim',await req('karim','OPEN','karim',5,{s:BRANCH,actual_at:before})],'23514:cash_shift_account_changed');await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.account_role_assignment WHERE id=${RV2}`;});
  await F.shift('salma',A,await req('salma','CLOSE','salma',5));await act('karim','CLOSE','karim',700);
});

// ======================================================================== handovers
await test('PCC-09',async(o,ok)=>{
  const k=await act('karim','OPEN','karim',700),r=await act('rahim','OPEN','rahim',400),g=(who,from,to,n,over)=>async()=>F.handover(who,A,await give(who,from,to,n,over)),gr=async(who,from,to,n,over)=>[who,await give(who,from,to,n,over)];
  await g('karim',P.karim,P.rahim,100)();ok((await pos(k.result_id)).expected==='600'&&(await pos(r.result_id)).expected==='500','100 from one drawer to another: 600 and 500');
  await refused(o,ok,'the one who receives does not write it: it is not that person\'s drawer',await gr('rahim',P.karim,P.rahim,50),'23514:cash_handover_giver_records');
  await refused(o,ok,'nor learns what the other drawer holds',await gr('rahim',P.karim,P.rahim,60000),'23514:cash_handover_giver_records');
  await g('karim',P.karim,P.rahim,50)();ok((await pos(k.result_id)).expected==='550','the one who gives does');
  for(const side of ['from','to']){o['a store room '+side]=await why(g('karim',side==='to'?P.karim:STORE,side==='to'?STORE:P.karim,1));ok(o['a store room '+side]===`23503:cash_handover_party_not_here [${side}]`,'a place of this shop that is no safe ('+side+') | '+o['a store room '+side]);}
  await refused(o,ok,'somebody who is not in it',await gr('boss',P.karim,P.rahim,1),'23514:cash_handover_not_a_party');await refused(o,ok,'more than the drawer holds',await gr('karim',P.karim,MAIN.loc,551),'23514:cash_shift_not_enough_cash');
  const say=async(id,side)=>{const x=await why(g('karim',side==='to'?P.karim:id,side==='to'?id:P.karim,1));return x;};
  o.elsewhere={};for(const [k2,id] of [['nobody known',uuid()],['a person without a drawer',P.salma],['a member of another tenant',P.other],['the safe of another shop',BRANCH.loc]])for(const side of ['from','to']){const x=await say(id,side);o.elsewhere[k2+' '+side]=x;ok(x===`23503:cash_handover_party_not_here [${side}]`,k2+' ('+side+'): one answer | '+x);}
  await refused(o,ok,'a drawer of another currency',await gr('karim',P.karim,MAIN.loc,1,{currency:'XTT'}),'23514:cash_shift_currency_mismatch');await refused(o,ok,'tomorrow',await gr('karim',P.karim,MAIN.loc,1,{actual_at:iso(86_400_000)}),'23514:cash_shift_in_future');
  const h=await give('karim',P.karim,MAIN.loc,1),{evidence_ids:[e1],...facts}=h;await refused(o,ok,'two papers that say the same',['karim',{...facts,evidence_ids:[e1,await F.sheet('karim',HAND,facts)].sort()}],'55000:HELD: CASH_HANDOVER_EVIDENCE_HELD');
  await refused(o,ok,'a case of a diversion',await gr('karim',P.karim,MAIN.loc,1,{case_id:uuid()}),'55000:HELD: CASH_HANDOVER_CASE_HELD');
  const b=await act('karim','OPEN','karim',10,{s:BRANCH});const m0=Number((await pos(k.result_id)).expected);await g('karim',P.karim,P.rahim,1)();
  ok(Number((await pos(k.result_id)).expected)===m0-1&&(await pos(b.result_id)).expected==='10','a cashier with drawers in two shops: the sheet\'s site says which one');await g('rahim',P.rahim,P.karim,1)();await act('karim','CLOSE','karim',10,{s:BRANCH});
  await act('boss','OPEN','boss',5,{s:BRANCH});o.other_shop=await why(g('karim',P.karim,P.boss,1));ok(o.other_shop==='23503:cash_handover_party_not_here [to]','a cashier whose only drawer stands in another shop is not here | '+o.other_shop);await act('boss','CLOSE','boss',5,{s:BRANCH});
  ok((await pos(b.result_id)).cash_ledger_account_id===ACC2.CASH,'the second shop keeps its cash on the account of the role too');await act('karim','CLOSE','karim',550);await act('rahim','CLOSE','rahim',550);
});

// ======================================================================== the second person of a difference
const closedWith=async(who,counted,{closer='boss',s=MAIN}={})=>{const [last]=await admin`SELECT trim_scale(e.counted_amount)::text n FROM pay.cash_shift x JOIN pay.cash_shift_event e ON e.shift_id=x.id AND e.kind='CLOSE' WHERE x.custodian_id=${P[who]} AND x.site_id=${s.id} ORDER BY e.actual_at DESC LIMIT 1`;
  const v=await act(who,'OPEN',who,last?.n??'1000',{s});await F.shift(closer,A,await req(closer,'CLOSE',who,Number(last?.n??1000)+counted,{s}));return v.result_id;};
// a drawer counted by one person (the sheet) and closed by another, short or over by n; returns the posting's request
const closedBySheet=async(who,counter,closer,n)=>{const [last]=await admin`SELECT trim_scale(e.counted_amount)::text n FROM pay.cash_shift x JOIN pay.cash_shift_event e ON e.shift_id=x.id AND e.kind='CLOSE' WHERE x.custodian_id=${P[who]} AND x.site_id=${MAIN.id} ORDER BY e.actual_at DESC LIMIT 1`;
  const v=await act(who,'OPEN',who,last.n),q={site_id:MAIN.id,custodian_id:P[who],action:'CLOSE',actual_at:at(),currency:'XTS',counted_amount:String(Number(last.n)+n)};await F.shift(closer,A,{...q,evidence_id:await F.sheet(counter,SHIFT,q)});return ofClose(v.result_id);};
await test('PCC-10',async(o,ok)=>{
  const id=await closedWith('rahim',15),d=await ofClose(id),b0=[await F.balance(ACC2.CASH),await F.balance(ACC2.OS)];
  await refused(o,ok,'an opening before the shop belonged to the business',['rahim',await req('rahim','OPEN','rahim',1,{actual_at:'2024-06-01T00:00:00.000Z'})],'23514:cash_shift_site_state');
  await refused(o,ok,'no approval',()=>F.shift('boss',A,d),NO);const p=await F.diffPlan(A,d),rq=await F.approve(A,'boss',SHIFT,{amount:p.amount,currency:p.currency,digest:p.effect_digest},['rev1']);await refused(o,ok,'one of two reviewers',()=>F.shift('boss',A,d),NO);
  o.self=await refusal(()=>F.vote('boss',A,rq));ok(o.self!=='OK','the one who asks cannot vote | '+o.self);await F.vote('rev2',A,rq);await refused(o,ok,'one who approved it posts it',()=>F.shift('rev1',A,d),'23514:cash_shift_same_person');
  ok((await F.shift('boss',A,d)).replayed===false,'15 too much, approved by two others: posted, also by the one who counted');ok(Number(await F.balance(ACC2.CASH))-Number(b0[0])===15&&Number(await F.balance(ACC2.OS))-Number(b0[1])===-15,'Dr cash 15, Cr over/short 15');
  await refused(o,ok,'a second posting',()=>F.shift('boss',A,d),'23505:cash_difference_already_posted');
  // a vote of somebody who kept or counted the drawer spoils the approval
  const c=await closedWith('rahim',-7,{closer:'rev1'}),dc=await ofClose(c);await approve('boss',dc);o.counter=await why(()=>F.shift('boss',A,dc));ok(o.counter==='23514:cash_shift_same_person [approval]','approved by the one who counted: refused | '+o.counter);await refused(o,ok,'the same, nothing written',()=>F.shift('boss',A,dc),'23514:cash_shift_same_person');
  // the one who counted and registered the sheet, while another person closed the drawer
  const v1=await closedBySheet('rahim','rev1','boss',-8);await approve('boss',v1);o.sheet_by=await why(()=>F.shift('boss',A,v1));ok(o.sheet_by==='23514:cash_shift_same_person [approval]','approved by the one who registered the count, closed by another: refused | '+o.sheet_by);
  // each of them alone, with the first vote and not the last: the one who only closed, and the cashier
  const v3=await closedBySheet('rahim','salma','rev1',-6);await approve('boss',v3);o.closer=await why(()=>F.shift('boss',A,v3));ok(o.closer==='23514:cash_shift_same_person [approval]','approved first by the one who only closed the drawer: refused | '+o.closer);
  const own=await closedWith('rev1',-9),dn=await ofClose(own);await approve('boss',dn);o.cashier=await why(()=>F.shift('boss',A,dn));ok(o.cashier==='23514:cash_shift_same_person [approval]','approved first by the cashier: refused | '+o.cashier);
  // an approval with an involved vote, newer than a sound one, hides nothing
  const v2=await closedBySheet('rahim','salma','salma',-4);await approve('boss',v2);await approve('boss',v2,['rev1','salma']);const s2=await F.projection(await F.shift('boss',A,v2));
  ok([P.rev1,P.rev2].includes(s2.approved_by)&&s2.action==='POST_DIFFERENCE','the sound approval is used although a later one carries the vote of the one who counted');
  for(const a of AT_SITE)await F.grantAt(A,'rev2',a,MAIN.scope);const e=await closedWith('rev2',-3),de=await ofClose(e);await approve('boss',de);await refused(o,ok,'approved by the cashier of that drawer',()=>F.shift('boss',A,de),'23514:cash_shift_same_person');
});
await test('PCC-11',async(o,ok)=>{
  const id=await closedWith('salma',-2),d=await ofClose(id),r=(l,over,want)=>refused(o,ok,l,()=>F.shift('boss',A,{...d,...over}),want);
  await r('an unknown shift',{cash_shift_id:uuid()},'23503:cash_shift_none');await r('somebody else\'s shift',{custodian_id:P.karim},'23503:cash_shift_none');const wrong=async(k,over)=>{const x=await why(()=>F.shift('boss',A,{...d,...over}));o[k]=x;ok(x===`23514:cash_difference_other_count [${k}]`,'another '+k+' than the count\'s | '+x);};
  await wrong('evidence_id',{evidence_id:await F.sheet('boss',SHIFT,{site_id:MAIN.id,custodian_id:P.salma,action:'CLOSE',actual_at:iso(-5000),currency:'XTS',counted_amount:'1'})});await wrong('actual_at',{actual_at:iso(-5000)});await wrong('currency',{currency:'XTT'});
  const run=await act('karim','OPEN','karim',550);await r('a drawer that is still running',{cash_shift_id:run.result_id,custodian_id:P.karim},'23514:cash_shift_state');await act('karim','CLOSE','karim','550.0000001');await refused(o,ok,'a difference of seven places',['boss',await ofClose(run.result_id)],'23514:cash_difference_not_enforceable');
  const far=await closedWith('karim',-1,{s:BRANCH});await r('a drawer of another shop on this shop\'s sheet',{cash_shift_id:far,custodian_id:P.karim},'23503:cash_shift_none');
  await approve('boss',d);ok((await F.shift('boss',A,d)).replayed===false,'the sound posting');
});

// ======================================================================== at the same time
await test('PCC-12',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)})))),outs=r=>r.map(x=>x.e??'OK').sort().join();
  const start=async who=>{const [l]=await admin`SELECT trim_scale(e.counted_amount)::text n FROM pay.cash_shift x JOIN pay.cash_shift_event e ON e.shift_id=x.id AND e.kind='CLOSE' WHERE x.custodian_id=${P[who]} AND x.site_id=${MAIN.id} ORDER BY e.actual_at DESC LIMIT 1`;return req(who,'OPEN',who,l.n);};
  const q=await start('rahim'),q2=await start('rahim');o.open=outs(await settle([F.shift('rahim',A,q),F.shift('rahim',A,q2)]));ok(o.open==='23505:cash_shift_already_active,OK','two openings of one cashier: one drawer | '+o.open);
  const [{id:R0}]=await admin`SELECT id FROM pay.cash_shift WHERE custodian_id=${P.rahim} ORDER BY opened_at DESC LIMIT 1`,held=Number((await pos(R0)).expected);
  const g=await give('rahim',P.rahim,MAIN.loc,1),k=key('same'),z=await settle([F.handover('rahim',A,g,k),F.handover('rahim',A,g,k),F.handover('rahim',A,g,k)]);o.key=z.map(x=>x.e??x.v.replayed);ok(z.every(x=>x.v)&&new Set(z.map(x=>x.v.result_id)).size===1,'one key sent three times: one handover | '+o.key);
  const c1=await start('salma'),k3=key('same'),z3=await settle([F.shift('salma',A,c1,k3),F.shift('salma',A,c1,k3),F.shift('salma',A,c1,k3)]);o.key_shift=z3.map(x=>x.e??x.v.replayed);ok(z3.every(x=>x.v)&&new Set(z3.map(x=>x.v.result_id)).size===1&&z3.filter(x=>x.v.replayed===false).length===1,'one key sent three times: one drawer | '+o.key_shift);await act('salma','CLOSE','salma',c1.counted_amount);
  const s=await give('rahim',P.rahim,MAIN.loc,1);o.sheet=outs(await settle([F.handover('rahim',A,s),F.handover('rahim',A,s)]));ok(o.sheet==='23505:cash_sheet_used,OK','one sheet under two keys: one handover | '+o.sheet);ok((await pos(R0)).expected===String(held-2),'two left the drawer');
  const [h1,h2]=[await give('rahim',P.rahim,MAIN.loc,held-10),await give('rahim',P.rahim,MAIN.loc,held-10)];o.twice=outs(await settle([F.handover('rahim',A,h1),F.handover('rahim',A,h2)]));ok(o.twice==='23514:cash_shift_not_enough_cash,OK','the same money twice into the safe: once | '+o.twice);
  const ka=await F.shift('karim',A,await start('karim'));const pairs=[];for(let i=0;i<4;i++){pairs.push(await give('karim',P.karim,P.rahim,3),await give('rahim',P.rahim,P.karim,2));}
  const mix=await settle(pairs.map((x,i)=>F.handover(i%2?'rahim':'karim',A,x)));o.mix=[...new Set(mix.map(x=>x.e??'OK'))];ok(o.mix.join()==='OK','eight handovers in both directions at once: nobody deadlocks | '+o.mix);
  const cl=await req('rahim','CLOSE','rahim',0),late=await give('rahim',P.rahim,MAIN.loc,1);o.close=outs(await settle([F.shift('rahim',A,cl),F.handover('rahim',A,late)]));ok(['OK','23503:cash_handover_party_not_here'].every(x=>o.close.includes(x))||o.close.includes('23514:cash_shift_before_last_event'),'a close beside a handover: the drawer is counted after its last movement | '+o.close);
  const [open]=await admin`SELECT count(*)::int n FROM pay.cash_shift x WHERE x.custodian_id=${P.rahim} AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.shift_id=x.id AND e.kind='CLOSE')`;if(open.n)await act('rahim','CLOSE','rahim',0);
  await act('karim','CLOSE','karim',(await pos(ka.result_id)).expected.replace(/^\d+/,n=>String(Number(n)-5)));const d=await ofClose(ka.result_id);await approve('boss',d);o.post=outs(await settle([F.shift('boss',A,d),F.shift('boss',A,d)]));ok(o.post==='23505:cash_difference_already_posted,OK','one difference posted twice at once: one journal | '+o.post);
});

// ======================================================================== the books at the end
await test('PCC-13',async(o,ok)=>{
  o.z=(await admin`SELECT (SELECT count(*)::int FROM (SELECT occurrence_id FROM pay.cash_shift UNION SELECT occurrence_id FROM pay.cash_shift_event UNION SELECT occurrence_id FROM pay.cash_custody) x WHERE NOT EXISTS
        (SELECT FROM ops.command_receipt c JOIN aud.audit_record a ON a.occurrence_id=c.occurrence_id WHERE c.occurrence_id=x.occurrence_id AND c.action_key IN (${SHIFT},${HAND}))) loose,
      (SELECT count(*)::int FROM (SELECT evidence_id FROM pay.cash_shift UNION ALL SELECT evidence_id FROM pay.cash_shift_event e WHERE kind<>'DIFFERENCE' AND NOT EXISTS (SELECT FROM pay.cash_shift s WHERE s.occurrence_id=e.occurrence_id) UNION ALL SELECT evidence_ref FROM pay.cash_custody) x GROUP BY evidence_id HAVING count(*)>1 LIMIT 1) twice,
      (SELECT trim_scale(sum(c.counted_amount-c.expected_amount))::text FROM pay.cash_shift_event c WHERE c.kind='CLOSE' AND EXISTS (SELECT FROM pay.cash_shift_event d WHERE d.shift_id=c.shift_id AND d.kind='DIFFERENCE')) counted`)[0];
  const cash=await F.balance(ACC2.CASH),os=await F.balance(ACC2.OS);o.books={cash,os};
  ok(o.z.loose===0&&!o.z.twice,'every shift, event and handover has its command receipt and audit row, and no sheet stands under two actions');ok(cash===o.z.counted&&Number(cash)===-Number(os)&&Number(cash)!==0,'the cash account moved by exactly the approved differences, against over/short');
  const [m]=await admin`SELECT count(*)::int n FROM fin.journal WHERE effect_slot='pay.cash_count_difference'`,[n]=await admin`SELECT count(*)::int n FROM pay.cash_shift_event WHERE kind='DIFFERENCE'`;ok(m.n===n.n&&n.n>=4,'one journal per approved difference');
});

// ======================================================================== the default route (K-158): an approval that ran out does not hide the sound one
if((await admin`SELECT to_regclass('pol.default_approval_route') IS NOT NULL d`)[0].d)await test('PCC-15',async(o,ok)=>{
  o.adopted=(await admin`SELECT count(*)::int n FROM pol.settings_adoption WHERE tenant_id=${B.T}`)[0].n;ok(o.adopted===0,'tenant B has no approval setting');
  for(const a of AT_SITE)await F.grantAt(B,'owner',a,F.SB.scope);await B.grant('owner',SHIFT);for(const r of ['rev1','rev2'])await B.grant(r,'ReviewAction');
  await F.role('other',B,F.EB,'CASH_OVER_SHORT',await F.account(B.T,F.EB.E,'5900','EXPENSE'));
  const X={X:B,s:F.SB},s=await act('other','OPEN','other',100,X);await act('owner','CLOSE','other',95,X);
  const q=await ofClose(s.result_id),p=await F.diffPlan(B,q);o.amount=p.amount;
  const ask=async ms=>{const id=one(await as('owner',tx=>tx`SELECT * FROM api.request_effect_approval(${S('owner')},${B.T}::uuid,${B.R}::uuid,${SHIFT},${p.amount},${p.currency},${p.effect_digest},${new Date(Date.now()+ms)},NULL)`)).request_id;
    await F.vote('rev1',B,id);return id;};
  const sound=await ask(3_600_000),short=await ask(3_600_000);
  // an approval of the default route holds for 24 hours from the vote; the vote of the later one is moved back a day (written directly, synthetic)
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.review_decision SET created_at=created_at-interval '25 hours', updated_at=updated_at-interval '25 hours', reviewed_at=reviewed_at-interval '25 hours' WHERE request_id=${short}`;});
  [o.r]=await admin`SELECT (SELECT state FROM pol.action_request WHERE id=${sound}) AS sound, (SELECT state FROM pol.action_request WHERE id=${short}) AS short,
      (SELECT x.created_at>y.created_at FROM pol.action_request x, pol.action_request y WHERE x.id=${short} AND y.id=${sound}) AS later, (SELECT max(reviewed_at)<clock_timestamp()-interval '24 hours' FROM pol.review_decision WHERE request_id=${short}) AS over`;
  ok(o.r.sound==='APPROVED'&&o.r.short==='APPROVED'&&o.r.later&&o.r.over,'two approvals of the same difference; the later one has run out');
  const v=await F.projection(await F.shift('owner',B,q));o.used=v.approval_request_id===sound;ok(o.used&&v.approved_by===P.rev1,'the difference is posted on the sound approval');
});
else notRun('PCC-15','The default approval route (K-158) is not in this chain yet.',['C10-ENGINE\'s default approval route in the chain']);

notRun('PCC-14','Not built in r1: the other person\'s confirmation of a handover; a safe that is counted; emptying the drawer of a cashier who was suspended; a journal for an opening difference; a limit for differences, or any other setting; cash between shops or to a bank; cash from a customer (C-260); a diversion (C-056); another cash account for a shop that already had a drawer; the document of the approval on the reviewer\'s screen.',
  ['K-155 (2) confirm command','K-155 (3) safe card','K-161 (9)','K-162 (1), (4)','the transfer rule between sites (H-21.2 (a))','C10-SALES RecordCashTender','K-156 document of a money approval','Operational Activation']);

await finish('b04_pcc_postgres');
