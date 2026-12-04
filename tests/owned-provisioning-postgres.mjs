// Real PostgreSQL verification of migration 025 + the concrete OWNED_EMPIRE provisioning store.
// Usage: node tests/owned-provisioning-postgres.mjs <unix-socket-dir> <database>
// All actors, grants, approvals and the qualification below are SYNTHETIC stand-ins in a throwaway
// database; none is, or may become, real operational authority. Seeding uses replica role ONLY for
// rows whose real producers (native custody, grants, decisions) do not exist yet.
import assert from 'node:assert/strict';
import {randomUUID as uuid,createHash} from 'node:crypto';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {classificationSubjectKind as kind,classificationIntentVersion as intentVersion,classificationSubjectDigest,
  buildInitialOwnedClassificationSubject} from '../src/initial-owned-classification.ts';
import {createNativeReviewCoordinator} from '../src/native-review-transaction.ts';
import {createPostgresReviewStore} from '../src/native-review-postgres.ts';
import {createOwnedProvisioningCoordinator} from '../src/owned-provisioning-transaction.ts';
import {createPostgresOwnedProvisioningStore} from '../src/owned-provisioning-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:8,onnotice:()=>{}});
const results={};
const why=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const reasons={};
const MAKER=uuid(),R1=uuid(),R2=uuid(),PLAN=uuid(),ADMIN_GRANT=uuid();
const hex=c=>c.repeat(64);
const nowMicros=()=>BigInt(Date.now())*1000n;
const caps=['cap.alpha','cap.beta'];

await sql.unsafe(`ALTER TABLE pol.policy_version DROP CONSTRAINT policy_version_publication_proof_dependency`);
await sql.unsafe(`ALTER TABLE pol.registered_definition DROP CONSTRAINT definition_review_dependency`);
for(const t of ['action_request','approval_stage_assignment','review_intent_binding','review_decision','review_intent_consumption'])
  await sql.unsafe(`ALTER TABLE pol.${t} DISABLE TRIGGER held_native_writer`);
await sql.begin(async tx=>{
  await tx`INSERT INTO iam.principal VALUES (${MAKER},1,now(),now(),'synthetic-maker','ACTIVE'),(${R1},1,now(),now(),'synthetic-r1','ACTIVE'),(${R2},1,now(),now(),'synthetic-r2','ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
});

const provisionWire=(tag,over={})=>{const payload={tenant_name:`Synthetic ${tag}`,owner_principal_id:MAKER,plan_version_id:PLAN,setup_key:`setup-${tag}`,
  tenant_class:'OWNED_EMPIRE',activation_review_id:uuid(),...over};
  return {envelope:{command_id:uuid(),action:'ProvisionTenant',contract_version:'0.3-audit-candidate',idempotency_key:`prov-${tag}`,
    occurred_at:'2026-12-04T00:00:00Z',correlation_id:uuid(),channel:'API',payload_hash:semanticHash(payload)},payload};};
const wireDigest=w=>semanticHash({envelope:w.envelope,payload:w.payload});
const ctxs=new Map();   // setup_key -> scenario context consumed by the synthetic qualification
const provisioning=createOwnedProvisioningCoordinator(createPostgresOwnedProvisioningStore(sql),{
  async bootstrap(tx,auth,w){return {actorId:MAKER,authorityDecisionId:uuid(),activationReviewId:w.payload.activation_review_id,requestDigest:wireDigest(w),
    authorityRevisionDigest:hex('9'),observedAt:String(nowMicros()-10_000_000n),validUntil:String(nowMicros()+600_000_000n)};},
  async revalidateReservation(){return true;},
  async application(tx,auth,w,r){const c=ctxs.get(w.payload.setup_key);if(!c||!c.nativeReview)return null;
    const b={actorId:MAKER,authorityDecisionId:uuid(),activationReviewId:w.payload.activation_review_id,requestDigest:wireDigest(w),authorityRevisionDigest:hex('9'),
      observedAt:String(nowMicros()-1_000_000n),validUntil:String(nowMicros()+600_000_000n),custody:c.custody,nativeReview:c.nativeReview,
      capabilities:c.capabilities??caps,capabilityEvidenceDigest:hex('8')};return c.mutate?c.mutate(b):b;},
  async revalidateApplication(){return true;},
});

// Legitimate evidence chain (triggers ON, no replica role): intent -> artifact -> provenance -> evidence receipt, each bound to its
// RECORDED no-effect command receipt by ops.bind_evidence_source. This is the real B01 producer path used for the publication proof.
async function seedEvidence(T,R,validFrom){
  const bytes=Buffer.from('{"type":"object","additionalProperties":false}'),h=createHash('sha256').update(bytes).digest('hex');
  const at=new Date(Math.ceil(validFrom.getTime()/1000)*1000),iso=d=>d.toISOString().replace(/\.\d+Z$/,'Z');
  const intent=uuid(),artifact=uuid(),prov=uuid(),receipt=uuid(),ref=`${T}/${artifact}`;
  await sql.begin(async tx=>{
    const src=async(action,contract,payload,result)=>{
      const occ=uuid(),rcp=uuid(),[{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(payload)}::jsonb) AS ph`;
      await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES(${occ},${T},1,${at},${at},'evidence-test',${rcp},${ph},${MAKER},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
      await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
        VALUES(${rcp},${T},1,${at},${at},${occ},${action},${rcp},${ph},'RECORDED',${MAKER},${R},${contract},${uuid()},${tx.json(result)},'[]','{}')`;
      return rcp;
    };
    let p={scope_id:R,intent_kind:'RULE_DEFINITION',intent_key:'rule-fixture',target_key:'APPROVAL',version_key:'v1',target_digest:h,expires_at:iso(new Date(at.getTime()+86400000))};
    let r=await src('OpenEvidenceIntent','0.11-part02-e10-design-candidate',p,{intent_id:intent});
    await tx`INSERT INTO ops.evidence_intent(id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,source_receipt_id,source_payload)
      VALUES(${intent},${T},${R},'RULE_DEFINITION','rule-fixture','APPROVAL','v1',${h},${new Date(at.getTime()+86400000)},${r},${tx.json(p)})`;
    await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${artifact},${T},1,${at},${at},${ref},${h},'application/json',${at},'QUARANTINED',${bytes})`;
    p={scope_id:R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),source_description:'Synthetic rule fixture'};
    r=await src('RegisterEvidenceArtifact','0.24r-evidence-pair-design',p,{artifact_id:artifact,content_hash:h,status:'QUARANTINED'});
    await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES(${prov},${T},${artifact},${R},${r},'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',${intent},${h},'QUARANTINED',${tx.json(p)})`;
    await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id) VALUES(${uuid()},${T},${prov},${intent})`;
    p={subject_kind:'ops.evidence_artifact',subject_id:artifact,environment:'DESIGN',artifact_hash:h,test_id:'rule.plan',result:'NOT_RUN',artifact_ref:artifact};
    r=await src('RecordEvidence','0.4-semantic-audit-candidate',p,{evidence_receipt_id:receipt});
    await tx`INSERT INTO aud.evidence_receipt(id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,source_payload)
      VALUES(${receipt},${T},1,${at},${at},${artifact},'DESIGN','rule.plan',${h},'NOT_RUN',${artifact},'ops.evidence_artifact',${R},${r},${tx.json(p)})`;
  });
  return {receipt,artifact,hash:h};
}

// Reserve -> seed native proofs -> two-stage... one-stage two-reviewer APPROVE review -> ready for provisioning.
async function prepare(tag,{votes=2,validMs=600_000,wire=provisionWire(tag),noReview=false}={}){
  const reservation=await provisioning.reserve(wire,'platform');
  const T=reservation.root.tenant_id,R=reservation.root.id,[{valid_from}]=await sql`SELECT valid_from FROM iam.scope_registry WHERE id=${R}`;
  const ids={portfolio:uuid(),membership:uuid(),policy:uuid(),m:[uuid(),uuid(),uuid()],d:[uuid(),uuid()],g:[uuid(),uuid()],member2:uuid()};
  const AG=uuid(),IG=uuid(),RD=uuid(),ev=noReview?null:await seedEvidence(T,R,valid_from);
  await sql.begin(async tx=>{
    await tx.unsafe('SET LOCAL session_replication_role=replica');
    for(const [g,cap] of [[AG,'fixture.registrar'],[IG,'fixture.independent.reviewer']])await tx`INSERT INTO sas.platform_authority_grant VALUES (${g},${MAKER},${cap},'TENANT',${T},${valid_from},NULL,'ACTIVE',${hex('a')},NULL)`;
    await tx`INSERT INTO sas.owned_portfolio VALUES (${ids.portfolio},${'pf-'+tag},${hex('b')},${AG},'CERTIFIED')`;
    await tx`INSERT INTO sas.owned_portfolio_membership VALUES (${ids.membership},${ids.portfolio},${T},${valid_from},NULL,${hex('c')},${AG},${IG},'CERTIFIED',NULL)`;
    // A different, earlier (ended) certified membership: only one open membership may exist per tenant.
    await tx`INSERT INTO sas.owned_portfolio_membership VALUES (${ids.member2},${ids.portfolio},${T},${new Date(valid_from.getTime()-172800000)},${new Date(valid_from.getTime()-86400000)},${hex('d')},${AG},${IG},'CERTIFIED',${new Date(valid_from.getTime()-86400000)})`;
    for(const [i,p] of [[0,MAKER],[1,R1],[2,R2]])
      await tx`INSERT INTO iam.membership VALUES (${ids.m[i]},${T},1,${valid_from},${valid_from},${p},${R},${valid_from},NULL,'ACTIVE')`;
    for(const [i,p] of [[0,R1],[1,R2]]){
      await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
        VALUES (${ids.d[i]},${T},1,${valid_from},${valid_from},${p},${ids.m[i+1]},${R},'ReviewAction',true,'SYNTHETIC',NULL,${valid_from})`;
      await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
        VALUES (${ids.g[i]},${T},1,${valid_from},${valid_from},${ids.m[i+1]},'ReviewAction',${R},NULL,NULL,${valid_from},NULL,NULL,'ALLOW')`;
    }
    if(!noReview){
      await tx`INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind)
        VALUES (${ids.policy},${T},1,'2026-01-01Z','2026-01-01Z',${R},'fixture.review',${tx.json({family:'POLICY',schema_version:'fixture.v1',artifact_hash:ev.hash,effective_from:'2026-01-01T00:00:00Z',
          parameters:{policy_kind:'fixture.review',scope_id:R,handler_key:'fixture.handler',rule_definition_id:RD,proof_id:ev.receipt}})},'2026-01-01Z',${ev.receipt},'aud.evidence_receipt')`;
    }
  });
  const custody={tenant_id:T,portfolio_id:ids.portfolio,membership_id:ids.membership,root_record_id:uuid(),portfolio_evidence_digest:hex('b'),
    membership_evidence_digest:hex('c'),observed_at:String(nowMicros()-5_000_000n)};
  const subject=buildInitialOwnedClassificationSubject({envelope:wire.envelope,payload:wire.payload},reservation.root,custody);
  const nested={action_key:kind,schema_version:intentVersion,payload:subject},intentDigest=semanticHash(nested);
  const route={tenant_id:T,scope_id:R,route_version_id:uuid(),route_policy_digest:hex('d'),
    stages:[{stage_key:'fixture.stage',stage_order:0,required_reviewer_count:2,policy_version_id:ids.policy}]};
  const actors={maker:[MAKER,ids.d[0]],r1:[R1,ids.d[0]],r2:[R2,ids.d[1]]};
  const rw=(action,payload,k)=>({envelope:{command_id:uuid(),tenant_id:T,scope_id:R,action,contract_version:'0.3-audit-candidate',idempotency_key:k,
    occurred_at:'2026-12-04T00:00:00Z',correlation_id:uuid(),channel:'API',payload_hash:semanticHash(payload)},payload});
  const validUntil=String(nowMicros()+BigInt(validMs)*1000n);
  const reviews=createNativeReviewCoordinator(createPostgresReviewStore(sql),{
    async qualify(tx,auth,action,w,locked){const a=actors[auth];return {actorId:a[0],tenantId:T,scopeId:R,action,commandDigest:semanticHash(w),authorityDecisionId:a[1],
      subject,route,sourceReleaseDigest:hex('e'),assignmentDigest:hex('f'),intentPayloadDigest:intentDigest,observedAt:String(nowMicros()-2_000_000n),
      validUntil:locked?locked.binding.valid_until:validUntil};},
    async revalidate(){return true;}});
  const ctx={wire,reservation,T,R,ids,custody,subject,reviews,rw,nested,intentDigest,capabilities:caps};ctxs.set(wire.payload.setup_key,ctx);
  if(noReview)return ctx;
  const req=await reviews.request(rw('RequestAction',{action_key:kind,scope_id:R,reason:'Synthetic review',requested_payload:nested},`rq-${tag}`),'maker');
  const [{stage_id}]=await sql`SELECT id AS stage_id FROM pol.approval_stage_assignment WHERE request_id=${req.requestId}`;
  let version=1;
  for(let i=0;i<votes;i++){
    const w=rw('ReviewAction',{request_id:req.requestId,decision:'APPROVE',reason:'Synthetic review',expected_request_version:version,review_stage_key:'fixture.stage',
      request_payload_hash:intentDigest,route_version_id:route.route_version_id,stage_assignment_id:stage_id},`vt-${tag}-${i}`);
    version=(await reviews.vote(w,i===0?'r1':'r2')).resultVersion;
  }
  const [{id:final}]=await sql`SELECT id FROM pol.review_decision WHERE request_id=${req.requestId} ORDER BY version DESC LIMIT 1`.then(r=>r.length?r:[{id:null}]);
  ctx.requestId=req.requestId;ctx.finalDecision=final;
  // Registered definition referenced by the policy version (synthetic seed: no native first-creation writer exists yet).
  await sql.begin(async tx=>{await tx.unsafe('SET LOCAL session_replication_role=replica');
    await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (${RD},${T},'APPROVAL','fixture.v1',${R},'fixture.v1',${ev.artifact},${ev.hash},${final??ids.d[0]},'2026-01-01Z',NULL)`;});
  if(final)ctx.nativeReview={decisionId:final,tenantId:T,scopeId:R,requesterId:MAKER,reviewerId:R1,subjectDigest:classificationSubjectDigest(subject),routeDigest:hex('d'),
    policyVersionId:ids.policy,sourceReleaseDigest:hex('e'),assignmentDigest:hex('f')};
  return ctx;
}
const rows=async(T)=>({cls:(await sql`SELECT count(*)::int c FROM sas.tenant_class_history WHERE tenant_id=${T}`)[0].c,
  ent:(await sql`SELECT count(*)::int c FROM sas.entitlement WHERE tenant_id=${T}`)[0].c,
  rcp:(await sql`SELECT count(*)::int c FROM ops.command_receipt WHERE tenant_id=${T} AND action_key='ProvisionTenant'`)[0].c,
  occ:(await sql`SELECT count(*)::int c FROM ops.occurrence WHERE tenant_id=${T} AND origin_namespace='ProvisionTenant'`)[0].c});
const none={cls:0,ent:0,rcp:0,occ:0};
const sqlstate=(code)=>e=>e?.code===code||e?.cause?.code===code;

// 1. Happy path: atomic root, class, owned entitlements, audit, completed receipt; exact replay; conflicting replay.
const a=await prepare('a');
const rec=await provisioning.apply(a.wire,'platform');
assert.equal(rec.tenantClass,'OWNED_EMPIRE');assert.equal(rec.entitlements.length,2);assert.ok(rec.entitlements.every(e=>e.source==='OWNED_FULL'&&e.planVersionId===null));
assert.deepEqual(await rows(a.T),{cls:1,ent:2,rcp:1,occ:1});
const [rc]=await sql`SELECT state,committed_at IS NOT NULL AS committed,jsonb_array_length(effect_refs)::int AS n,result_hash FROM ops.command_receipt WHERE tenant_id=${a.T} AND action_key='ProvisionTenant'`;
assert.deepEqual([rc.state,rc.committed,rc.n,typeof rc.result_hash],['COMPLETED',true,3,'string']);
assert.deepEqual(await provisioning.apply(a.wire,'platform'),rec);assert.deepEqual(await rows(a.T),{cls:1,ent:2,rcp:1,occ:1});
reasons.conflicting_replay=await why(provisioning.apply(provisionWire('a',{tenant_name:'Changed',setup_key:'setup-a'}),'platform'));
assert.deepEqual(await rows(a.T),{cls:1,ent:2,rcp:1,occ:1});
// Immutability of completed history and held entitlement mutation.
reasons.receipt_update=await why(sql`UPDATE ops.command_receipt SET result_hash=${hex('0')} WHERE tenant_id=${a.T} AND action_key='ProvisionTenant'`);
await assert.rejects(sql`DELETE FROM ops.command_receipt WHERE tenant_id=${a.T} AND action_key='ProvisionTenant'`);
await assert.rejects(sql`UPDATE sas.entitlement SET state='REVOKED' WHERE tenant_id=${a.T}`,sqlstate('55000'));
await assert.rejects(sql`UPDATE sas.tenant_class_history SET effective_to=now() WHERE tenant_id=${a.T}`);
results.happy_replay_conflict_immutability='pass';

// 2. Negative approvals: none, incomplete quorum, expired, revoked, wrong subject, foreign-tenant approval.
const noApproval=await prepare('none',{noReview:true});noApproval.nativeReview={...a.nativeReview,tenantId:noApproval.T,scopeId:noApproval.R,subjectDigest:classificationSubjectDigest(noApproval.subject)};
reasons.no_approval=await why(provisioning.apply(noApproval.wire,'platform'));assert.deepEqual(await rows(noApproval.T),none);
const half=await prepare('half',{votes:1});await assert.rejects(provisioning.apply(half.wire,'platform'),sqlstate('23514'));assert.deepEqual(await rows(half.T),none);
const exp=await prepare('exp',{validMs:3500});await new Promise(r=>setTimeout(r,3800));
await assert.rejects(provisioning.apply(exp.wire,'platform'),sqlstate('23514'));assert.deepEqual(await rows(exp.T),none);
const rev=await prepare('rev');
await sql.begin(async tx=>{await tx.unsafe('SET LOCAL session_replication_role=replica');
  await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${rev.T},1,now(),now(),${rev.ids.m[1]},'ReviewAction',${rev.R},NULL,NULL,now()-interval '1 second',NULL,NULL,'DENY')`;});
await assert.rejects(provisioning.apply(rev.wire,'platform'),sqlstate('23514'));assert.deepEqual(await rows(rev.T),none);
const subj=await prepare('subj');subj.custody={...subj.custody,membership_id:subj.ids.member2};
subj.nativeReview={...subj.nativeReview,subjectDigest:classificationSubjectDigest(buildInitialOwnedClassificationSubject({envelope:subj.wire.envelope,payload:subj.wire.payload},subj.reservation.root,subj.custody))};
await assert.rejects(provisioning.apply(subj.wire,'platform'),sqlstate('23514'));assert.deepEqual(await rows(subj.T),none);
const foreign=await prepare('foreign');foreign.nativeReview={...a.nativeReview,tenantId:foreign.T,scopeId:foreign.R,subjectDigest:classificationSubjectDigest(foreign.subject)};
reasons.foreign_tenant_approval=await why(provisioning.apply(foreign.wire,'platform'));assert.deepEqual(await rows(foreign.T),none);
results.approval_negatives='pass';

// 3. Concurrency: parallel applies of one request serialize to one provisioning; one approval cannot be consumed twice.
const c=await prepare('c');
const twin=await Promise.all([provisioning.apply(c.wire,'platform'),provisioning.apply(c.wire,'platform')]);
assert.deepEqual(twin[0],twin[1]);assert.deepEqual(await rows(c.T),{cls:1,ent:2,rcp:1,occ:1});
await assert.rejects(sql`INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
  VALUES (${uuid()},${a.T},'OWNED_EMPIRE',NULL,now()+interval '1 day',NULL,${a.nativeReview.decisionId},${a.custody.membership_id},${a.custody.portfolio_id})`);
results.concurrency_single_consumption='pass';

// 4. Partial failure / fabricated effects / missing receipt / unauthorized entitlement paths (raw SQL against 025).
const p=await prepare('p');
const base=async(tx,ctx,{receipt=true,effects=null,extraEnt=null,digest=null,caps=null}={})=>{
  const aud=uuid(),cls=uuid(),ent=uuid(),obs=new Date(Date.now()-1000),dg=digest??ctx.subject.provisioning_request_digest;
  await tx`INSERT INTO ops.occurrence VALUES (${aud},${ctx.T},1,${obs},${obs},'ProvisionTenant',${'raw-'+aud},${dg},${MAKER},${obs},${obs},'CAPTURED',NULL)`;
  await tx`INSERT INTO sas.tenant_class_history VALUES (${cls},${ctx.T},'OWNED_EMPIRE',NULL,${obs},NULL,${ctx.nativeReview.decisionId},${ctx.custody.membership_id},${ctx.custody.portfolio_id})`;
  const mk=(id,key,src='OWNED_FULL')=>tx`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
    VALUES (${id},${ctx.T},1,${obs},${obs},NULL,${key},${obs},NULL,'ACTIVE',${src},${ctx.R},'raw',${ctx.custody.membership_id},NULL,NULL)`;
  await mk(ent,'cap.alpha');if(extraEnt)await extraEnt(mk);
  if(receipt)await tx`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,committed_at,scope_id,contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
    VALUES (${uuid()},${ctx.T},1,${obs},${obs},${aud},'ProvisionTenant',${'raw-'+aud},${dg},'COMPLETED',${MAKER},${obs},${ctx.R},'0.3-audit-candidate',${uuid()},${hex('2')},
      ${tx.json({capabilities:caps??['cap.alpha'],class_id:cls,review_decision_id:ctx.nativeReview.decisionId})},${tx.json(effects?effects(cls,ent):[{kind:'sas.tenant_class_history',id:cls},{kind:'sas.entitlement',id:ent}])},'{}')`;
};
await assert.rejects(sql.begin(tx=>base(tx,p,{effects:(cls,ent)=>[{kind:'sas.tenant_class_history',id:cls},{kind:'sas.entitlement',id:ent},{kind:'sas.entitlement',id:uuid()}]})),sqlstate('23514')); // fabricated extra
await assert.rejects(sql.begin(tx=>base(tx,p,{effects:(cls)=>[{kind:'sas.tenant_class_history',id:cls}]})),sqlstate('23514'));                                                         // omitted real effect
await assert.rejects(sql.begin(tx=>base(tx,p,{receipt:false})),sqlstate('23514'));                                                                                                       // class without receipt (deferred)
await assert.rejects(sql.begin(tx=>base(tx,p,{extraEnt:mk=>mk(uuid(),'A-01.01')})),sqlstate('55000'));                                                                                  // held capability
await assert.rejects(sql.begin(tx=>base(tx,p,{extraEnt:mk=>mk(uuid(),'cap.plan','PLAN')})));                                                                                              // other source
assert.deepEqual(await rows(p.T),none);                                                                                                                                                  // full rollback every time
// 026 F1: exact request binding and capability list (each rolls back completely)
await assert.rejects(sql.begin(tx=>base(tx,p,{digest:hex('9')})),sqlstate('23514'));                  // receipt/occurrence digest != approved provisioning_request_digest
await assert.rejects(sql.begin(tx=>base(tx,p,{caps:['cap.alpha','cap.fabricated']})),sqlstate('23514')); // recorded capabilities != actual entitlements
await assert.rejects(sql.begin(tx=>base(tx,p,{caps:[]})),sqlstate('23514'));
await assert.rejects(sql.begin(tx=>base(tx,p,{extraEnt:mk=>mk(uuid(),'E-10.02'),caps:['E-10.02','cap.alpha']})),sqlstate('55000')); // unauthorized (held) capability
assert.deepEqual(await rows(p.T),none);
// 026 F3: a SAVEPOINT (subtransaction) inside the provisioning transaction is fine; nothing depends on transaction ids
const sp=await prepare('sp');
await sql.begin(tx=>tx.savepoint(s=>base(s,sp)));assert.deepEqual(await rows(sp.T),{cls:1,ent:1,rcp:1,occ:1});
const sp2=await prepare('sp2');
await sql.begin(async tx=>{try{await tx.savepoint(async s=>{await base(s,sp2,{digest:hex('9')});});}catch(e){assert.equal(e.code,'23514');}await tx.savepoint(s=>base(s,sp2));});assert.deepEqual(await rows(sp2.T),{cls:1,ent:1,rcp:1,occ:1});
await sql.begin(tx=>base(tx,p));assert.deepEqual(await rows(p.T),{cls:1,ent:1,rcp:1,occ:1});                                                                                              // control: the exact path commits
const loose=(src,extra={})=>sql`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
  VALUES (${uuid()},${p.T},1,now(),now(),NULL,'cap.late',now(),NULL,'ACTIVE',${src},${p.R},'raw',${p.custody.membership_id},NULL,NULL)`;
await assert.rejects(loose('OWNED_FULL'),sqlstate('23514'));    // OWNED_FULL outside the provisioning transaction
await assert.rejects(loose('APPROVED_OVERRIDE'));await assert.rejects(loose('PLAN'));
await assert.rejects(sql`INSERT INTO sas.tenant_class_history VALUES (${uuid()},${p.T},'INDEPENDENT',NULL,now()+interval '2 day',NULL,${p.nativeReview.decisionId},NULL,NULL)`,sqlstate('55000'));
results.partial_failure_fabrication_sources='pass';

// 5. Legacy evidence-only receipt compatibility and no general COMPLETED path.
const L=a.T;
await sql`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,committed_at,scope_id,contract_version,correlation_id,effect_refs,aggregate_versions)
  VALUES (${uuid()},${L},1,now(),now(),NULL,'FixtureOnly','legacy-1',${hex('3')},'RECORDED',${MAKER},NULL,${a.R},'core10.foundation.v1',${uuid()},'[]','{}')`;
await assert.rejects(sql`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,committed_at,scope_id,contract_version,correlation_id,result_hash,effect_refs,aggregate_versions)
  VALUES (${uuid()},${L},1,now(),now(),NULL,'RecordEvidence','legacy-2',${hex('3')},'COMPLETED',${MAKER},now(),${a.R},'x',${uuid()},${hex('4')},'[{"kind":"x","id":"y"}]','{}')`,sqlstate('23514'));
await assert.rejects(sql`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,committed_at,scope_id,contract_version,correlation_id,effect_refs,aggregate_versions)
  VALUES (${uuid()},${L},1,now(),now(),NULL,'FixtureOnly','legacy-3',${hex('3')},'RECORDED',${MAKER},now(),${a.R},'x',${uuid()},'[]','{}')`,sqlstate('23514')); // committed evidence-only still rejected
// 026 F2: a receipt cannot ENTER COMPLETED or be changed once it is a ProvisionTenant/Request/Review receipt; delete and truncate are refused
const ev=uuid();
await sql`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,committed_at,scope_id,contract_version,correlation_id,effect_refs,aggregate_versions)
  VALUES (${ev},${L},1,now(),now(),NULL,'ProvisionTenant','legacy-pt',${hex('3')},'RECORDED',${MAKER},NULL,${a.R},'core10.foundation.v1',${uuid()},'[]','{}')`;
await assert.rejects(sql`UPDATE ops.command_receipt SET state='COMPLETED',committed_at=now(),result_hash=${hex('4')},effect_refs='[{"kind":"x","id":"y"}]' WHERE id=${ev}`,sqlstate('23514')); // bypass of the INSERT validation
await assert.rejects(sql`UPDATE ops.command_receipt SET action_key='ProvisionTenant' WHERE tenant_id=${L} AND idempotency_key='legacy-1'`);
await assert.rejects(sql`UPDATE ops.command_receipt SET payload_hash=${hex('5')} WHERE id=${ev}`);
await assert.rejects(sql`DELETE FROM ops.command_receipt WHERE id=${ev}`);
await assert.rejects(sql`TRUNCATE ops.command_receipt CASCADE`);
await assert.rejects(sql`TRUNCATE ops.occurrence CASCADE`);
results.legacy_receipts_and_no_general_completed='pass';
await sql.end({timeout:2});
results.rejection_reasons=reasons;
console.log(JSON.stringify(results));
