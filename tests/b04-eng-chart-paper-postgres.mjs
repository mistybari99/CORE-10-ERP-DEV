// B04 engine, a chart of accounts handed in through the public commands (migrations 222 and 223 PROVISIONAL, Center K-189 (2), K-196), receipt key b04_cp_postgres. H-20.3.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (key cp).
//   CP-01  structure: one more family is admitted and no other; one read for the application.
//   CP-02  before a live marker: HELD.
//   CP-03  the paper of a chart: who may hand it in, one for each intent, its own digest; the papers of the other families stay HELD.
//   CP-04  the whole way without a fixture: paper, request, two reviewers who saw the accounts, registration, publication; then a second version that adds one account.
//   CP-05  a paper that is no chart: the read says so, and the request refuses it with the reason.
//   CP-06  the read: who may, another workspace, the accounts of the one paper that was asked for and of no other document, altered bytes.
//   CP-07  the states of a paper and a request: ready, version taken, expired, rejected.
//   CP-08  223 (K-196), a workspace that never adopted a setting: the chart goes to one independent reviewer; not after a setting, not after a day.
//   CP-09  NOT_RUN: what this card leaves open, with its re-entry.
//   CP-10  the same for the publication of the chart and for the first fiscal period.
//   CP-11  what the default does not serve; an approver who may no longer approve does not count here either.
// Fixture rows that no admitted writer can produce here (a legal entity) are direct synthetic rows, disclosed here. The approval setting of workspace A is adopted
// through the B02 pipeline (tests/lib-b04.mjs routePolicy). CP-06 changes stored bytes past the trigger and the check of the table in a transaction that is rolled back.
// Usage: node tests/b04-eng-chart-paper-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,accountRoles,uuid,refusal,one,UNBOUND,AUTH,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';

const H=await harness('b04cp',['acct','hand','pub','second','nob','other','alone']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const FAM='account_definition_ref',SCHEMA='b04.chart_of_accounts.r1',REG='RegisterRuleDefinition',PUBLISH='PublishChartOfAccounts',HAND='RegisterRuleDefinitionEvidence';
const sha=b=>createHash('sha256').update(b).digest('hex'),empty=c=>Object.keys(c).length===0,iso=ms=>new Date(Math.floor((Date.now()+ms)/1000)*1000).toISOString().replace('.000Z','Z');
const ROLL=new Error('rollback');
const worlds=await setup({a:[...ROUTE_MEMBERS,'maker','acct','hand','pub','second','nob'],b:['other'],c:[...ROUTE_MEMBERS,'maker','alone']},{beforePin:async o=>{await H.routePolicy(o.a,'ReserveHeadroom');}});
const A=worlds.a,B=worlds.b,C=worlds.c,AR=accountRoles(H);
for(const a of ['OpenEvidenceIntent',HAND,REG,PUBLISH])await A.grant('acct',a);
for(const a of ['OpenEvidenceIntent',HAND,REG])await C.grant('alone',a);
await A.grant('hand','OpenEvidenceIntent');await A.grant('pub',PUBLISH);await A.grant('second',REG);await B.grant('other',REG);
for(const X of [A,C])await X.grant('maker','GrantAuthority');      // maker: the principal the workspace was created for, its Owner
const EA=uuid(),LA=uuid();
await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
  VALUES (${EA},${A.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE','le-cp','XX',now()-interval '600 days')`;
await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${LA},${A.T},'ENTITY',${EA},now()-interval '600 days')`;

// ---------------------------------------------------------------- the public path
const acc=(account_code,account_kind,currency=null,parent_code=null)=>({account_code,account_kind,currency,parent_code});
const BASE=[acc('1000','ASSET'),acc('1100','ASSET','XTS','1000'),acc('2100','LIABILITY'),acc('4000','INCOME')];
const chart=(X,k,accounts=BASE,over={})=>({schema_version:SCHEMA,chart_key:k,scope_id:X.R,accounts,...over});
const intentFor=(who,X,version,hash,{target=FAM,ms=DAY}={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'cp-'+uuid().slice(0,8),
  target_key:target,version_key:version,target_digest:hash,expires_at:iso(ms)})}::jsonb,${key('intent')})`.then(one));
const artifactFor=(who,X,intent,bytes,hash=sha(bytes))=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:X.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',
  subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:hash,captured_at:iso(-1000),source_description:'SYNTHETIC chart of accounts (NOT OPERATIONAL)',content_base64:bytes.toString('base64')})}::jsonb,${key('paper')})`.then(one));
const paper=async(X,version,body,{who='acct',target=FAM,ms=DAY}={})=>{const bytes=Buffer.from(JSON.stringify(body)),{intent_id}=await intentFor(who,X,version,sha(bytes),{target,ms});
  const {artifact_id}=await artifactFor(who,X,intent_id,bytes);return {intent:intent_id,artifact:artifact_id,hash:sha(bytes),version};};
const request=(who,X,p,k=key('ask'))=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)}::text,${X.T}::uuid,${X.R}::uuid,${FAM}::text,${p.version.replace(/\/\d+$/,'')}::text,${p.version}::text,${SCHEMA}::text,
  ${p.artifact}::uuid,${p.hash}::text,${p.intent}::uuid,${new Date(Date.now()+DAY)}::timestamptz,${k}::text)`.then(one));
const register=(who,X,approval,from=new Date(Date.now()+300))=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)}::text,${X.T}::uuid,${X.R}::uuid,${FAM}::text,${approval}::uuid,${from}::timestamptz,NULL::timestamptz,${key('reg')}::text)`.then(one));
const publish=(who,X,q)=>as(who,tx=>tx`SELECT * FROM api.publish_chart_of_accounts(${S(who)},${X.T}::uuid,${tx.json(q)},${key('pub')})`.then(one));
const read=(who,X,artifact=null,scope=X.R,conn=w)=>as(who,tx=>tx`SELECT * FROM api.chart_definitions(${S(who)},${X.T}::uuid,${scope}::uuid,${artifact}::uuid)`.then(r=>[...r]),conn);
const row=async(who,X,kind,f=()=>true,artifact=null)=>(await read(who,X,artifact)).filter(r=>r.kind===kind&&f(r));
const vote=(who,X,id,decision='APPROVE')=>AR.vote(who,X,id,decision);
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok((x.out===want||x.out.startsWith(want+':')||want.endsWith(':')&&x.out.startsWith(want))&&empty(x.changed),`${k}: ${want} (${x.out})`);}};
const NOT_ADMITTED='55000:HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED';

await test('CP-01',async(o,ok)=>{
  const adm=async f=>(await admin`SELECT pol.typed_definition_admission(${f}::text) a`)[0].a;
  o.families={};for(const f of [FAM,'formula_ref','formula_version_ref','TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','APPROVAL','method_version_ref','ACCOUNT_DEFINITION_REF','',null])o.families[String(f)]=(await adm(f))?.split(':')[0]??null;
  const want={[FAM]:null,formula_ref:null,formula_version_ref:null,TRADE_SCAN_SCHEME:'TYPED_FAMILY_CONSUMER_NOT_PROVEN',TRADE_MEASUREMENT_METHOD:'TYPED_FAMILY_CONSUMER_NOT_PROVEN',UNIT_AND_ALIASES:'TYPED_FAMILY_CONSUMER_NOT_PROVEN',
    UNIT_ROLE_AND_PACKAGE:'TYPED_FAMILY_CONSUMER_NOT_PROVEN',APPROVAL:'UNKNOWN_TYPED_FAMILY',method_version_ref:'UNKNOWN_TYPED_FAMILY',ACCOUNT_DEFINITION_REF:'UNKNOWN_TYPED_FAMILY','':'UNKNOWN_TYPED_FAMILY',null:'UNKNOWN_TYPED_FAMILY'};
  ok(JSON.stringify(o.families)===JSON.stringify(want),'the chart family is admitted, and only it');
  const [f]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid='api.chart_definitions(text,uuid,uuid,uuid)'::regprocedure`;o.read=f;
  ok(f.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.app&&!f.reader&&!f.pub,'the read: the application writer only');
  o.none=(await admin`SELECT (SELECT count(*)::int FROM pol.registered_definition WHERE family_key=${FAM}) d, (SELECT count(*)::int FROM fin.account) a`)[0];ok(o.none.d===0&&o.none.a===0,'the migration wrote no chart and no account');
});

await test('CP-02',async(o,ok)=>{
  const b=Buffer.from(JSON.stringify(chart(A,'shop')));
  await refused(ok,o,{intent:[()=>intentFor('acct',A,'shop/1',sha(b)),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED'],paper:[()=>artifactFor('acct',A,uuid(),b),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED']});
});
await H.normalMode();

let P1;
await test('CP-03',async(o,ok)=>{
  const b=Buffer.from(JSON.stringify(chart(A,'shop'))),it=await intentFor('acct',A,'shop/1',sha(b)),other=Buffer.from(JSON.stringify(chart(A,'shop',[acc('9','ASSET')])));
  await refused(ok,o,{no_right:[()=>artifactFor('hand',A,it.intent_id,b),AUTH],another_paper:[()=>artifactFor('acct',A,it.intent_id,other),'23514:evidence_intent_digest_mismatch'],another_digest:[()=>artifactFor('acct',A,it.intent_id,other,sha(b)),'23514:evidence_artifact_content_mismatch'],
    unknown_intent:[()=>artifactFor('acct',A,uuid(),b),'23503:evidence_intent_unknown']});
  const x=await nw(async()=>{o.r=await artifactFor('acct',A,it.intent_id,b);});o.changed=x.changed;
  ok(x.out==='OK'&&x.changed['ops.evidence_artifact']===1&&x.changed['ops.artifact_typed_subject']===1&&!x.changed['pol.registered_definition']&&!x.changed['fin.account'],'the paper is taken, and it is only a paper');
  P1={intent:it.intent_id,artifact:o.r.artifact_id,hash:sha(b),version:'shop/1'};
  await refused(ok,o,{twice:[()=>artifactFor('acct',A,it.intent_id,b),'23505:evidence_intent_already_consumed']});
  o.approval=await refusal(()=>paper(A,'v1',{x:1},{target:'APPROVAL'}));ok(o.approval.startsWith(NOT_ADMITTED),'the paper of an approval setting stays HELD');
  for(const t of ['TRADE_SCAN_SCHEME','UNIT_AND_ALIASES']){o[t]=await refusal(()=>paper(A,'v/1',{x:1},{target:t}));ok(o[t].startsWith(NOT_ADMITTED),t+' stays HELD');}
  o.method=await refusal(()=>paper(A,'ApproveOpening/1',chart(A,'ApproveOpening'),{target:'method_version_ref'}));ok(o.method==='23514:method_definition_parameters_invalid','a chart is no valuation method');
});

const plan=(revision,def,from)=>({entity_id:EA,revision,account_definition_ref:def,effective_from:from});
const published=async(def,revision,from)=>{const q=plan(revision,def,from),r=await AR.ask('acct',A,q,PUBLISH);await vote('rev1',A,r.request_id);const v=await vote('rev2',A,r.request_id);return publish('acct',A,{...q,review_id:v.review_id});};
let R1,D1;
await test('CP-04',async(o,ok)=>{
  const [p]=await row('acct',A,'PAPER');ok(p.id===P1.artifact&&p.state==='READY'&&p.version_key==='shop/1'&&p.chart_key==='shop'&&p.digest===P1.hash&&p.intent_id===P1.intent&&p.mine&&p.account_count===4&&p.accounts===null,'the paper is ready, and the read has all the request needs');
  ok((await row('acct',A,'NEXT')).length===0,'no version yet, so no next one');
  ok((await row('second',A,'PAPER'))[0].mine===false,'to another person it is somebody else\'s paper');
  // the request is made of what the read answered
  R1=await request('acct',A,{version:p.version_key,artifact:p.artifact_id,hash:p.digest,intent:p.intent_id});o.quorum=R1.required_reviewers;ok(R1.required_reviewers===2,'the setting of the workspace asks for two reviewers');
  await A.grant('acct','ReviewAction');await refused(ok,o,{own_vote:[()=>vote('acct',A,R1.request_id),'42501:reviewer_not_independent']});
  // the reviewer reads every account before the vote
  const [q]=await row('rev1',A,'REQUEST',()=>true,P1.artifact);o.seen=[q.state,...q.accounts?.map(a=>a.account_code)];
  ok(q.id===R1.request_id&&q.state==='SUBMITTED'&&!q.mine&&q.approval_id===null&&q.accounts.length===4&&q.accounts.every((a,i)=>Object.keys(BASE[i]).every(k=>a[k]===BASE[i][k])),'a reviewer sees each account of the chart');
  await vote('rev1',A,R1.request_id);ok((await row('acct',A,'REQUEST'))[0].approval_id===null,'one of two votes: nothing to register with');
  await vote('rev2',A,R1.request_id);const [g]=await row('acct',A,'REQUEST');ok(g.state==='APPROVED'&&g.approval_id&&g.mine,'approved, with the review to register with');
  await refused(ok,o,{another_registers:[()=>register('second',A,g.approval_id),AUTH]});
  D1=(await register('acct',A,g.approval_id)).definition_id;await new Promise(r=>setTimeout(r,400));
  const all=await read('acct',A,P1.artifact),by=k=>all.filter(r=>r.kind===k);
  ok(by('CHART').length===1&&by('CHART')[0].id===D1&&by('CHART')[0].state==='CURRENT'&&by('CHART')[0].accounts.length===4&&by('PAPER')[0].state==='REGISTERED'&&by('REQUEST')[0].approval_id===null&&by('NEXT')[0].version_key==='shop/2','registered; its review is spent; the next version is 2');
  const first=await published(D1,0,'2026-01-01');ok(first.account_plan_id,'published for the legal entity');
  o.accounts=(await admin`SELECT account_code||':'||account_kind||':'||coalesce(currency,'-') a FROM fin.account WHERE entity_id=${EA} ORDER BY 1`).map(r=>r.a);ok(o.accounts.join()==='1000:ASSET:-,1100:ASSET:XTS,2100:LIABILITY:-,4000:INCOME:-','the accounts of the chart are there');
  // the second version: the accounts of the first from the read, and one more
  const next=by('NEXT')[0],doc=chart(A,next.chart_key,[...by('CHART')[0].accounts,acc('5500','EXPENSE')]),p2=await paper(A,next.version_key,doc),r2=await request('acct',A,p2);await vote('rev1',A,r2.request_id);await vote('rev2',A,r2.request_id);
  const [a2]=await row('acct',A,'REQUEST',r=>r.id===r2.request_id),d2=(await register('acct',A,a2.approval_id)).definition_id;await new Promise(r=>setTimeout(r,400));await published(d2,1,'2026-02-01');
  o.after=(await admin`SELECT account_code a FROM fin.account WHERE entity_id=${EA} ORDER BY 1`).map(r=>r.a);ok(o.after.join()==='1000,1100,2100,4000,5500'&&(await row('acct',A,'NEXT'))[0].version_key==='shop/3','the second version adds one account and changes none');
});

await test('CP-05',async(o,ok)=>{
  const bad={twice:[chart(A,'bad-1',[...BASE,acc('1000','ASSET')]),'chart_definition_invalid: duplicate_code:1000'],no_parent:[chart(A,'bad-2',[acc('1','ASSET',null,'7')]),'chart_definition_invalid: parent_unknown:1'],
    another_key:[chart(A,'other'),'chart_definition_key_mismatch','bad-3'],another_scope:[chart(C,'bad-4'),'chart_definition_scope_mismatch'],no_chart:[{hello:'x'},'chart_definition_invalid: keys','bad-5']};
  for(const [k,[doc,want,name]] of Object.entries(bad)){const p=await paper(A,(name??doc.chart_key)+'/1',doc),[r]=await row('acct',A,'PAPER',x=>x.id===p.artifact);ok(r.state==='INVALID',k+': the read calls it INVALID ('+r.state+')');
    await refused(ok,o,{[k]:[()=>request('acct',A,p),'23514:'+want]});}
  // a version key that is no version of a chart
  const p=await paper(A,'noversion',chart(A,'noversion')),[r]=await row('acct',A,'PAPER',x=>x.id===p.artifact);ok(r.state==='INVALID'&&r.chart_key===null,'a version key without a number: INVALID');
});

await test('CP-06',async(o,ok)=>{
  o.may={};for(const who of ['maker','acct','pub','second','rev1'])o.may[who]=(await read(who,A)).length;ok(Object.values(o.may).every(n=>n>0&&n===o.may.acct),'the Owner, who asks, who publishes, who registers and who votes read the same rows');
  await A.grant('hand',HAND);ok((await read('hand',A)).length===o.may.acct,'who hands in papers reads them too');
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.chart_definitions(${S('acct')},${A.T}::uuid,${A.R}::uuid,NULL)`));o.unbound=u.out;ok(u.out===UNBOUND,'an unbound subject');
  await refused(ok,o,{nobody:[()=>read('nob',A),AUTH],other_workspace:[()=>read('other',A),AUTH],below_the_root:[()=>read('acct',A,null,LA),AUTH],no_scope:[()=>read('acct',A,null,null),AUTH],unknown_scope:[()=>read('acct',A,null,uuid()),AUTH]});
  ok((await read('other',B)).length===0,'another workspace reads nothing of this one');
  o.old=(await nw(()=>as('acct',tx=>tx`SELECT * FROM api.chart_definitions(${S('acct')},${A.T}::uuid,${A.R}::uuid,NULL)`,{begin:f=>w.begin('ISOLATION LEVEL REPEATABLE READ',f)}))).out;ok(o.old.startsWith('C1E03:'),'an older snapshot is refused');
  const shown=async a=>[...new Set((await read('acct',A,a)).filter(r=>r.accounts).map(r=>r.artifact_id))];
  ok((await shown(null)).length===0&&(await shown(P1.artifact)).join()===P1.artifact,'accounts only of the paper that was asked for');
  const m=await paper(A,'ApproveOpening/1',{family_key:'method_version_ref',action_key:'ApproveOpening',version_key:'ApproveOpening/1',handler_key:'api.approve_opening',schema_version:'c10.stock-valuation-method.r1',method:'MOVING_AVERAGE'},{target:'method_version_ref'});
  ok((await shown(m.artifact)).length===0&&!(await read('acct',A,m.artifact)).some(r=>r.artifact_id===m.artifact),'the paper of another family is not here');
  let qs;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.action_request SET payload=payload||'{"family_key":"method_version_ref"}'::jsonb WHERE id=${R1.request_id}`;await tx`SET LOCAL session_replication_role=origin`;
    qs=await as('acct',z=>z`SELECT * FROM api.chart_definitions(${S('acct')},${A.T}::uuid,${A.R}::uuid,NULL)`.then(x=>[...x]),{begin:f=>tx.savepoint(f)});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  ok((await row('acct',A,'REQUEST',x=>x.id===R1.request_id)).length===1&&!qs.some(x=>x.id===R1.request_id),'nor the request of another family');
  // bytes that no longer match their digest are never shown
  let r;await admin.begin(async tx=>{await tx`ALTER TABLE ops.evidence_artifact DROP CONSTRAINT evidence_artifact_check1`;await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.evidence_artifact SET object_bytes=${Buffer.from(JSON.stringify(chart(A,'shop',[acc('6','ASSET')])))} WHERE id=${P1.artifact}`;await tx`SET LOCAL session_replication_role=origin`;
    r=await as('acct',z=>z`SELECT * FROM api.chart_definitions(${S('acct')},${A.T}::uuid,${A.R}::uuid,${P1.artifact}::uuid)`.then(x=>[...x]),{begin:f=>tx.savepoint(f)});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.altered=r.filter(x=>x.artifact_id===P1.artifact).map(x=>[x.kind,x.accounts,x.account_count]);ok(o.altered.length===3&&o.altered.every(x=>x[1]===null&&x[2]===null),'altered bytes: no accounts');
  const x=await nw(()=>read('acct',A,P1.artifact));ok(x.out==='OK'&&!x.changed['ops.evidence_artifact']&&!x.changed['pol.action_request']&&!x.changed['ops.command_receipt'],'a read writes no business row');o.read_writes=x.changed;
});

await test('CP-07',async(o,ok)=>{
  const state=async(p,kind='PAPER')=>(await row('acct',A,kind,r=>r.artifact_id===p.artifact))[0]?.state;
  const again=await paper(A,'shop/1',chart(A,'shop',[...BASE,acc('7000','EXPENSE')]));o.taken=await state(again);ok(o.taken==='VERSION_TAKEN','a second paper for a registered version');
  await refused(ok,o,{taken_request:[()=>request('acct',A,again),'23505:chart_definition_version_already_registered']});
  const soon=await paper(A,'late/1',chart(A,'late'),{ms:4000});ok(await state(soon)==='READY','ready while its intent lives');await new Promise(r=>setTimeout(r,4300));o.late=await state(soon);ok(o.late==='EXPIRED','its intent ended');
  await refused(ok,o,{late_request:[()=>request('acct',A,soon),'23514:chart_definition_evidence_mismatch']});
  const ahead=await paper(A,'spring/1',chart(A,'spring')),aq=await request('acct',A,ahead);await vote('rev1',A,aq.request_id);await vote('rev2',A,aq.request_id);
  await register('acct',A,(await row('acct',A,'REQUEST',x=>x.id===aq.request_id))[0].approval_id,new Date(Date.now()+DAY/2));o.future=await state(ahead,'CHART');ok(o.future==='FUTURE'&&await state(ahead)==='REGISTERED','registered for a later moment: FUTURE');
  const no=await paper(A,'cafe/1',chart(A,'cafe')),q=await request('acct',A,no);await vote('rev1',A,q.request_id,'REJECT');const [r]=await row('acct',A,'REQUEST',x=>x.id===q.request_id);o.rejected=[r.state,r.approval_id];
  ok(r.state==='REJECTED'&&r.approval_id===null&&(await row('acct',A,'NEXT')).every(x=>x.chart_key!=='cafe'),'a rejected chart: no review to register with, no version');
});

// ---------------------------------------------------------------- 223 (K-196): a workspace that never adopted a setting
const EC=uuid(),LC=uuid(),PERIOD='DefineFiscalPeriod',WINDOW='23514:review_window_closed',SUPER='55000:HELD: APPROVAL_ROUTE_SUPERSEDED';
await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
  VALUES (${EC},${C.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE','le-cp','XX',now()-interval '600 days')`;
await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${LC},${C.T},'ENTITY',${EC},now()-interval '600 days')`;
for(const a of [PUBLISH,PERIOD])await C.grant('alone',a);
await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${C.T},1,${C.vf},${C.vf},${C.m.alone},${PERIOD},${LC},NULL,NULL,${C.vf},NULL,NULL,'ALLOW')`;
const stages=id=>admin`SELECT s.required_reviewer_count::int n, s.default_route_id IS NOT NULL d, s.policy_version_id IS NULL AND s.genesis_route_id IS NULL only FROM pol.approval_stage_assignment s WHERE s.request_id=${id}`.then(r=>[...r]);
const byDefault=async id=>{const s=await stages(id);return s.length===1&&s[0].n===1&&s[0].d&&s[0].only;};
// what somebody does inside a transaction that first changes stored rows past their triggers; everything is rolled back
const inside=async(change,who,f)=>{let out;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await change(tx);await tx`SET LOCAL session_replication_role=origin`;
  out=await refusal(()=>as(who,f,{begin:g=>tx.savepoint(g)}));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return out;};
const adoptedNow=tx=>tx`INSERT INTO pol.settings_adoption SELECT (jsonb_populate_record(a,jsonb_build_object('id',${uuid()}::text,'publication_id',${uuid()}::text,'tenant_id',${C.T}::text))).* FROM pol.settings_adoption a WHERE a.tenant_id=${A.T} LIMIT 1`;
const dayLater=id=>tx=>tx`UPDATE pol.review_decision SET reviewed_at=reviewed_at-interval '1441 minutes' WHERE request_id=${id}`;
let Q8,P8,D8;
await test('CP-08',async(o,ok)=>{
  P8=await paper(C,'shop/1',chart(C,'shop'),{who:'alone'});ok((await row('alone',C,'PAPER'))[0].state==='READY','the paper is taken in a workspace without a setting');
  Q8=await request('alone',C,P8);o.reviewers=Q8.required_reviewers;ok(Q8.required_reviewers===1&&await byDefault(Q8.request_id),'one reviewer, on the default route');
  await C.grant('alone','ReviewAction');await C.grant('rev1','ReviewAction');
  await refused(ok,o,{own_vote:[()=>vote('alone',C,Q8.request_id),'42501:reviewer_not_independent'],before_the_vote:[()=>register('alone',C,uuid()),'23514:review_request_unknown']});
  const [q]=await row('rev1',C,'REQUEST',()=>true,P8.artifact);ok(q.id===Q8.request_id&&q.accounts.length===4,'the reviewer sees every account before the vote');
  const v=await vote('rev1',C,Q8.request_id);
  o.superseded=await inside(adoptedNow,'alone',tx=>tx`SELECT * FROM api.register_method_definition(${S('alone')}::text,${C.T}::uuid,${C.R}::uuid,${FAM}::text,${v.review_id}::uuid,${new Date(Date.now()+300)}::timestamptz,NULL::timestamptz,${key('reg')}::text)`);
  ok(o.superseded.startsWith(SUPER),'a setting was adopted since: this approval is no longer used');
  o.late=await inside(dayLater(Q8.request_id),'alone',tx=>tx`SELECT * FROM api.register_method_definition(${S('alone')}::text,${C.T}::uuid,${C.R}::uuid,${FAM}::text,${v.review_id}::uuid,${new Date(Date.now()+300)}::timestamptz,NULL::timestamptz,${key('reg')}::text)`);
  ok(o.late===WINDOW,'a day later it has run out');
  D8=(await register('alone',C,v.review_id)).definition_id;await new Promise(r=>setTimeout(r,400));ok((await row('alone',C,'CHART'))[0].state==='CURRENT','registered');
});

notRun('CP-09','The console operation and the page; accounts named with the chart.',
  ['b04_register_chart_definition on the console with api.chart_definitions, C10-CONNECT, and its page, C10-SCREENS (H-21.32)','the names come through SetAccountName (217) once the accounts are published']);

let V10;
await test('CP-10',async(o,ok)=>{
  // the publication: the same one reviewer, who reads the accounts of the chart that the request names
  const q=plan(0,D8,'2026-01-01');q.entity_id=EC;const r=await AR.ask('alone',C,q,PUBLISH);ok(await byDefault(r.request_id),'the publication: one reviewer, on the default route');
  const [c]=await row('rev1',C,'CHART',x=>x.id===D8,P8.artifact);ok(c.accounts?.length===4,'the reviewer of the publication sees its accounts');
  await refused(ok,o,{own_vote:[()=>vote('alone',C,r.request_id),'42501:reviewer_not_independent']});
  const v=await vote('rev1',C,r.request_id);o.superseded=await inside(adoptedNow,'alone',tx=>tx`SELECT * FROM api.publish_chart_of_accounts(${S('alone')},${C.T}::uuid,${tx.json({...q,review_id:v.review_id})},${key('pub')})`);
  ok(o.superseded.startsWith(SUPER),'superseded by a setting');
  await publish('alone',C,{...q,review_id:v.review_id});o.accounts=(await admin`SELECT account_code a FROM fin.account WHERE entity_id=${EC} ORDER BY 1`).map(x=>x.a);ok(o.accounts.join()==='1000,1100,2100,4000','the first accounts of a new workspace');
  await refused(ok,o,{twice:[()=>publish('alone',C,{...q,review_id:v.review_id}),'23505:request_already_adopted']});
  // the fiscal period
  const p={entity_id:EC,starts_on:'2026-01-01',ends_on:'2026-12-31'},rp=await AR.ask('alone',C,p,PERIOD);ok(await byDefault(rp.request_id),'the fiscal period: the same');
  await refused(ok,o,{period_own_vote:[()=>vote('alone',C,rp.request_id),'42501:reviewer_not_independent']});V10=await vote('rev1',C,rp.request_id);
  const define=(tx,review)=>tx`SELECT * FROM api.define_fiscal_period(${S('alone')},${C.T}::uuid,${tx.json({...p,review_id:review})},${key('per')})`;
  o.period_late=await inside(dayLater(rp.request_id),'alone',tx=>define(tx,V10.review_id));ok(o.period_late===WINDOW,'a day later it has run out');
  const [f]=await as('alone',tx=>define(tx,V10.review_id));ok(f.state==='OPEN','the first fiscal period is open');
});

await test('CP-11',async(o,ok)=>{
  const serves=(X,action,payload,scope=X.R)=>admin`SELECT pol.default_route_serves(${X.T}::uuid,${scope}::uuid,${action},${admin.json(payload)}::jsonb) v`.then(r=>r[0].v),ASK={family_key:'NONMONETARY_REQUEST'};
  for(const f of [FAM,'method_version_ref'])ok(await serves(C,REG,{family_key:f})===true,f+' is served');
  for(const f of ['APPROVAL','formula_ref','formula_version_ref','TRADE_SCAN_SCHEME','UNIT_AND_ALIASES',null])ok(await serves(C,REG,{family_key:f})===false,`${f} is not`);
  ok(await serves(C,REG,{})===false,'nor a request without a family');
  for(const a of [PUBLISH,PERIOD]){ok(await serves(C,a,ASK)===true,a+' is served');ok(await serves(C,a,{})===false,a+' only as a typed request');ok(await serves(C,a,ASK,LC)===false,a+' not below the root');ok(await serves(A,a,ASK)===false,a+' not where a setting was adopted');}
  ok(await serves(C,REG,{family_key:FAM},LC)===false&&await serves(A,REG,{family_key:FAM})===false,'the chart: not below the root, not where a setting was adopted');
  for(const a of ['PublishPolicy','ConfigureSupportLifecycle','SetAccountName','ClosePeriod'])ok(await serves(C,a,ASK)===false,a+' is not served');
  // whoever may not ask, may not ask here either
  const p=await paper(C,'cafe/1',chart(C,'cafe'),{who:'alone'});await refused(ok,o,{no_right:[()=>request('rev1',C,p),AUTH]});
  // an approver who lost the right (218) does not count for the chart
  const q=await request('alone',C,p),v=await vote('rev1',C,q.request_id);
  o.gone=await inside(tx=>tx`UPDATE iam.membership SET state='SUSPENDED' WHERE id=${C.m.rev1}`,'alone',tx=>tx`SELECT * FROM api.register_method_definition(${S('alone')}::text,${C.T}::uuid,${C.R}::uuid,${FAM}::text,${v.review_id}::uuid,${new Date(Date.now()+300)}::timestamptz,NULL::timestamptz,${key('reg')}::text)`);
  ok(o.gone.includes('approval_reviewer_no_longer_authorized'),'the only reviewer was suspended: the approval does not count');
});

await finish('b04_cp_postgres');
