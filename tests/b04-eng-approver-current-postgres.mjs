// B04 engine, a vote counts only while the person who gave it may still approve (migration 218 PROVISIONAL; Center K-185 (8), ruled 2026-12-25), receipt
// key b04_ac_postgres. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (key ac). H-20.3.
//   AC-01  structure: the rule private with a pinned search_path; the one trigger on the five tables where a used vote is written down, and on no other;
//          no command writes a vote it used anywhere else without one of the two checks.
//   AC-02  money: a reviewer suspended, whose person is suspended, whose right was revoked, ran out or is denied after the vote: the approval does not count,
//          on the default route (one reviewer) and under a setting (one of two), and nothing is written. The right is back: it counts again.
//   AC-03  the way on: a new request for the same effect, approved by somebody else, goes through; an approval that still counts is not touched.
//   AC-04  a right lost between the effect and the commit of the same transaction stops the commit; a suspension under way is waited for.
//   AC-05  a typed adoption (052, SetAccountRole): refused, nothing written, the same way on.
//   AC-06  a rule and its publication, a support setting, a locale policy: refused, and good again when the right is back.
//   AC-07  what does not matter: a reviewer who rejected, somebody who only holds the right, a right at another place, the vote of an earlier time.
// Written directly, disclosed (no admitted writer exists in a test database): legal entities, scopes, accounts through their synthetic producer, and the
// changes of a membership, a principal and a grant that stand for a suspension or a lost right.
// Usage: node tests/b04-eng-approver-current-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,DAY,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04ac',['buyer','acct','rev3']);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const one=r=>r[0],empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),ROLL=new Error('rollback');
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const OPEN='ApproveOpening',dig=()=>(uuid()+uuid()).replaceAll('-','');
const BAD='C1E01:enforcement_held:APPROVAL_INVALID',GONE='23514:approval_reviewer_no_longer_authorized';

// ---------------------------------------------------------------- a person loses the right to approve, and has it back
const member=async(X,k,state)=>{await admin`UPDATE iam.membership SET state=${state}, version=version+1, updated_at=clock_timestamp() WHERE id=${X.m[k]}`;};
const person=async(X,k,state)=>{await admin`UPDATE iam.principal SET state=${state}, version=version+1, updated_at=clock_timestamp() WHERE id=${P[k]}`;};
let ng=0;   // one right may be given again only from another moment
const grantRow=(X,k,over={})=>({id:uuid(),tenant_id:X.T,version:1,created_at:X.vf,updated_at:X.vf,membership_id:X.m[k],action_key:'ReviewAction',scope_id:X.R,parent_grant_id:null,amount_cap:null,valid_from:new Date(X.vf.getTime()+ ++ng),valid_to:null,revoked_at:null,effect:'ALLOW',...over});
const give=(X,k,over)=>admin`INSERT INTO iam.authority_grant ${admin(grantRow(X,k,over))}`;
const revoke=(X,k,effect='ALLOW')=>admin`UPDATE iam.authority_grant SET revoked_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp()
  WHERE tenant_id=${X.T} AND membership_id=${X.m[k]} AND action_key='ReviewAction' AND effect=${effect} AND revoked_at IS NULL`;
const WAYS={
  suspended:{lose:(X,k)=>member(X,k,'SUSPENDED'),back:(X,k)=>member(X,k,'ACTIVE')},
  person_suspended:{lose:(X,k)=>person(X,k,'SUSPENDED'),back:(X,k)=>person(X,k,'ACTIVE')},
  revoked:{lose:(X,k)=>revoke(X,k),back:(X,k)=>give(X,k)},
  ran_out:{lose:async(X,k)=>{await revoke(X,k);await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO iam.authority_grant ${tx(grantRow(X,k,{valid_to:new Date()}))}`;});},back:(X,k)=>give(X,k)},
  denied:{lose:(X,k)=>give(X,k,{effect:'DENY'}),back:(X,k)=>revoke(X,k,'DENY')}};

// ---------------------------------------------------------------- requests, votes, effects
const ask=(who,X,{amount='125.5',cur='XTS',d=dig()}={})=>as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${X.T}::uuid,${X.R}::uuid,${OPEN},${amount},${cur},${d},${new Date(Date.now()+DAY)},NULL)`.then(r=>({...one(r),amount,cur,d})));
const vote=(who,X,id,decision='APPROVE')=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic independent review')`.then(one));
const enforceIn=(tx,X,q)=>tx`SELECT * FROM api._enforce_native_effect(${S('buyer')},${X.T}::uuid,${X.R}::uuid,${OPEN},${q.amount},${q.cur},${q.d},${q.request_id}::uuid)`.then(one);
const enforce=(X,q,conn=admin)=>as('buyer',tx=>enforceIn(tx,X,q),conn);
const approved=async(X,by,o)=>{const q=await ask('buyer',X,o);let v;for(const k of by)v=await vote(k,X,q.request_id);if(v.request_state!=='APPROVED')throw new Error('not approved');return q;};
const counts=(X,id)=>admin`SELECT pol.approvers_current(${X.T}::uuid,${id}::uuid,clock_timestamp()) v`.then(r=>r[0].v);
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};

// ---------------------------------------------------------------- the worlds: a has a setting (two reviewers), b has none (the default, one reviewer)
const RULE={};
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','acct','rev3'],b:[...ROUTE_MEMBERS,'buyer','rev3']},{beforePin:async o=>{
  const X=o.a;await H.routePolicy(X,OPEN);
  // a second rule through the same restricted pipeline, stopped twice: before its registration and before its publication
  const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null,tok=k=>'sub:synthetic-'+k,life=createRestrictedLifecycle(w,verify);
  const service=createApprovalSettingsService(createRestrictedSettingsStore(w,verify),createRestrictedSettingsAuthority(w,verify)),action='AuthorizePurchase';
  const yes=async id=>{let last;for(const k of ['rev1','rev2'])last=await life.castReview({authorization:tok(k),tenantId:X.T,requestId:id,decision:'APPROVE',reason:'synthetic review'});return last;};
  await life.registerActionSubject({authorization:tok('owner'),tenantId:X.T,scopeId:X.R,actionKey:action,subjectKind:'MONETARY'});
  const v=await service.propose(tok('owner'),X.T,X.R,action,false,{action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2});
  const ev=await H.seedEvidence(X.T,X.R,X.vf,{key:'ac-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')}),base={tenantId:X.T,scopeId:X.R,actionKey:action,settingsVersionId:v.id,authorization:tok('req')};
  const reg=await life.requestDefinitionRegistration({...base,reviewUntil:new Date(Date.now()+DAY)}),r=await yes(reg.requestId);
  const register=()=>life.registerDefinition({authorization:tok('req'),tenantId:X.T,scopeId:X.R,approvalId:r.decisionId,versionKey:'route-'+uuid().slice(0,6),schemaVersion:'fixture.v1',artifactId:ev.artifact});
  await member(X,'rev1','SUSPENDED');RULE.register=await nw(register);await member(X,'rev1','ACTIVE');let def;RULE.registered=await refusal(async()=>{def=await register();});
  const from=new Date(Math.ceil((Date.now()+4000)/1000)*1000),prq=await life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:from,effectiveTo:null,reviewUntil:new Date(Date.now()+DAY)}),p=await yes(prq.requestId);
  const publish=()=>life.publishSettings({authorization:tok('publisher'),tenantId:X.T,scopeId:X.R,actionKey:action,settingsVersionId:v.id,approvalId:p.decisionId,ruleDefinitionId:def.definitionId,proofId:ev.receipt,effectiveFrom:from,effectiveTo:null,schemaVersion:'fixture.v1'});
  await member(X,'rev2','SUSPENDED');RULE.publish=await nw(publish);await member(X,'rev2','ACTIVE');RULE.published=await refusal(publish);}});
const A=worlds.a,B=worlds.b,EA=await entity(A);await entity(B);
for(const X of [A,B]){await X.grant('buyer',OPEN);await X.grant('rev3','ReviewAction');}
for(const k of ['rev1','rev2'])await B.grant(k,'ReviewAction');

await test('AC-01',async(o,ok)=>{
  o.fns=await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE') app, has_function_privilege('c10_definer',p.oid,'EXECUTE') d,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid IN ('pol.approvers_current(uuid,uuid,timestamptz)'::regprocedure,'pol.require_current_approvers()'::regprocedure,
      'pol.effect_approval_valid(uuid,uuid,text,uuid,text,text,text,uuid,uuid,integer,boolean,timestamptz)'::regprocedure)`;
  ok(o.fns.length===3&&o.fns.every(f=>!f.def&&f.d&&!f.app&&!f.pub&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'),'three private functions with a pinned search_path');
  o.triggers=(await admin`SELECT tgrelid::regclass::text||':'||encode(tgargs,'escape')||':'||tgtype||':'||tgenabled::text t FROM pg_trigger WHERE tgfoid='pol.require_current_approvers()'::regprocedure ORDER BY 1`).map(r=>r.t);
  ok(JSON.stringify(o.triggers)===JSON.stringify(['org.locale_policy:review_id\\000:7:O','pol.policy_version:publication_approval_id\\000:7:O','pol.registered_definition:approval_id\\000:7:O','pol.review_intent_consumption:final_review_decision_id\\000:7:O','sas.support_lifecycle_setting:approval_id\\000:7:O']),'one trigger before every new row of the five tables');
  // the checks of the table itself speak first: before a new row, no other trigger comes after this one
  o.later=(await admin`SELECT t.tgrelid::regclass::text||':'||t.tgname f FROM pg_trigger m JOIN pg_trigger t ON t.tgrelid=m.tgrelid AND NOT t.tgisinternal AND t.tgtype&7=7 AND t.tgname>m.tgname WHERE m.tgfoid='pol.require_current_approvers()'::regprocedure ORDER BY 1`).map(r=>r.f);
  ok(o.later.length===0,'it is the last check before a new row of its table');
  // every function that reads whether a request is APPROVED and writes: it rests on one of the checks, or it is the review itself
  o.writers=(await admin`SELECT p.oid::regproc::text f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('api','fin','pol','sas','inv','pur','pay','org','mdm') AND p.prosrc ~ 'action_request' AND p.prosrc ~ $$'APPROVED'$$ AND p.prosrc ~ 'INSERT INTO'
      AND p.prosrc !~ '_enforce_native_effect|_adopt_request|review_intent_consumption|INSERT INTO pol\\.registered_definition|INSERT INTO pol\\.policy_version|INSERT INTO sas\\.support_lifecycle_setting' ORDER BY 1`).map(r=>r.f);
  ok(o.writers.join()==='api.cast_review,api.review_action','besides the two review commands nobody writes on an approval without a check');
});

await test('AC-02',async(o,ok)=>{
  for(const [name,way] of Object.entries(WAYS))for(const [X,by,out] of [[B,['rev1'],'rev1'],[A,['rev1','rev2'],'rev2']]){
    const q=await approved(X,by),k=name+(X===A?'_one_of_two':'_the_one');await way.lose(X,out);const lost=await counts(X,q.request_id),x=await nw(()=>enforce(X,q));await way.back(X,out);
    const back=await counts(X,q.request_id),after=await refusal(()=>enforce(X,q));o[k]=[x.out,after];
    ok(lost===false&&x.out===BAD&&empty(x.changed),k+': the approval does not count, and nothing is written');ok(back===true&&after==='OK',k+': the right is back, and it counts');}
  const [s]=await admin`SELECT count(*)::int n FROM pol.approval_stage_assignment WHERE state<>'APPROVED'`;ok(s.n===0,'the history of the votes stays as it was');
  // the time limit of an approval stands beside the new condition: the same vote, the same right, one minute before and one after
  const old=await approved(B,['rev1']),valid=async min=>(await admin`SELECT pol.effect_approval_valid(r.tenant_id,r.scope_id,r.action_key,r.id,r.payload->>'effect_digest',r.payload->>'amount',r.payload->>'currency',coalesce(s.policy_version_id,s.default_route_id),r.requested_by,60,true,
      (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.request_id=r.id)+make_interval(mins=>${min}::int)) v FROM pol.action_request r JOIN pol.approval_stage_assignment s ON s.request_id=r.id WHERE r.id=${old.request_id}`)[0].v;
  o.limit=[await valid(59),await valid(61)];ok(o.limit.join()==='true,false','an approval still ends with its time');
});

await test('AC-03',async(o,ok)=>{
  const d=dig(),q=await approved(B,['rev1'],{d}),other=await approved(B,['rev2']);await member(B,'rev1','SUSPENDED');
  o.old=await refusal(()=>enforce(B,q));ok(o.old===BAD,'the first approval is of no use');
  o.other=await refusal(()=>enforce(B,other));ok(o.other==='OK','an approval of somebody else is not touched');
  const q2=await approved(B,['rev2'],{d});o.again=await refusal(()=>enforce(B,q2));ok(o.again==='OK','the same effect, asked again and approved by another person, goes through');
  await member(B,'rev1','ACTIVE');o.twice=await refusal(()=>enforce(B,q));ok(o.twice.startsWith('23505:'),'and only once, also when the first reviewer is back');
});

await test('AC-04',async(o,ok)=>{
  // the right is lost after the effect was let through, in the same transaction: the check at the commit reads it again
  const q=await approved(B,['rev1']);o.commit=await refusal(()=>as('buyer',async tx=>{await enforceIn(tx,B,q);await tx`UPDATE iam.membership SET state='SUSPENDED', version=version+1 WHERE id=${B.m.rev1}`;},admin));
  ok(o.commit==='C1E02:enforcement_revalidation_failed:APPROVAL','the commit is refused');o.after=await refusal(()=>enforce(B,q));ok(o.after==='OK','nothing of it stayed, and the approval is still good');
  // a suspension that has begun and is not committed yet: the commit of the effect waits for it and then sees it
  const q2=await approved(B,['rev1']),s=session(),e=session();let free,begun;const gate=new Promise(r=>free=r),started=new Promise(r=>begun=r);
  try{const first=s.begin(async tx=>{await tx`UPDATE iam.membership SET state='SUSPENDED', version=version+1 WHERE id=${B.m.rev1}`;begun();await gate;});await started;let done=false;
    const second=refusal(()=>enforce(B,q2,e)).then(r=>{done=true;return r;});await sleep(700);o.waited=!done;free();await first;o.race=await second;}finally{await Promise.all([s.end(),e.end()]);await member(B,'rev1','ACTIVE');}
  ok(o.waited&&[BAD,'C1E02:enforcement_revalidation_failed:APPROVAL'].includes(o.race),'a suspension under way is waited for, and then the vote does not count');
});

const R=accountRoles(H);await R.open(A,['acct']);
await admin`INSERT INTO iam.authority_grant ${admin(grantRow(A,'acct',{action_key:'SetAccountRole',scope_id:EA.L}))}`;
const mode=await H.normalMode();
await test('AC-05',async(o,ok)=>{
  o.mode=mode.optional;const account=code=>admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${EA.E}::uuid,${code},'ASSET',NULL) id`.then(r=>r[0].id),a1=await account('1300'),a2=await account('1310'),a3=await account('1320');
  const q=(account_id,expected_revision)=>({entity_id:EA.E,role_key:'INVENTORY',account_id,expected_revision,effective_from:new Date(Date.now()+(expected_revision?3600_000:-1000)).toISOString()});await R.set('acct',A,q(a1,0));
  for(const [name,way] of Object.entries(WAYS)){const c=await R.approved('acct',A,q(a2,1));await way.lose(A,'rev1');const x=await nw(()=>R.set('acct',A,c));await way.back(A,'rev1');o[name]=x.out;
    ok(x.out===GONE&&empty(x.changed),name+': the change of the role is refused and nothing is written');}
  const c=await R.approved('acct',A,q(a2,1));await member(A,'rev1','SUSPENDED');o.lost=await refusal(()=>R.set('acct',A,c));
  const n=q(a3,1),r=await R.ask('acct',A,n);await R.vote('rev2',A,r.request_id);const v=await R.vote('rev3',A,r.request_id);o.again=await refusal(()=>R.set('acct',A,{...n,review_id:v.review_id}));await member(A,'rev1','ACTIVE');
  ok(o.lost===GONE&&o.again==='OK','a new request with two people who may approve goes through');
});

await test('AC-06',async(o,ok)=>{
  o.rule=RULE;ok(RULE.register.out===GONE&&empty(RULE.register.changed)&&RULE.registered==='OK','a rule: not registered on the vote of a suspended reviewer');
  ok(RULE.publish.out===GONE&&empty(RULE.publish.changed)&&RULE.published==='OK','nor published');
  await A.grant('owner','ConfigureSupportLifecycle');
  const rq=one(await as('owner',tx=>tx`SELECT * FROM api.request_support_lifecycle(${S('owner')},${A.T}::uuid,${A.R}::uuid,'REVERSIBLE',${new Date(Date.now()+DAY)},NULL)`)).request_id;for(const k of ['rev1','rev2'])await vote(k,A,rq);
  const apply=()=>as('owner',tx=>tx`SELECT * FROM api.apply_support_lifecycle(${S('owner')},${A.T}::uuid,${A.R}::uuid,${rq}::uuid)`);
  await revoke(A,'rev2');const x=await nw(apply);await give(A,'rev2');o.support=[x.out,await refusal(apply)];ok(o.support[0]===GONE&&empty(x.changed)&&o.support[1]==='OK','a support setting: the same');
  // no console opens a locale review yet: a first row of a synthetic business that passes the table's own gate, resting on an approved request (its checks, which come last, refuse the row in any case)
  const [d]=await admin`SELECT d.id FROM pol.review_decision d WHERE d.request_id=${rq} LIMIT 1`,raw=async review_id=>{let r;await admin.begin(async tx=>{const BZ=uuid(),SC=uuid();await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,business_association_period) VALUES (${SC},${A.T},'BUSINESS',${EA.E},${BZ},now()-interval '1 day',tstzrange(now()-interval '2 days',NULL))`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(()=>tx.savepoint(z=>z`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
        terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
      SELECT ${uuid()},${A.T},${uuid()},1,now(),'ACTIVE',${SC},${BZ},${EA.E},x.formatter,'Asia/Dhaka','XTS','XX',now(),${review_id}::uuid,x.profile_key,x.manifest_digest,x.terminology_bundle_digest,x.fallback_profile_keys,'BOOTSTRAP',NULL,${P.owner},${uuid()}
        FROM org.language_profile x ORDER BY x.profile_key LIMIT 1`));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return r;};
  await member(A,'rev1','SUSPENDED');o.locale=[await raw(d.id)];await member(A,'rev1','ACTIVE');o.locale.push(await raw(d.id),await raw(null));
  ok(o.locale[0]===GONE&&o.locale.slice(1).every(x=>x.startsWith('23514:new row for relation "locale_policy" violates check constraint')),'a locale policy: the same; with the right back, and without a review, the row goes on to the checks of the table itself');
});

await test('AC-07',async(o,ok)=>{
  const q=await approved(B,['rev1']);await member(B,'rev3','SUSPENDED');await give(B,'rev1',{scope_id:(await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${B.T} AND scope_kind='ENTITY'`)[0].id,effect:'DENY'});
  o.others=await counts(B,q.request_id);ok(o.others===true,'who only holds the right, and a refusal at another place, change nothing');await member(B,'rev3','ACTIVE');
  const at=one(await admin`SELECT max(reviewed_at) at FROM pol.review_decision WHERE request_id=${q.request_id}`).at,when=t=>admin`SELECT pol.approvers_current(${B.T}::uuid,${q.request_id}::uuid,${t}::timestamptz) v`.then(r=>r[0].v);
  await sleep(20);await revoke(B,'rev1');await sleep(20);o.time=[await when(at),await when(new Date())];ok(o.time[0]===true&&o.time[1]===false,'what counts is the moment of use');
  o.none=await admin`SELECT pol.approvers_current(${B.T}::uuid,${uuid()}::uuid,now()) a, pol.approvers_current(${A.T}::uuid,${q.request_id}::uuid,now()) b`.then(one);ok(o.none.a===false&&o.none.b===false,'no request and another company\'s request: no');
  const p=await ask('buyer',A);await vote('rev2',A,p.request_id);o.half=await counts(A,p.request_id);ok(o.half===false,'one vote of two is never enough');
  await vote('rev1',A,p.request_id,'REJECT');o.no=await counts(A,p.request_id);ok(o.no===false,'and a vote against is not a vote for');
});
await finish('b04_ac_postgres');
