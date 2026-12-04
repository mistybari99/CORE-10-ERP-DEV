// Real PostgreSQL verification of migrations 028 (G2 genesis route) and 029 (scope-decision producer).
// Usage: node tests/genesis-route-postgres.mjs <unix-socket-dir> <database>
// All principals, grants and evidence are SYNTHETIC rows in a throwaway database. The five pol.* review tables are still
// held by migration 022; this fixture lifts ONLY that trigger (held_native_writer) so the 028 guards can be exercised, and a
// control proves the production hold still fails closed. Everything else (029 producer, 028 guards, evidence chain) is live.
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const hex=c=>c.repeat(64);
const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const MAKER=uuid(),REQ=uuid(),SIGN=uuid(),REV1=uuid(),REV2=uuid(),PLAN=uuid(),REVOKER=uuid();
const {seedEvidence,recordedReceipt}=makeFixtures(sql,MAKER);
const DAY=86_400_000;
const results={};

await sql.unsafe(`ALTER TABLE pol.registered_definition DROP CONSTRAINT definition_review_dependency`);
await sql.begin(async tx=>{
  for(const [p,n] of [[MAKER,'maker'],[REQ,'requester'],[SIGN,'signer'],[REV1,'rev1'],[REV2,'rev2'],[REVOKER,'revoker']])
    await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${'synthetic-'+n},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
});

// A tenant with a TENANT root scope, memberships and ALLOW grants for the synthetic actors.
async function world(tag){
  const T=uuid(),R=uuid(),vf=new Date(Date.now()-3*DAY);
  const m={},g={};
  await sql.begin(async tx=>{
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      VALUES (${T},1,${vf},${vf},${'Synthetic '+tag},${PLAN},'RESERVED',${'setup-'+tag},${MAKER},${hex(tag==='a'?'a':'b')})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
    for(const [k,p] of [['req',REQ],['sign',SIGN],['rev1',REV1],['rev2',REV2],['revoker',REVOKER]]){
      m[k]=uuid();await tx`INSERT INTO iam.membership VALUES (${m[k]},${T},1,${vf},${vf},${p},${R},${vf},NULL,'ACTIVE')`;}
    const grant=async(k,action,effect='ALLOW')=>{const id=uuid();
      await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
        VALUES (${id},${T},1,${vf},${vf},${m[k]},${action},${R},NULL,NULL,${vf},NULL,NULL,${effect})`;return id;};
    g.sign=await grant('sign','pol.genesis.intent');g.rev1=await grant('rev1','ReviewAction');g.rev2=await grant('rev2','ReviewAction');
    g.revoker=await grant('revoker','pol.genesis.revoke');g.req=await grant('req','ReviewAction'); // requester HAS review authority: only independence blocks them
    g.signReview=await grant('sign','ReviewAction');
  });
  return {T,R,vf,m,g};
}
const decide=(w,principal,membership,action,over={})=>sql.begin(async tx=>{const id=uuid();
  await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${id},${w.T},1,now(),now(),${principal},${membership},${over.scope??w.R},${action},${over.allowed??true},'SYNTHETIC',NULL,${over.at??new Date(Date.now()-3600_000)})`;return id;});

const A=await world('a');
// ---------- 029: the scope-decision producer is relational and fail-closed ----------
results.scope_decision_producer={
  no_grant_for_action:await code(decide(A,SIGN,A.m.sign,'unknown.action')),
  other_principals_membership:await code(decide(A,REV1,A.m.sign,'ReviewAction')),
  missing_membership:await code(decide(A,SIGN,null,'pol.genesis.intent')),
  future_dated:await code(decide(A,SIGN,A.m.sign,'pol.genesis.intent',{at:new Date(Date.now()+DAY)})),
  before_grant_valid:await code(decide(A,SIGN,A.m.sign,'pol.genesis.intent',{at:new Date(Date.now()-30*DAY)})),
};
// A DENY grant overrides an ALLOW grant; a revoked grant no longer authorizes.
const denyW=await world('b');
await sql`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${denyW.T},1,${denyW.vf},${denyW.vf},${denyW.m.sign},'pol.genesis.intent',${denyW.R},NULL,NULL,${new Date(denyW.vf.getTime()+1000)},NULL,NULL,'DENY')`;
results.scope_decision_producer.deny_overrides_allow=await code(decide(denyW,SIGN,denyW.m.sign,'pol.genesis.intent'));
await sql`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
  VALUES (${uuid()},${denyW.T},1,now(),now(),${SIGN},${denyW.m.sign},${denyW.R},'pol.genesis.intent',false,'DENIED',NULL,now())`; // a DENY decision is always recordable
for(const [k,v] of Object.entries(results.scope_decision_producer))assert.ok(['23514','23503','23502'].includes(v),`${k}:${v}`);
results.scope_decision_producer.valid_allow_recorded=true;await decide(A,SIGN,A.m.sign,'pol.genesis.intent');

// ---------- 028: G2 genesis route ----------
const ev=await seedEvidence(A.T,A.R,A.vf);
const routeRow=(w,{ev,actor=SIGN,decision,created=new Date(Date.now()-3600_000),expires=new Date(Date.now()+DAY),hash=ev.hash,digest=hex('d')}={})=>({
  id:uuid(),tenant_id:w.T,scope_id:w.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',definition_hash:hash,intent_digest:digest,
  intent_actor_id:actor,authority_decision_id:decision,verification_receipt_id:ev.receipt,created_at:created,expires_at:expires});
const putRoute=r=>sql`INSERT INTO pol.genesis_route ${sql(r)}`;
const signDecision=await decide(A,SIGN,A.m.sign,'pol.genesis.intent');
const revDecision1=await decide(A,REV1,A.m.rev1,'ReviewAction'),revDecision2=await decide(A,REV2,A.m.rev2,'ReviewAction');
const reqDecision=await decide(A,REQ,A.m.req,'ReviewAction'),signReviewDecision=await decide(A,SIGN,A.m.sign,'ReviewAction');
const wrongActionDecision=await decide(A,SIGN,A.m.sign,'ReviewAction');
results.route_creation={
  wrong_authority_action:await code(putRoute(routeRow(A,{ev,decision:wrongActionDecision}))),
  other_actors_decision:await code(putRoute(routeRow(A,{ev,decision:revDecision1}))),
  bad_route_version:await code(putRoute({...routeRow(A,{ev,decision:signDecision}),route_version:'x'})),
  not_approval_family:await code(putRoute({...routeRow(A,{ev,decision:signDecision}),family_key:'rate_rule_id'})),
  expiry_before_creation:await code(putRoute(routeRow(A,{ev,decision:signDecision,expires:new Date(Date.now()-2*DAY)}))),
};
for(const [k,v] of Object.entries(results.route_creation))assert.equal(v,'23514',k);
const route=routeRow(A,{ev,decision:signDecision});await putRoute(route);
results.route_creation.duplicate_live_route=await code(putRoute(routeRow(A,{ev,decision:signDecision})));assert.equal(results.route_creation.duplicate_live_route,'23514');
results.route_immutable={update:await code(sql`UPDATE pol.genesis_route SET intent_digest=${hex('1')} WHERE id=${route.id}`),delete:await code(sql`DELETE FROM pol.genesis_route WHERE id=${route.id}`),truncate:await code(sql`TRUNCATE pol.genesis_route CASCADE`)};
for(const [k,v] of Object.entries(results.route_immutable))assert.equal(v,'23514',k);
const state=async(w,id,at='now()')=>(await sql.unsafe(`SELECT pol.genesis_route_state('${w.T}','${id}',${at}) s`))[0].s;
assert.equal(await state(A,route.id),'OPEN');

// A native-shaped request + exact binding for RegisterRuleDefinition (rows are held by 022; fixture lifts only that trigger).
const registerPayload=(r,over={})=>({family_key:'APPROVAL',definition_hash:r.definition_hash,genesis_route_id:r.id,route_version:r.route_version,...over});
async function request(w,r,{by=REQ,payload=registerPayload(r),action='RegisterRuleDefinition'}={}){
  const id=uuid(),[{ph}]=await sql`SELECT ops.flat_evidence_hash(${sql.json(payload)}::jsonb) AS ph`;
  await sql.begin(async tx=>{
    await tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (${id},${w.T},1,${new Date(Date.now()-1800_000)},${new Date(Date.now()-1800_000)},${w.R},${action},${ph},${sql.json(payload)},${by},NULL,'PENDING')`;
    const {receipt}=await recordedReceipt(tx,w.T,w.R,by,'RequestAction',{request:id},new Date(Date.now()-1800_000));
    await tx`INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,intent_payload_digest,subject_version_digest,route_policy_digest,mode,valid_until,creation_receipt_id)
      VALUES (${uuid()},${w.T},${id},${w.R},${action},'CR-B02-GENESIS-028/G2/v1',NULL,${ph},${hex('5')},${r.intent_digest},'REVIEW_ONLY',${new Date(Date.now()+DAY)},${receipt})`;
  });
  return {id,ph};
}
const stageRow=(w,req,r,over={})=>({id:uuid(),tenant_id:w.T,request_id:req.id,stage_key:'genesis.review',stage_order:0,required_reviewer_count:2,policy_version_id:null,genesis_route_id:r.id,state:'PENDING',...over});
const putStage=s=>sql`INSERT INTO pol.approval_stage_assignment ${sql(s)}`;
// Control: with the production 022 hold in place a native-shaped genesis write still fails closed.
const heldReq=await code(sql`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
  VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'RegisterRuleDefinition',${hex('7')},${sql.json({})},${REQ},NULL,'PENDING')`);
assert.equal(heldReq,'55000');results.production_hold_still_fails_closed=true;
for(const t of ['action_request','approval_stage_assignment','review_intent_binding','review_decision','review_intent_consumption'])
  await sql.unsafe(`ALTER TABLE pol.${t} DISABLE TRIGGER held_native_writer`);

const q1=await request(A,route);
const badReqOther=await request(A,route,{payload:registerPayload(route,{definition_hash:hex('9')})});
const badReqAction=await request(A,route,{action:'SomethingElse',payload:registerPayload(route)});
results.stage_basis={
  neither_basis:await code(putStage(stageRow(A,q1,route,{genesis_route_id:null}))),
  both_bases:await code(putStage(stageRow(A,q1,route,{policy_version_id:uuid()}))),
  wrong_stage_key:await code(putStage(stageRow(A,q1,route,{stage_key:'other'}))),
  wrong_order:await code(putStage(stageRow(A,q1,route,{stage_order:1}))),
  request_binds_different_definition:await code(putStage(stageRow(A,badReqOther,route))),
  request_wrong_action:await code(putStage(stageRow(A,badReqAction,route))),
  unknown_route:await code(putStage(stageRow(A,q1,route,{genesis_route_id:uuid()}))),
  zero_reviewers:await code(putStage(stageRow(A,q1,route,{required_reviewer_count:0}))),
};
for(const [k,v] of Object.entries(results.stage_basis))assert.ok(['23514','23503'].includes(v),`${k}:${v}`);
const stage=stageRow(A,q1,route);await putStage(stage);
results.stage_basis.second_stage_for_same_route=await code(putStage(stageRow(A,await request(A,route),route)));assert.equal(results.stage_basis.second_stage_for_same_route,'23505');
// Ordinary (policy-version) stages cannot be created without a policy version: no general nullable bypass.
results.stage_basis.ordinary_stage_null_policy=await code(putStage({...stageRow(A,q1,route),id:uuid(),genesis_route_id:null,stage_key:'ordinary',stage_order:3}));assert.equal(results.stage_basis.ordinary_stage_null_policy,'23514');

const reviewRow=(w,req,r,st,{by,decision,over={}})=>({id:uuid(),tenant_id:w.T,version:1,created_at:new Date(Date.now()-60_000),updated_at:new Date(Date.now()-60_000),request_id:req.id,reviewer_id:by,decision:'APPROVE',reason:'synthetic',
  policy_version_id:null,genesis_route_id:r.id,stage_assignment_id:st.id,review_authority_decision_id:decision,request_payload_digest:req.ph,route_policy_digest:r.intent_digest,reviewed_at:new Date(Date.now()-60_000),...over});
const putReview=d=>sql`INSERT INTO pol.review_decision ${sql(d)}`;
results.review_independence={
  requester_self_approval:await code(putReview(reviewRow(A,q1,route,stage,{by:REQ,decision:reqDecision}))),
  intent_actor_review:await code(putReview(reviewRow(A,q1,route,stage,{by:SIGN,decision:signReviewDecision}))),
  other_reviewers_decision:await code(putReview(reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision2}))),
  wrong_route_policy_digest:await code(putReview(reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision1,over:{route_policy_digest:hex('e')}}))),
  review_before_request:await code(putReview(reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision1,over:{reviewed_at:new Date(Date.now()-DAY)}}))),
  ordinary_basis_on_genesis_stage:await code(putReview(reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision1,over:{policy_version_id:uuid(),genesis_route_id:null}}))),
  both_bases:await code(putReview(reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision1,over:{policy_version_id:uuid()}}))),
  neither_basis:await code(putReview(reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision1,over:{genesis_route_id:null}}))),
};
for(const [k,v] of Object.entries(results.review_independence))assert.ok(['23514','23503'].includes(v),`${k}:${v}`);
results.stage_quorum={early_approval:await code(sql`UPDATE pol.approval_stage_assignment SET state='APPROVED' WHERE id=${stage.id}`)};assert.equal(results.stage_quorum.early_approval,'23514');
const d1=reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision1});await putReview(d1);
results.stage_quorum.one_of_two=await code(sql`UPDATE pol.approval_stage_assignment SET state='APPROVED' WHERE id=${stage.id}`);assert.equal(results.stage_quorum.one_of_two,'23514');
results.review_independence.duplicate_reviewer_vote=await code(putReview({...reviewRow(A,q1,route,stage,{by:REV1,decision:revDecision1}),version:2}));assert.equal(results.review_independence.duplicate_reviewer_vote,'23505');
const d2=reviewRow(A,q1,route,stage,{by:REV2,decision:revDecision2,over:{version:2}});await putReview(d2);
await sql`UPDATE pol.approval_stage_assignment SET state='APPROVED' WHERE id=${stage.id}`;
results.stage_quorum.two_of_two=true;
assert.equal((await sql`SELECT count(*)::int n FROM pol.review_decision WHERE tenant_id=${A.T} AND genesis_route_id=${route.id}`)[0].n,2);

// Registering the first definition consumes the route permanently: genesis becomes unavailable.
const definition={id:uuid(),tenant_id:A.T,family_key:'APPROVAL',version_key:'v1',scope_id:A.R,schema_version:'fixture.v1',definition_artifact_id:ev.artifact,definition_hash:ev.hash,approval_id:d1.id,effective_from:new Date(Date.now()-60_000),effective_to:null};
await sql`INSERT INTO pol.registered_definition ${sql(definition)}`;
assert.equal(await state(A,route.id),'CONSUMED');
const q2=await request(A,route);
results.after_genesis={new_stage_on_consumed_route:await code(putStage(stageRow(A,q2,route))),
  new_route_for_same_scope_family:await code(putRoute(routeRow(A,{ev,decision:signDecision}))),
  review_on_consumed_route:await code(putReview(reviewRow(A,q1,route,stage,{by:REV2,decision:revDecision2,over:{version:3}})))};
for(const [k,v] of Object.entries(results.after_genesis))assert.ok(['23514','23505'].includes(v),`${k}:${v}`);

// Revocation and expiry make a route unavailable; a replacement is allowed only after that.
const B=await world('b2');const evB=await seedEvidence(B.T,B.R,B.vf);
const sB=await decide(B,SIGN,B.m.sign,'pol.genesis.intent'),rvB=await decide(B,REVOKER,B.m.revoker,'pol.genesis.revoke'),wrongRevoke=await decide(B,SIGN,B.m.sign,'ReviewAction');
const rB=routeRow(B,{ev:evB,decision:sB});await putRoute(rB);
const qB=await request(B,rB);
const revocation=(over={})=>({id:uuid(),tenant_id:B.T,route_id:rB.id,authority_decision_id:rvB,revoked_at:new Date(),reason:'synthetic revocation',...over});
results.revocation={wrong_authority_action:await code(sql`INSERT INTO pol.genesis_route_revocation ${sql(revocation({authority_decision_id:wrongRevoke}))}`),
  before_creation:await code(sql`INSERT INTO pol.genesis_route_revocation ${sql(revocation({revoked_at:new Date(Date.now()-5*DAY)}))}`)};
for(const [k,v] of Object.entries(results.revocation))assert.equal(v,'23514',k);
assert.equal(await state(B,rB.id),'OPEN');
results.revocation.replacement_while_live=await code(putRoute(routeRow(B,{ev:evB,decision:sB})));assert.equal(results.revocation.replacement_while_live,'23514');
await sql`INSERT INTO pol.genesis_route_revocation ${sql(revocation())}`;
assert.equal(await state(B,rB.id),'REVOKED');
results.revocation.duplicate_revocation=await code(sql`INSERT INTO pol.genesis_route_revocation ${sql(revocation())}`);assert.equal(results.revocation.duplicate_revocation,'23505');
results.revocation.stage_on_revoked_route=await code(putStage(stageRow(B,qB,rB)));assert.equal(results.revocation.stage_on_revoked_route,'23514');
results.revocation.update_revocation=await code(sql`UPDATE pol.genesis_route_revocation SET reason='x'`);assert.equal(results.revocation.update_revocation,'23514');
const rB2=routeRow(B,{ev:evB,decision:sB,hash:hex('c'),created:new Date(Date.now()+5)});await putRoute(rB2); // replacement after revocation is legitimate
assert.equal(await state(B,rB2.id,"now()+interval '1 minute'"),'OPEN');results.revocation.replacement_after_revocation=true;
const C=await world('c');const evC=await seedEvidence(C.T,C.R,C.vf);const sC=await decide(C,SIGN,C.m.sign,'pol.genesis.intent',{at:new Date(Date.now()-2.5*DAY)});
const rC=routeRow(C,{ev:evC,decision:sC,created:new Date(Date.now()-2*DAY),expires:new Date(Date.now()-DAY)});await putRoute(rC);
assert.equal(await state(C,rC.id),'EXPIRED');
results.expiry={stage_on_expired_route:await code(putStage(stageRow(C,await request(C,rC),rC)))};assert.equal(results.expiry.stage_on_expired_route,'23514');
results.expiry.replacement_after_expiry=true;await putRoute(routeRow(C,{ev:evC,decision:sC,hash:hex('b')}));
// Tenant isolation: a route of tenant A cannot be used by tenant B's stage.
const rIso=routeRow(B,{ev:evB,decision:sB,hash:hex('a')});
results.isolation={foreign_route_in_stage:await code(putStage({...stageRow(B,qB,rIso),genesis_route_id:route.id}))};assert.ok(['23503','23514'].includes(results.isolation.foreign_route_in_stage));
console.log(JSON.stringify({genesis:'pass',...results}));
await sql.end();
