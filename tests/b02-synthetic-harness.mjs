// Shared B02 synthetic harness (SYNTHETIC data, throwaway databases only; every guard enabled, nothing written with triggers off).
// The real restricted-role pipeline that
//   * puts an approval-settings policy in force at a tenant root (Owner genesis route -> independent review -> register -> publish -> adopt), so the
//     tenant root has an ordinary review route whose policy carries a reviewer count (M041), and
//   * configures the support lifecycle mode D1 (migration 042) through its own ConfigureSupportLifecycle request, independent review and apply.
// Member keys (`who`) must be members of the tenant world (tests/lib-settings-flow.mjs world()).
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {settingsArtifactBytes} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {decideFor,hex,DAY} from './lib-settings-flow.mjs';

export const ROUTE_ROLES=Object.freeze({owner:'owner',req:'req',sign:'sign',publisher:'publisher',adopter:'adopter',reviewers:Object.freeze(['rev1','rev2'])});

export function supportHarness({admin,rt,service,seedEvidence,tok,P,A,who=ROUTE_ROLES}){
  const granted=new Set();
  const grant=async(k,action)=>{if(granted.has(k+'|'+action))return;granted.add(k+'|'+action);await A.grant(k,action);};
  const vote=(k,requestId)=>rt.life.castReview({authorization:tok(k),tenantId:A.T,requestId,decision:'APPROVE',reason:'synthetic review'});
  const decide=decideFor(admin,A,P);
  // One MONETARY action's approval settings with `quorum` reviewers, published and adopted at the tenant root: the ordinary review route there.
  async function routePolicy({quorum=2,action='fixture.route.policy'}={}){
    for(const a of [K.READ,K.PROPOSE,K.REGISTER_ACTION])await grant(who.owner,a);
    await grant(who.publisher,K.PUBLISH);await grant(who.adopter,K.ADOPT);await grant(who.sign,'pol.genesis.intent');
    for(const k of who.reviewers)await grant(k,'ReviewAction');
    await grant(who.req,'RegisterRuleDefinition');await grant(who.req,'PublishPolicy');
    await rt.life.registerActionSubject({authorization:tok(who.owner),tenantId:A.T,scopeId:A.R,actionKey:action,subjectKind:'MONETARY'});
    const params={action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,
      qualification_age_minutes:5,required_reviewer_count:quorum};
    const v=await service.propose(tok(who.owner),A.T,A.R,action,false,params);
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'route-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')});
    if(ev.hash!==v.artifactHash)throw new Error('artifact hash mismatch');
    // The Owner-ceremony precondition of the first policy (not an approval: every request, stage and vote under it is still reviewed).
    const dSign=await decide(who.sign,'pol.genesis.intent');
    await admin`INSERT INTO pol.genesis_route ${admin({id:uuid(),tenant_id:A.T,scope_id:A.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',
      definition_hash:ev.hash,intent_digest:hex('d'),intent_actor_id:P[who.sign],authority_decision_id:dSign,verification_receipt_id:ev.receipt,
      created_at:new Date(Date.now()-3600_000),expires_at:new Date(Date.now()+DAY)})}`;
    const base={tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,authorization:tok(who.req)};
    const approve=async id=>{let last;for(const k of who.reviewers.slice(0,quorum))last=await vote(k,id);return last;};
    const reg=await rt.life.requestDefinitionRegistration({...base,reviewUntil:new Date(Date.now()+DAY)});
    const r=await approve(reg.requestId);
    const def=await rt.life.registerDefinition({authorization:tok(who.req),tenantId:A.T,scopeId:A.R,approvalId:r.decisionId,versionKey:'route-'+uuid().slice(0,6),
      schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effFrom=new Date(Math.ceil((Date.now()+3000)/1000)*1000);
    const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:new Date(Date.now()+DAY)});
    const p=await approve(prq.requestId);
    const pub=await rt.life.publishSettings({authorization:tok(who.publisher),tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,approvalId:p.decisionId,
      ruleDefinitionId:def.definitionId,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1'});
    await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
    await rt.life.adopt({authorization:tok(who.adopter),tenantId:A.T,scopeId:A.R,actionKey:action,publicationId:pub.publicationId});
    return {policyVersionId:pub.policyVersionId,quorum};
  }
  // ConfigureSupportLifecycle: request by `configurer`, independent approval by `reviewers`, apply by the requester. Returns the applied version.
  async function configure(mode,{configurer=who.owner,reviewers=who.reviewers}={}){
    await grant(configurer,'ConfigureSupportLifecycle');
    for(const k of reviewers)await grant(k,'ReviewAction');
    const rq=await rt.life.requestSupportLifecycle({authorization:tok(configurer),tenantId:A.T,scopeId:A.R,mode,reviewUntil:new Date(Date.now()+DAY)});
    for(const k of reviewers)await vote(k,rq.requestId);
    return rt.life.applySupportLifecycle({authorization:tok(configurer),tenantId:A.T,scopeId:A.R,requestId:rq.requestId});
  }
  return {routePolicy,configure,vote,grant};
}

// ---- M056 (MC04 Q-E2) disclosed NON-NATIVE subscription fixtures (the exception to "nothing written with triggers off" above) ----
// Since 056, api.transition_platform_subscription is HELD 55000 at its approval consumer: no writer can produce a subscription, a term or a
// PLAN entitlement in B02. Suites whose UNRELATED later tests stand on a subscription (ResumeTenant's SUBSCRIPTION_TERM basis, invoicing,
// renewal, eligibility) record the HELD call first and then write the rows the writer would have written, as the superuser with triggers
// off (session_replication_role replica: CHECK, unique, exclusion and NOT NULL constraints still hold; FKs are kept consistent so a
// validated dump/restore accepts them). No sas.subscription_transition is written (its enforcement_id needs a pol.effect_enforcement row,
// which only a native producer may write): these rows are fixtures, never evidence of a transition. `review` must be an existing APPROVE
// pol.review_decision of the tenant (the approval the HELD call named).
// renewal:true writes a future term of an existing subscription the way 054 RENEW_FREE does (the row keeps its current period, version+1).
export async function fixtureSubscription(admin,{tenant,scope,sub,plan,start,end,state='ACTIVE',review,renewal=false}){
  const term=uuid(),ents=[];
  await admin.begin(async tx=>{
    await tx`SET LOCAL session_replication_role = replica`;
    const [p]=await tx`SELECT definition FROM sas.plan_version WHERE id=${plan}`;
    const [s]=await tx`SELECT version FROM sas.platform_subscription WHERE tenant_id=${tenant} AND id=${sub}`;
    if(!s)await tx`INSERT INTO sas.platform_subscription (id,tenant_id,version,created_at,updated_at,plan_version_id,term_start,term_end,state)
      VALUES (${sub},${tenant},1,clock_timestamp(),clock_timestamp(),${plan},${start},${end},${state})`;
    else if(renewal||state==='PROPOSED')await tx`UPDATE sas.platform_subscription SET version=version+1,updated_at=clock_timestamp() WHERE tenant_id=${tenant} AND id=${sub}`;
    else await tx`UPDATE sas.platform_subscription SET version=version+1,updated_at=clock_timestamp(),plan_version_id=${plan},term_start=${start},term_end=${end},state=${state}
      WHERE tenant_id=${tenant} AND id=${sub}`;
    await tx`INSERT INTO sas.subscription_term_history (id,tenant_id,subscription_id,plan_version_id,term_start,term_end,state,terms_hash,effective_at,review_id)
      VALUES (${term},${tenant},${sub},${plan},${start},${end},${state},${p.definition.artifact_hash},clock_timestamp(),${review})`;
    if(state==='ACTIVE')for(const k of [...p.definition.parameters.capability_keys].sort()){const id=uuid();ents.push(id);
      await tx`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
        VALUES (${id},${tenant},1,clock_timestamp(),clock_timestamp(),${plan},${k},${start},${end},'ACTIVE','PLAN',${scope},'fixture: TransitionPlatformSubscription HELD (M056)',NULL,${term},NULL)`;}
  });
  return {term,entitlements:ents};
}
// A cut-over in the writer's shape (054 SUSPEND / CANCEL): the current live term and its PLAN entitlements end at `cut`; every not-yet-started
// ACTIVE term of the subscription (a renewal) is CANCELLED and its PLAN entitlements VOID; a new term row of `state` covers [cut, end of the
// live span); the subscription row carries it. state ACTIVE (054 RESUME_FREE) also writes the new row's PLAN entitlements. Same disclosure as above.
export async function fixtureCutOver(admin,{tenant,scope,sub,cut,state='CANCELLED',review}){
  const term=uuid();
  await admin.begin(async tx=>{
    await tx`SET LOCAL session_replication_role = replica`;
    const [cur]=await tx`SELECT * FROM sas.subscription_term_history WHERE tenant_id=${tenant} AND subscription_id=${sub} AND state IN ('ACTIVE','SUSPENDED')
      AND term_start<=${cut} AND ${cut}<term_end ORDER BY effective_at DESC LIMIT 1`;
    if(!cur)throw new Error('fixtureCutOver: no live term at the cut');
    const [{span}]=await tx`SELECT max(term_end) AS span FROM sas.subscription_term_history WHERE tenant_id=${tenant} AND subscription_id=${sub}
      AND state IN ('ACTIVE','SUSPENDED') AND term_end>${cut}`;
    await tx`UPDATE sas.subscription_term_history SET term_end=${cut} WHERE tenant_id=${tenant} AND id=${cur.id}`;
    await tx`UPDATE sas.entitlement SET valid_to=${cut},version=version+1,updated_at=clock_timestamp() WHERE tenant_id=${tenant} AND entitlement_source='PLAN'
      AND subscription_term_history_id=${cur.id} AND state='ACTIVE' AND valid_to>${cut}`;
    for(const v of await tx`SELECT id FROM sas.subscription_term_history WHERE tenant_id=${tenant} AND subscription_id=${sub} AND state='ACTIVE'
        AND term_start>=${cut} AND id<>${cur.id}`){
      await tx`UPDATE sas.subscription_term_history SET state='CANCELLED' WHERE tenant_id=${tenant} AND id=${v.id}`;
      await tx`UPDATE sas.entitlement SET state='VOID',version=version+1,updated_at=clock_timestamp() WHERE tenant_id=${tenant} AND entitlement_source='PLAN'
        AND subscription_term_history_id=${v.id} AND state='ACTIVE'`;}
    await tx`INSERT INTO sas.subscription_term_history (id,tenant_id,subscription_id,plan_version_id,term_start,term_end,state,terms_hash,effective_at,review_id)
      VALUES (${term},${tenant},${sub},${cur.plan_version_id},${cut},${span},${state},${cur.terms_hash},clock_timestamp(),${review})`;
    if(state==='ACTIVE'){const [p]=await tx`SELECT definition FROM sas.plan_version WHERE id=${cur.plan_version_id}`;
      for(const k of [...p.definition.parameters.capability_keys].sort())
        await tx`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
          VALUES (${uuid()},${tenant},1,clock_timestamp(),clock_timestamp(),${cur.plan_version_id},${k},${cut},${span},'ACTIVE','PLAN',${scope},'fixture: TransitionPlatformSubscription HELD (M056)',NULL,${term},NULL)`;}
    await tx`UPDATE sas.platform_subscription SET version=version+1,updated_at=clock_timestamp(),term_start=${cut},term_end=${span},state=${state}
      WHERE tenant_id=${tenant} AND id=${sub}`;
  });
  return {term};
}
