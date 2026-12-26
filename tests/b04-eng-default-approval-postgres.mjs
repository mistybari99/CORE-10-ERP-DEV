// B04 engine, the default approval route (migration 132 PROVISIONAL; Center K-158 (1) and (2), ruled 2026-12-25), receipt key b04_eh_postgres:
// a money action for which the workspace never adopted an approval setting is approved by one independent reviewer. Center H-20.3, H-21.28,
// H-21.34. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key eh).
//   EH-01  structure: the route table (forced row security, append-only, fixed content, one row per tenant), the private functions, every new
//          foreign key led by an index, the exactly-one-rule checks on stage, review, enforcement and journal.
//   EH-02  a workspace without any setting or registered action opens a request: one reviewer, the route named; the queue shows it; a stated
//          number of reviewers other than one, a currency no legal entity uses and an inactive entity's currency are refused.
//   EH-03  the requester never reviews; no right, no review; one approval is enough; a rejection ends it; a decided request takes no more reviews.
//   EH-04  the effect: exactly the approved amount, currency and digest, once; never by the reviewer; within 24 hours; the enforcement names the
//          route and no setting.
//   EH-05  a setting decides as soon as it is adopted: an approval given on the default route no longer counts, also when the setting is adopted
//          inside the same transaction as the effect; a new request goes to the setting's two reviewers.
//   EH-06  never back to the default: a suspended, a revoked or an orphaned setting, and one adopted at another scope, leave the action HELD.
//   EH-07  what the default does not serve: a platform plan, a budget, a NONMONETARY or unknown action, a scope below the root, and rules
//          themselves (the first setting still needs the Owner's genesis route).
//   EH-08  the kind of an action (K-158 (2)): without a row the registry's kind at the root; a row that exists decides alone, with its scope.
//   EH-09  the journal names the rule in the right column: a policy version or the default route; an unknown id and a row with both or none fail.
//   EH-10  the storage itself refuses: a default stage with two reviewers, under another key or beside an adopted setting; a review that names
//          another rule than its stage; an enforcement on the default route without an approval.
//   EH-11  two first requests at once share one route row; another tenant's route is of no use here.
//   EH-12  NOT_RUN: what waits for other cards.
// Private functions are called as the database owner with a bound subject; the legal entities are direct synthetic rows, disclosed here.
// Usage: node tests/b04-eng-default-approval-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,AUTH,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04eh',['buyer','buyer2','nob','revoker','other']);
const {admin,P,S,key,as,unbound,test,notRun,setup,finish,K}=H;
const one=r=>r[0];
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const OPEN='ApproveOpening',HEAD='ReserveHeadroom',hex=c=>c.repeat(64),dig=()=>(uuid()+uuid()).replaceAll('-','');
const RULE='approval.default.one-reviewer.v1',ROUTE='23514:review_route_unavailable',MISSING='C1E01:enforcement_held:SOURCE_MISSING',BAD='C1E01:enforcement_held:APPROVAL_INVALID';
const entity=async(X,cur='XTS',state='ACTIVE')=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,${cur},${state},${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
// the public calls: bound when a transaction of `as` is given, unbound before the synthetic provider key is pinned
const askIn=(tx,who,X,{action=OPEN,amount='125.5',cur='XTS',d=dig(),scope=X.R,required=null}={})=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${X.T}::uuid,${scope}::uuid,${action},${amount},${cur},${d},
  ${new Date(Date.now()+DAY)},${required})`.then(r=>({...one(r),amount,cur,d,action,scope}));
const voteIn=(tx,who,X,id,decision='APPROVE')=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic independent review')`.then(one);
const ask=(who,X,o)=>as(who,tx=>askIn(tx,who,X,o)),vote=(who,X,id,d)=>as(who,tx=>voteIn(tx,who,X,id,d));
const enforceIn=(tx,who,X,q,over={})=>{const e={...q,...over};return tx`SELECT * FROM api._enforce_native_effect(${S(who)},${X.T}::uuid,${e.scope}::uuid,${e.action},${e.amount},${e.cur},${e.d},${e.request_id}::uuid)`.then(one);};
const enforce=(who,X,q,over)=>as(who,tx=>enforceIn(tx,who,X,q,over),admin);
const approved=async(who,X,o,by='rev1')=>{const q=await ask(who,X,o);await vote(by,X,q.request_id);return q;};
// a registration of an action's kind, written past the triggers: the writer's own checks are not the subject here
const put=(X,scope,a,k)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pol.action_subject_kind (tenant_id,action_key,scope_id,subject_kind,actor_id,authority_decision_id,observed_at)
  VALUES (${X.T},${a},${scope},${k},${P.owner},${uuid()},'1')`;});
const stage=id=>admin`SELECT * FROM pol.approval_stage_assignment WHERE request_id=${id}`.then(one);

const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','buyer2','nob'],b:[...ROUTE_MEMBERS,'buyer','revoker'],c:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{
  // world b: an approval on the default route first, then the action gets its own setting (two reviewers) through the real pipeline
  const B=o.b;await entity(B);await B.grant('buyer',OPEN);await B.grant('buyer',HEAD);await B.grant('rev1','ReviewAction',{from:new Date(B.vf.getTime()+1000)});  // routePolicy grants its own from B.vf
  const early=await unbound(tx=>askIn(tx,'buyer',B)),d=await unbound(tx=>voteIn(tx,'rev1',B,early.request_id));
  const pend=await unbound(tx=>askIn(tx,'buyer',B));
  return {early,earlyState:d.request_state,pend,policy:await H.routePolicy(B,OPEN)};}});
const A=worlds.a,B=worlds.b,C=worlds.c,X0=worlds.extra;
const EA=await entity(A),EC=await entity(C);await entity(A,'XXA','CLOSED');await entity(C,'XTT');
for(const [k,a] of [['buyer',OPEN],['buyer2',OPEN],['rev1',OPEN],['buyer',HEAD],['rev1','ReviewAction'],['rev2','ReviewAction']])await A.grant(k,a);
await C.grant('other',OPEN);await C.grant('rev1','ReviewAction');

// ======================================================================== structure
await test('EH-01',async(o,ok)=>{
  o.table=one(await admin`SELECT c.relrowsecurity rls, c.relforcerowsecurity forced, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_definer',c.oid,'DELETE') del, has_table_privilege('c10_app_writer',c.oid,'SELECT') app, has_table_privilege('c10_app_reader',c.oid,'SELECT') reader FROM pg_class c WHERE c.oid='pol.default_approval_route'::regclass`);
  ok(o.table.rls&&o.table.forced&&o.table.ins&&!o.table.upd&&!o.table.del&&!o.table.app&&!o.table.reader,'forced row security; the definer reads and inserts, nobody else');
  o.fns=await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_definer',p.oid,'EXECUTE') d,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p
    WHERE p.oid::regprocedure::text ~ '^(pol\\.(default_route_digest|action_kind_in_force|default_route_applies|default_route_serves|entity_currency|approval_rule_in_force)|api\\._default_approval_route)\\(' ORDER BY 1`;
  ok(o.fns.length===7&&o.fns.every(f=>f.d&&!f.app&&!f.pub&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'),'the seven functions are private, with a pinned search_path');
  o.unindexed=(await admin`SELECT c.conname n FROM pg_constraint c WHERE c.contype='f' AND c.confrelid='pol.default_approval_route'::regclass
      AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND (i.indkey::int2[])[0:cardinality(c.conkey)-1] @> c.conkey)`).map(r=>r.n);
  o.fks=one(await admin`SELECT count(*)::int n FROM pg_constraint WHERE contype='f' AND confrelid='pol.default_approval_route'::regclass`).n;
  ok(o.fks===4&&o.unindexed.length===0,'stage, review, enforcement and journal refer to the route, each through an index');
  const row=(over={})=>admin`INSERT INTO pol.default_approval_route ${admin({id:uuid(),tenant_id:C.T,route_version:RULE,parameters:admin.json({independent:true,expiry_minutes:1440,required_reviewer_count:1}),
    route_digest:X0.digest,...over})}`;
  X0.digest=one(await admin`SELECT pol.default_route_digest() d`).d;
  o.wrong=[await refusal(()=>row({route_version:'approval.default.none.v1'})),await refusal(()=>row({route_digest:hex('0')})),
    await refusal(()=>row({parameters:admin.json({independent:false,expiry_minutes:1440,required_reviewer_count:1})})),await refusal(()=>row({parameters:admin.json({independent:true,expiry_minutes:1440,required_reviewer_count:1,extra:1})}))];
  ok(o.wrong.every(x=>x.startsWith('23514:')),'no other content fits');
  const [r]=await admin`SELECT * FROM pol.default_approval_route WHERE tenant_id=${B.T}`;o.version=r?.route_version;
  ok(r?.route_version===RULE&&r.parameters.required_reviewer_count===1&&r.parameters.independent===true&&r.parameters.expiry_minutes===1440,'the row of a tenant that used it');
  o.second=await refusal(()=>row({tenant_id:B.T}));ok(o.second.startsWith('23505:'),'one row per tenant');
  o.change=[await refusal(()=>admin`UPDATE pol.default_approval_route SET created_at=now() WHERE id=${r.id}`),await refusal(()=>admin`DELETE FROM pol.default_approval_route WHERE id=${r.id}`),
    await refusal(()=>admin`TRUNCATE pol.default_approval_route CASCADE`)];
  o.triggers=(await admin`SELECT tgname||':'||tgtype t FROM pg_trigger WHERE tgrelid='pol.default_approval_route'::regclass AND NOT tgisinternal AND tgenabled='O' AND tgfoid='iam.reject_identity_retarget()'::regprocedure ORDER BY 1`).map(x=>x.t);
  ok(o.change.every(x=>x!=='OK')&&o.change.slice(0,2).every(x=>x.includes('identity is immutable'))&&JSON.stringify(o.triggers)===JSON.stringify(['immutable_history:27','preserve_history_truncate:34']),'never changed or removed, by its own triggers');
  o.stage_key=one(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='pol.review_decision'::regclass AND conname='decision_default_stage_fk'`)?.d;
  ok(o.stage_key?.startsWith('FOREIGN KEY (tenant_id, stage_assignment_id, request_id, default_route_id) REFERENCES pol.approval_stage_assignment(tenant_id, id, request_id, default_route_id)'),'a review and its stage name the same route, by foreign key');
});

// ======================================================================== the request
let Q;
await test('EH-02',async(o,ok)=>{
  o.before=one(await admin`SELECT (SELECT count(*)::int FROM pol.settings_adoption WHERE tenant_id=${A.T}) s,(SELECT count(*)::int FROM pol.action_subject_kind WHERE tenant_id=${A.T}) k,
    (SELECT count(*)::int FROM pol.policy_version WHERE tenant_id=${A.T}) p,(SELECT count(*)::int FROM pol.default_approval_route WHERE tenant_id=${A.T}) d`);
  ok(Object.values(o.before).every(n=>n===0),'the workspace holds no setting, no registered action, no policy and no route yet');
  o.no_right=await refusal(()=>ask('nob',A));ok(o.no_right===AUTH,'without the right for the action there is no request');
  o.currency=[await refusal(()=>ask('buyer',A,{cur:'XTT'})),await refusal(()=>ask('buyer',A,{cur:'XXA'})),await refusal(()=>ask('buyer',A,{cur:'xts'}))];
  ok(o.currency.every(x=>x==='23514:review_currency_not_the_entitys'),'only the currency of an active legal entity of this workspace');
  o.entity=one(await admin`SELECT pol.entity_currency(${C.T},${C.R},'XTT') root, pol.entity_currency(${C.T},${EC.L},'XTT') other, pol.entity_currency(${C.T},${EC.L},'XTS') own`);
  ok(o.entity.root&&!o.entity.other&&o.entity.own,'at an entity only its own currency counts, at the root that of any of them');
  o.two=await refusal(()=>ask('buyer',A,{required:2}));ok(o.two==='23514:review_quorum_mismatch','a stated number other than one is refused');
  Q=await ask('buyer',A,{required:1});const s=await stage(Q.request_id);
  const [r]=await admin`SELECT * FROM pol.default_approval_route WHERE tenant_id=${A.T}`,[b]=await admin`SELECT route_policy_digest d, mode m FROM pol.review_intent_binding WHERE request_id=${Q.request_id}`;
  o.stage={key:s.stage_key,order:Number(s.stage_order),required:Number(s.required_reviewer_count),policy:s.policy_version_id,genesis:s.genesis_route_id,route:s.default_route_id===r.id,state:s.state};
  ok(s.stage_key==='review.1'&&Number(s.stage_order)===1&&Number(s.required_reviewer_count)===1&&s.policy_version_id===null&&s.genesis_route_id===null&&s.default_route_id===r.id&&s.state==='PENDING','one stage, one reviewer, the route named, no policy');
  ok(b.d===r.route_digest&&b.m==='REVIEW_ONLY','the request is bound to the route by its digest');
  const seen=(await as('rev1',tx=>tx`SELECT * FROM api.ui_review_queue(${S('rev1')},${A.T}::uuid,${A.R}::uuid)`)).find(x=>x.id===Q.request_id);
  o.queue=seen&&{route:seen.route_version_id===r.id,required:seen.required,amount:seen.amount,currency:seen.currency};
  ok(seen?.route_version_id===r.id&&seen.required===1&&seen.amount==='125.5'&&seen.currency==='XTS','the reviewer sees it in the queue, with its rule');
});

await test('EH-03',async(o,ok)=>{
  await A.grant('buyer','ReviewAction');
  o.self=await refusal(()=>vote('buyer',A,Q.request_id));ok(o.self==='23514:the requester cannot review their own request','the requester does not review');
  o.nob=await refusal(()=>vote('nob',A,Q.request_id));ok(o.nob===AUTH,'no right to review: 42501');
  o.early=await refusal(()=>enforce('buyer',A,Q));ok(o.early===BAD,'before the review the effect is held');
  const d=o.approve=await vote('rev1',A,Q.request_id);ok(d.stage_state==='APPROVED'&&d.request_state==='APPROVED','one independent approval is enough');
  const [r]=await admin`SELECT policy_version_id p, genesis_route_id g, default_route_id d, route_policy_digest h FROM pol.review_decision WHERE id=${d.decision_id}`;
  ok(r.p===null&&r.g===null&&r.d===(await stage(Q.request_id)).default_route_id&&r.h===X0.digest,'the review names the same rule');
  o.again=await refusal(()=>vote('rev2',A,Q.request_id));ok(o.again==='23514:review_stage_unavailable','a decided request takes no more reviews');
  const j=await ask('buyer',A);o.reject=await vote('rev1',A,j.request_id,'REJECT');o.rejected=await refusal(()=>enforce('buyer',A,j));
  ok(o.reject.request_state==='REJECTED'&&o.rejected===BAD,'a rejection ends it');
  // the console decides through api.review_action, with exactly what its queue shows
  const q=await ask('buyer',A),seen=async who=>(await as(who,tx=>tx`SELECT * FROM api.ui_review_queue(${S(who)},${A.T}::uuid,${A.R}::uuid)`)).find(x=>x.id===q.request_id),v=await seen('rev1'),st=await stage(q.request_id);
  const review=(who,decision,over={})=>{const i={route:v.route_version_id,...over};return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${q.request_id}::uuid,${decision}::text,'synthetic review'::text,'{}'::uuid[],
    ${v.request_version}::bigint,${v.stage_key}::text,${v.request_payload_hash}::text,${i.route}::uuid,${v.stage_assignment_id}::uuid,${key('rv')}::text)`.then(one));};
  o.console={other_rule:await refusal(()=>review('rev1','APPROVE',{route:uuid()})),self:await refusal(()=>review('buyer','APPROVE')),nob:await refusal(()=>review('nob','APPROVE')),seen:(await review('rev2','ACKNOWLEDGE')).request_status};
  ok(o.console.other_rule==='23514:route_version_mismatch'&&o.console.self==='42501:reviewer_not_independent'&&o.console.nob===AUTH&&o.console.seen==='SUBMITTED','the console names the exact rule, and the requester and people without the right are refused');
  const c=await review('rev1','APPROVE');const [cr]=await admin`SELECT default_route_id d, policy_version_id p, route_policy_digest h FROM pol.review_decision WHERE id=${c.review_id}`;
  o.console.approve=c.request_status;o.console.effect=(await enforce('buyer',A,q)).outcome;
  ok(c.request_status==='APPROVED'&&c.stage_state==='APPROVED'&&cr.d===st.default_route_id&&cr.p===null&&cr.h===X0.digest&&o.console.effect==='PERMITTED_WITH_APPROVAL','one approval in the console allows the effect');
});

await test('EH-04',async(o,ok)=>{
  o.none=await refusal(()=>enforce('buyer',A,Q,{request_id:null}));ok(o.none==='55000:HELD: effect_basis_not_native','without an approval nothing is allowed, whatever the amount');
  o.differs=[];for(const over of [{amount:'125.50'},{amount:'125.6'},{d:dig()},{action:HEAD}])o.differs.push(await refusal(()=>enforce('buyer',A,Q,over)));
  ok(o.differs.every(x=>x===BAD),'another amount, digest or action: held');
  o.currency=await refusal(()=>enforce('buyer',A,Q,{cur:'XTT'}));ok(o.currency==='C1E01:enforcement_held:CURRENCY_MISMATCH','another currency: held');
  o.reviewer=await refusal(()=>enforce('rev1',A,Q));ok(o.reviewer===BAD,'the reviewer does not carry it out');
  o.no_right=await refusal(()=>enforce('nob',A,Q));ok(o.no_right===AUTH,'nor does a person without the right');
  const s=await stage(Q.request_id),at=one(await admin`SELECT max(reviewed_at) at FROM pol.review_decision WHERE request_id=${Q.request_id}`).at;
  const valid=(min,rule=s.default_route_id)=>admin`SELECT pol.effect_approval_valid(${A.T},${A.R},${OPEN},${Q.request_id},${Q.d},${Q.amount},${Q.cur},${rule},${P.buyer},1440,true,${new Date(at.getTime()+min*60_000)}) v`.then(r=>r[0].v);
  o.window=[await valid(1439),await valid(1441)];ok(o.window[0]===true&&o.window[1]===false,'the approval counts for 24 hours');
  o.other_rule=[await valid(1,uuid()),await valid(1,null)];ok(o.other_rule.every(v=>v===false),'an approval counts only for the rule it was given under');
  const e=o.enforced=await enforce('buyer2',A,Q);
  const [row]=await admin`SELECT * FROM pol.effect_enforcement WHERE id=${e.enforcement_id}`;
  ok(e.outcome==='PERMITTED_WITH_APPROVAL'&&e.settings_version_id===null&&e.policy_version_id===s.default_route_id,'the caller gets the id of the rule');
  ok(row.default_route_id===s.default_route_id&&row.policy_version_id===null&&row.settings_version_id===null&&row.assignment_digest===X0.digest&&row.proposal_digest===X0.digest&&row.mandatory_review
    &&row.approval_request_id===Q.request_id&&row.actor_id===P.buyer2,'the enforcement names the route, no policy and no setting');
  o.twice=await refusal(()=>enforce('buyer2',A,Q));ok(o.twice.startsWith('23505:'),'an approval is used once');
});

// ======================================================================== a setting takes over
await test('EH-05',async(o,ok)=>{
  o.early=X0.earlyState;ok(o.early==='APPROVED'&&(await stage(X0.early.request_id)).default_route_id!==null,'an approval was given on the default route');
  o.stale=await refusal(()=>enforce('buyer',B,X0.early));ok(o.stale===BAD,'after the setting is adopted that approval no longer counts');
  await vote('rev1',B,X0.pend.request_id).catch(()=>{});o.pending=await refusal(()=>enforce('buyer',B,X0.pend));ok(o.pending===BAD,'nor does one that was still waiting');
  const q=await ask('buyer',B),s=await stage(q.request_id);
  ok(s.policy_version_id===X0.policy.policyVersionId&&s.default_route_id===null&&Number(s.required_reviewer_count)===2,'a new request goes to the setting: its policy, two reviewers');
  await vote('rev1',B,q.request_id);o.one=await refusal(()=>enforce('buyer',B,q));ok(o.one===BAD,'one reviewer is not enough any more');
  await vote('rev2',B,q.request_id);const e=await enforce('buyer',B,q),[row]=await admin`SELECT * FROM pol.effect_enforcement WHERE id=${e.enforcement_id}`;
  ok(e.policy_version_id===X0.policy.policyVersionId&&row.policy_version_id===X0.policy.policyVersionId&&row.default_route_id===null&&row.settings_version_id!==null,'the enforcement names the setting, as before this card');
  // the setting arrives between the effect and the commit: a synthetic adoption row, written past the triggers in the effect's own transaction
  const h=await approved('buyer',A,{action:HEAD});
  o.race=await refusal(()=>as('buyer',async tx=>{await enforceIn(tx,'buyer',A,h);await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pol.settings_adoption (id,tenant_id,scope_id,action_key,publication_id,assigned_scope_id,assignment_digest,adopted_by,authority_decision_id,observed_at)
      VALUES (${uuid()},${A.T},${A.R},${HEAD},${uuid()},${A.R},${hex('a')},${P.adopter},${uuid()},'1')`;await tx`SET LOCAL session_replication_role=origin`;},admin));
  ok(o.race==='C1E02:enforcement_revalidation_failed:SETTINGS_CHANGED','the commit reads the rule again');
  o.after=await refusal(()=>enforce('buyer',A,h));ok(o.after==='OK','nothing of the refused transaction stayed; the approval is still good');
});

await test('EH-06',async(o,ok)=>{
  await B.grant('revoker',K.REVOKE);await B.grant('revoker',K.RESUME);
  const end=kind=>as('revoker',tx=>tx`SELECT * FROM api.end_settings(${S('revoker')},${B.T}::uuid,${B.R}::uuid,${OPEN},${kind},'synthetic')`);
  const closed=async()=>[await refusal(()=>ask('buyer',B)),await refusal(()=>enforce('buyer',B,X0.early))];
  await end('SUSPEND');o.suspended=await closed();await end('RESUME');
  const [g]=await admin`SELECT id FROM iam.authority_grant WHERE tenant_id=${B.T} AND membership_id=${B.m.publisher} AND action_key=${K.PUBLISH}`;
  o.orphaned=await refusal(()=>admin.begin(async tx=>{await tx`UPDATE iam.authority_grant SET revoked_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp() WHERE id=${g.id}`;
    const n=one(await tx`SELECT (SELECT count(*)::int FROM pol.approval_rule_in_force(${B.T},${B.R},${OPEN},clock_timestamp()+interval '1 second')) n, pol.default_route_applies(${B.T},${OPEN}) d`);throw new Error('rule '+n.n+' default '+n.d);}));
  await end('REVOKE');o.revoked=await closed();
  for(const k of ['suspended','revoked'])ok(o[k][0]===ROUTE&&o[k][1]===MISSING,'a '+k+' setting leaves the action HELD, on both sides');
  ok(o.orphaned==='rule 0 default false','so does a setting whose publisher lost the right');
  const h=await approved('buyer',B,{action:HEAD});ok((await stage(h.request_id)).default_route_id!==null,'another action of the same workspace still has the default');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const L=one(await tx`SELECT id FROM iam.scope_registry WHERE tenant_id=${B.T} AND scope_kind='ENTITY'`).id;
    await tx`INSERT INTO pol.settings_adoption (id,tenant_id,scope_id,action_key,publication_id,assigned_scope_id,assignment_digest,adopted_by,authority_decision_id,observed_at)
      VALUES (${uuid()},${B.T},${L},${HEAD},${uuid()},${L},${hex('a')},${P.adopter},${uuid()},'1')`;});
  o.elsewhere=[await refusal(()=>ask('buyer',B,{action:HEAD})),await refusal(()=>enforce('buyer',B,h))];
  ok(o.elsewhere[0]===ROUTE&&o.elsewhere[1]===MISSING,'a setting adopted at another scope of the workspace closes the default too');
});

await test('EH-07',async(o,ok)=>{
  o.out={};for(const a of ['TransitionCapabilityAssignment','PublishBudget','SetAccountRole','SyntheticUnknownAction']){await A.grant('buyer',a);o.out[a]=await refusal(()=>ask('buyer',A,{action:a}));}
  ok(Object.values(o.out).every(x=>x===ROUTE),'a platform plan, a budget, a NONMONETARY and an unknown action keep needing a setting');
  o.kinds=await admin`SELECT g.action_key a, g.subject_kind k FROM iam.grantable_action g WHERE g.action_key IN ('TransitionCapabilityAssignment','PublishBudget') ORDER BY 1`;ok(o.kinds.length===2&&o.kinds.every(x=>x.k==='MONETARY'),'both exceptions are money actions of the registry');
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m.buyer},${OPEN},${EA.L},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
  o.entity=await refusal(()=>ask('buyer',A,{scope:EA.L}));ok(o.entity!=='OK','below the root there is no default');
  await A.grant('req','RegisterRuleDefinition');
  o.rule=one(await admin`SELECT count(*)::int n FROM pol.review_route(${A.T},${A.R},${hex('b')},clock_timestamp())`).n;ok(o.rule===0,'the route of rules themselves is unchanged: none without a policy or a genesis route');
  // the definitions the default serves: a method (133) and the chart of accounts (223, K-196), at the root, while the workspace never adopted a setting
  const serves=(X,scope,family,action='RegisterRuleDefinition')=>admin`SELECT pol.default_route_serves(${X.T}::uuid,${scope}::uuid,${action},${admin.json({family_key:family})}::jsonb) v`.then(r=>r[0].v);
  o.method=[await serves(A,A.R,'method_version_ref'),await serves(A,EA.L,'method_version_ref'),await serves(B,B.R,'method_version_ref'),await serves(A,A.R,'APPROVAL'),await serves(A,A.R,'account_definition_ref'),
    await serves(A,A.R,'method_version_ref','PublishPolicy'),await admin`SELECT pol.default_route_serves(${A.T}::uuid,${A.R}::uuid,'RegisterRuleDefinition','{}'::jsonb) v`.then(r=>r[0].v)];
  o.chart=[await serves(A,EA.L,'account_definition_ref'),await serves(B,B.R,'account_definition_ref')];ok(o.method.join()==='true,false,false,false,true,false,false'&&o.chart.join()==='false,false','only a method and the chart of accounts, only at the root, and not once any setting was adopted');
  await A.grant('buyer','PublishMasterAttribute');
  const typed=(who,X,a)=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${X.R}::uuid,${a}::text,'{"x":1}'::jsonb,'synthetic'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('t')}::text)`);
  o.typed=[await refusal(()=>typed('buyer',A,'SetAccountRole')),await refusal(()=>typed('buyer',A,'PublishMasterAttribute'))];
  ok(o.typed[0]==='OK'&&o.typed[1]===ROUTE,'an ordinary request without money is known without a registration, and still needs a policy to route its review; K-165 (164) serves a change of an account role');
});

await test('EH-08',async(o,ok)=>{
  const kind=(X,scope,a)=>admin`SELECT pol.action_kind_in_force(${X.T},${scope},${a}) k`.then(r=>r[0].k);
  o.fallback=[await kind(A,A.R,OPEN),await kind(A,A.R,'SetAccountRole'),await kind(A,EA.L,OPEN),await kind(A,C.R,OPEN),await kind(A,A.R,'SyntheticUnknownAction')];
  ok(JSON.stringify(o.fallback)===JSON.stringify(['MONETARY','NONMONETARY',null,null,null]),'without a row: the registry, at this tenant\'s root only');
  await C.grant('other',HEAD);await put(C,EC.L,HEAD,'MONETARY');
  o.elsewhere=[await kind(C,C.R,HEAD),await kind(C,EC.L,HEAD),await refusal(()=>ask('other',C,{action:HEAD}))];
  ok(o.elsewhere[0]===null&&o.elsewhere[1]==='MONETARY'&&o.elsewhere[2]===ROUTE,'a row for another scope decides alone: the root does not fall back');
  await C.grant('other','SetAccountRole');await put(C,C.R,'SetAccountRole','MONETARY');
  o.other_kind=await kind(C,C.R,'SetAccountRole');o.no_default=await refusal(()=>ask('other',C,{action:'SetAccountRole'}));
  ok(o.other_kind==='MONETARY'&&o.no_default===ROUTE,'a row of another kind decides the kind, and the default still asks the registry');
  const before=one(await admin`SELECT count(*)::int n FROM pol.action_subject_kind WHERE tenant_id=${B.T} AND action_key='SetAccountRole'`).n;await B.grant('buyer','SetAccountRole');
  o.unregistered=before;o.typed=await refusal(()=>as('buyer',tx=>tx`SELECT * FROM api.request_action(${S('buyer')},${B.T}::uuid,${B.R}::uuid,'SetAccountRole'::text,'{"x":1}'::jsonb,'synthetic'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('t')}::text)`));
  ok(before===0&&o.typed===ROUTE,'052 no longer asks for a registration');
});

// ======================================================================== the journal
const mode=await H.normalMode();
await test('EH-09',async(o,ok)=>{
  o.mode=mode.mode;
  const period=(E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`,account=(E,c,k)=>admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${E}::uuid,${c},${k},NULL::text) AS id`.then(r=>r[0].id);
  const now=new Date(),day=(k,d)=>new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+k,d)).toISOString().slice(0,10);
  await period(EA.E,day(-1,1),day(2,0));const inv=await account(EA.E,'1300','ASSET'),eq=await account(EA.E,'3900','EQUITY');
  const occ=async()=>{const id=uuid();await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
    VALUES (${id},${A.T},1,now(),now(),'synthetic.eh',${id},${hex('0')},${P.buyer},now(),now(),'RECORDED')`;return id;};
  // a synthetic business and site: every line of a journal names both
  const PV=uuid(),BZ=uuid(),SI=uuid(),from=new Date('2025-01-01T00:00:00Z');await A.grant('owner','CreateSite');const dec=await decideFor(admin,A,P)('owner','CreateSite');
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PV},1,now(),now(),${'b04eh-'+PV.slice(0,8)},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:hex('a'),effective_from:'2025-01-01T00:00:00Z',
      parameters:{profile_key:'b04eh-'+PV.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${BZ},${A.T},1,now(),now(),'Synthetic business',${PV},'ACTIVE',${'setup-b04eh-'+BZ.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${A.T},1,now(),now(),${BZ},${EA.E},${from},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${A.T},'BUSINESS',${EA.E},${BZ},${from},NULL)`;});
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${A.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${BZ},${'eh-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P.owner},${dec},${'k-eh-'+SI.slice(0,8)},${hex('0')})`;
  const lines=[{account_id:inv,side:'DEBIT',transaction_amount:'10',currency:'XTS',fx_rate:'1',business_id:BZ,site_id:SI},{account_id:eq,side:'CREDIT',transaction_amount:'10',currency:'XTS',fx_rate:'1',business_id:BZ,site_id:SI}];
  const post=async(rule,orig=null)=>admin`SELECT api._post_native_journal(${A.T}::uuid,${EA.E}::uuid,${await occ()}::uuid,'FIN_JOURNAL',${'synthetic:'+uuid().slice(0,8)},${rule}::uuid,now(),${orig?null:admin.json(lines)},${orig}::uuid) id`.then(r=>r[0].id);
  const row=id=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;return one(await tx`SELECT policy_version_id p, default_route_id d FROM fin.journal WHERE id=${id}`);});
  const route=one(await admin`SELECT id FROM pol.default_approval_route WHERE tenant_id=${A.T}`).id;
  const j=await post(route);o.default=await row(j);ok(o.default.p===null&&o.default.d===route,'a journal under the default route names it');
  const rev=await post(route,j);o.reversal=await row(rev);ok(o.reversal.d===route,'so does its reversal');
  o.unknown=await refusal(()=>post(uuid()));o.foreign=await refusal(async()=>post(one(await admin`SELECT id FROM pol.default_approval_route WHERE tenant_id=${B.T}`).id));o.none=await refusal(()=>post(null));
  ok(o.unknown.startsWith('23503:')&&o.foreign.startsWith('23503:')&&o.none==='23514:journal_request_invalid','an unknown rule, another tenant\'s route and no rule at all are refused');
  o.check=one(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname='journal_rule_exactly_one'`).d;ok(o.check.includes('num_nonnulls(policy_version_id, default_route_id) = 1'),'exactly one of the two');
});

// ======================================================================== the storage refuses by itself
await test('EH-10',async(o,ok)=>{
  const route=one(await admin`SELECT id FROM pol.default_approval_route WHERE tenant_id=${A.T}`).id;
  // a request without a stage: the stage of an open request, replaced by the planted one
  const plant=async(X,over,action=OPEN)=>{const r=uuid();const [s]=await admin`SELECT * FROM pol.action_request WHERE tenant_id=${X.T} AND action_key=${action} ORDER BY created_at DESC LIMIT 1`;
    return refusal(()=>admin.begin(async tx=>{await tx`INSERT INTO pol.action_request ${tx({...s,id:r,state:'SUBMITTED',version:1,created_at:tx`now()`,updated_at:tx`now()`,payload:tx.json(s.payload)})}`;
      await tx`INSERT INTO pol.approval_stage_assignment ${tx({id:uuid(),tenant_id:X.T,request_id:r,stage_key:'review.1',stage_order:1,required_reviewer_count:1,default_route_id:route,state:'PENDING',...over})}`;throw new Error('planted');}));};
  const G='23514:a default review stage requires a request the default route serves, without an adopted approval setting',routeB=one(await admin`SELECT id FROM pol.default_approval_route WHERE tenant_id=${B.T}`).id;
  o.good=await plant(A,{});o.two=await plant(A,{required_reviewer_count:2});o.key=await plant(A,{stage_key:'review.2'});o.order=await plant(A,{stage_order:2});o.state=await plant(A,{state:'APPROVED'});o.settled=await plant(B,{default_route_id:routeB});
  ok(o.good==='planted'&&[o.two,o.key,o.order,o.state,o.settled].every(x=>x===G),'a default stage: one reviewer, one stage, pending, and no adopted setting');
  // the request planted past its own guard, so that the stage's guard answers by itself
  const bare=(req,over={})=>refusal(()=>admin.begin(async tx=>{const [s]=await tx`SELECT * FROM pol.action_request WHERE id=${Q.request_id}`,r=uuid();await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pol.action_request ${tx({...s,id:r,payload:tx.json(s.payload),state:'SUBMITTED',...req})}`;if(!over.replica)await tx`SET LOCAL session_replication_role=origin`;delete over.replica;
    await tx`INSERT INTO pol.approval_stage_assignment ${tx({id:uuid(),tenant_id:A.T,request_id:r,stage_key:'review.1',stage_order:1,required_reviewer_count:1,default_route_id:route,state:'PENDING',...over})}`;throw new Error('planted');}));
  await put(A,A.R,'PublishRFQ','NONMONETARY');
  o.bare=[await bare({}),await bare({state:'APPROVED'}),await bare({action_key:'PublishRFQ'}),await bare({},{replica:true,default_route_id:null})];
  ok(o.bare[0]==='planted'&&o.bare[1]===G&&o.bare[2]===G&&o.bare[3].includes('stage_basis_exactly_one'),'a decided request, an action registered without money and a stage without any rule are refused by the stage itself');
  const direct=over=>refusal(()=>admin.begin(async tx=>{const [s]=await tx`SELECT * FROM pol.action_request WHERE id=${Q.request_id}`;
    await tx`INSERT INTO pol.action_request ${tx({...s,id:uuid(),version:1,state:'SUBMITTED',created_at:tx`now()`,updated_at:tx`now()`,payload:tx.json(s.payload),...over})}`;throw new Error('planted');}));
  o.request=[await direct({}),await direct({action_key:'SyntheticUnknownAction'})];
  ok(o.request[0]==='planted'&&o.request[1]==='55000:qualified native POL writer unavailable for this action','the request guard reads the same kind: an unknown action has none');
  o.none=await plant(A,{default_route_id:null});ok(o.none!=='planted','a stage without any rule is refused');
  const d=over=>refusal(()=>admin.begin(async tx=>{const [x]=await tx`SELECT * FROM pol.review_decision WHERE request_id=${Q.request_id}`;await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pol.review_decision ${tx({...x,id:uuid(),version:9,reviewer_id:P.rev2,...over})}`;throw new Error('planted');}));
  o.decision=[await d({}),await d({default_route_id:null}),await d({policy_version_id:uuid()})];ok(o.decision[0]==='planted'&&o.decision.slice(1).every(x=>x.startsWith('23514:')),'a review names exactly one rule');
  const f=over=>refusal(()=>admin.begin(async tx=>{const [x]=await tx`SELECT * FROM pol.effect_enforcement WHERE approval_request_id=${Q.request_id}`;await tx`SET LOCAL session_replication_role=replica`;
    delete x.xact_id;await tx`INSERT INTO pol.effect_enforcement ${tx({...x,id:uuid(),effect_digest:dig(),approval_request_id:uuid(),...over})}`;throw new Error('planted');}));
  o.enforcement=[await f({}),await f({default_route_id:null}),await f({policy_version_id:uuid()}),await f({settings_version_id:uuid()}),await f({outcome:'PERMITTED_BELOW_THRESHOLD',approval_request_id:null,mandatory_review:false}),await f({mandatory_review:false})];
  ok(o.enforcement[0]==='planted'&&o.enforcement.slice(1).every(x=>x.startsWith('23514:')),'an enforcement names exactly one rule, and on the default route always an approval');
  // a review through the guard: the stage is on the default route, the review names a policy of the same workspace
  const p=await ask('buyer',A);const s=await stage(p.request_id);
  const guard=over=>refusal(()=>admin.begin(async tx=>{const [x]=await tx`SELECT * FROM pol.review_decision WHERE request_id=${Q.request_id}`,[b]=await tx`SELECT * FROM pol.review_intent_binding WHERE request_id=${p.request_id}`;
    await tx`INSERT INTO pol.review_decision ${tx({...x,id:uuid(),version:1,request_id:p.request_id,stage_assignment_id:s.id,request_payload_digest:b.intent_payload_digest,route_policy_digest:b.route_policy_digest,reviewed_at:tx`clock_timestamp()`,...over})}`;
    throw new Error('planted');}));
  const IND='23514:review requires an independent, currently authorized reviewer, a pending stage and the exact request binding';
  o.guard=[await guard({}),await guard({reviewer_id:P.buyer}),await guard({default_route_id:routeB}),await guard({reviewer_id:P.nob})];
  ok(o.guard[0]==='planted'&&o.guard.slice(1).every(x=>x===IND),'the review guard holds for the default route as for a policy');
});

await test('EH-11',async(o,ok)=>{
  const n=()=>admin`SELECT count(*)::int n FROM pol.default_approval_route WHERE tenant_id=${C.T}`.then(r=>r[0].n);o.before=await n();
  const s1=session(),s2=session();
  try{let go;const gate=new Promise(r=>{go=r;});
    const first=as('other',async tx=>{const q=await askIn(tx,'other',C);go();await new Promise(r=>setTimeout(r,700));return q;},s1);await gate;
    const second=as('other',tx=>askIn(tx,'other',C),s2);const [a,b]=await Promise.all([first,second]);
    o.same=(await stage(a.request_id)).default_route_id===(await stage(b.request_id)).default_route_id;}finally{await s1.end();await s2.end();}
  ok(o.before===0&&o.same&&await n()===1,'both requests stand on one row');
  const q=await approved('other',C);
  o.other_tenant=[await refusal(()=>enforce('buyer',A,q,{scope:A.R})),await refusal(()=>vote('rev2',A,q.request_id))];
  ok(o.other_tenant[0]===BAD&&o.other_tenant[1]===AUTH,'a request of another workspace is neither usable nor reviewable here');
  ok((await enforce('other',C,q)).outcome==='PERMITTED_WITH_APPROVAL','and it serves its own');
});
notRun('EH-12','Not possible in this suite',['the whole path of a command on the default route: the suite of each command (C-024, C-025: K-138, E4)','PublishBudget and TransitionCapabilityAssignment keep needing a setting until their own cards']);
await finish('b04_eh_postgres');
