// UI thread money fixtures: what the money screens (B02-D reviews, B04 PROVISIONAL treasury) need before a person can use them, set up exactly
// as the B02/B04 suites set it up (tests/b02-synthetic-harness.mjs, tests/lib-b04.mjs, tests/b04-s11-postgres.mjs), but through BOUND
// adapters (every call binds its signed synthetic token), because the UI harness pins its provider key first.
//   * routeMoney: the B02 restricted policy pipeline for MONETARY actions at the tenant root: the first action through the Owner genesis route
//     (tests/b02-synthetic-harness.mjs routePolicy), each further action through the ordinary route (tests/lib-b04.mjs routeNext): register
//     the action subject, propose (threshold 1000 XTS, two independent reviewers), independently reviewed definition registration and
//     publication (rev1 + rev2), publish, adopt. Returns {action: policyVersionId}.
//   * entity / period: a legal entity has no workspace writer before B04 setup is admitted (FIXTURE insert, as tests/b04-s11-postgres.mjs);
//     a fiscal period (B04 only) through the 067 synthetic publisher under the live synthetic marker (api._publish_synthetic_fiscal_period).
//   * periodLeaf: FIXTURE setup following 097/099 (FIN-079 MC04 correction), as tests/b04-s1-postgres.mjs entityScope + grantPeriod:
//     DefineFiscalPeriod re-proves authority at the entity's current ENTITY scope and a root grant is not inherited (051, R-08 OFF), so the
//     entity gets its ENTITY scope row and each named member an ALLOW DefineFiscalPeriod grant at that leaf (their root grant stays).
// SYNTHETIC data only (currency XTS), a throwaway database.
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {settingsArtifactBytes,createApprovalSettingsService} from '../../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../../src/restricted-runtime-postgres.ts';
import {makeFixtures} from '../../tests/lib-pg-fixtures.mjs';
import {supportHarness} from '../../tests/b02-synthetic-harness.mjs';

export const ROUTE_MEMBERS=['req','sign','publisher','adopter','rev1','rev2'];
export const DAY=86_400_000;

export function moneyFixtures(H,A,{SH:given}={}){
  const {admin,w,verify,bearer,P}=H;
  const TOK={};const tok=k=>TOK[k];
  const ropts={bindSubject:true};
  const rt={store:createRestrictedSettingsStore(w,verify,ropts),authority:createRestrictedSettingsAuthority(w,verify,ropts),life:createRestrictedLifecycle(w,verify,undefined,ropts)};
  const service=createApprovalSettingsService(rt.store,rt.authority);
  const {seedEvidence}=makeFixtures(admin,P.maker);
  const fresh=async()=>{for(const k of ['owner',...ROUTE_MEMBERS])TOK[k]=await bearer(k);};
  const SH=given??supportHarness({admin,rt,service,seedEvidence,tok,P,A});
  const routeNext=async action=>{
    const approve=async id=>{let last;for(const k of ['rev1','rev2'])last=await SH.vote(k,id);return last;};
    await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:action,subjectKind:'MONETARY'});
    const params={action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,
      qualification_age_minutes:5,required_reviewer_count:2};
    const v=await service.propose(tok('owner'),A.T,A.R,action,false,params);
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'route-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')});
    if(ev.hash!==v.artifactHash)throw new Error('artifact hash mismatch');
    const base={tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,authorization:tok('req')};
    const reg=await rt.life.requestDefinitionRegistration({...base,reviewUntil:new Date(Date.now()+DAY)});
    const r=await approve(reg.requestId);
    const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:A.T,scopeId:A.R,approvalId:r.decisionId,versionKey:'route-'+uuid().slice(0,6),
      schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effFrom=new Date(Math.ceil((Date.now()+3000)/1000)*1000);
    const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:new Date(Date.now()+DAY)});
    const p=await approve(prq.requestId);
    const pub=await rt.life.publishSettings({authorization:tok('publisher'),tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,approvalId:p.decisionId,
      ruleDefinitionId:def.definitionId,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1'});
    await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
    await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:action,publicationId:pub.publicationId});
    return pub.policyVersionId;};
  // genesis: true when this world has no approval route yet (the first action takes the Owner genesis route)
  const routeMoney=async(actions,{genesis=true}={})=>{const out={};
    for(const [n,a] of actions.entries()){await fresh();out[a]=n===0&&genesis?(await SH.routePolicy({quorum:2,action:a})).policyVersionId:await routeNext(a);}
    return out;};
  const entity=async(name='Synthetic Trading Ltd',cur='XTS')=>{const E=uuid();
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${A.T},1,now(),now(),${name},NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
  const period=(E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
  const periodLeaf=async(E,members)=>{const leaf=uuid();
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${E},now()-interval '1 day')`;
    for(const who of members)await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
      valid_from,valid_to,effect) VALUES (${uuid()},${A.T},1,now(),now(),${A.m[who]},'DefineFiscalPeriod',${leaf},now(),NULL,'ALLOW')`;
    return leaf;};
  return {SH,routeMoney,entity,period,periodLeaf,fresh};
}
