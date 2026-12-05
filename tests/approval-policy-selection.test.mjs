import test from 'node:test';import assert from 'node:assert/strict';
import {selectApprovalPolicy,prepareApprovalSettingsProposal} from '../src/approval-policy-selection.ts';
import {parseDefinitionReviewIntent,parseR2ApprovalDefinitionReviewIntent,r2DefinitionIntentVersion} from '../src/tenant-review.ts';
import {semanticHash} from '../src/contract.ts';
// All IDs, monetary values, currencies and qualification callbacks below are
// synthetic fixtures only. No approved initial business policy is implied.
const id=n=>`aaaa0000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const context={tenantId:id(1),actionKey:'fixture.purchase',scopes:[{kind:'TENANT',id:id(2)},{kind:'BUSINESS',id:id(3)}],
  observedAt:'2000000',mandatoryReview:true,subject:{kind:'MONETARY',amount:'9007199254740993.00000001',currency:'XTS'}};
const params={action_key:context.actionKey,threshold_amount:'9007199254740993.00000000',currency:'XTS',reviewer_role_keys:['fixture.review'],independent:true,expiry_minutes:17,qualification_age_minutes:13};
const row=(n=4,changes={})=>({tenantId:id(1),scopeId:id(2),scopeKind:'TENANT',policyVersionId:id(n),ruleDefinitionId:id(5),proofId:id(6),
  artifactDigest:'a'.repeat(64),sourceReleaseDigest:'b'.repeat(64),assignmentDigest:'c'.repeat(64),effectiveFrom:'1000000',effectiveTo:'3000000',parameters:params,...changes});
const qualified=async()=>true; // synthetic test adapter ONLY
const resolve=(rows,ctx=context,qualify=qualified)=>selectApprovalPolicy(ctx,rows,qualify);
test('exact version, canonical scope specificity and precise decimal comparison; no effect permission',async()=>{
  const business=row(7,{scopeId:id(3),scopeKind:'BUSINESS'});const selected=await resolve([row(),business]);
  assert.equal(selected.status,'ROUTE_INPUT_ONLY');assert.equal(selected.policyVersionId,id(7));assert.equal(selected.amountRelation,'ABOVE');
  assert.equal(selected.mandatoryReview,true);assert.equal(selected.allowed,undefined);
  const equal=await resolve([row()],{...context,subject:{...context.subject,amount:'9007199254740993'}});assert.equal(equal.amountRelation,'EQUAL');
  const below=await resolve([row()],{...context,subject:{...context.subject,amount:'9007199254740992.99999999'}});assert.equal(below.amountRelation,'BELOW');
});
test('source, assignment, revocation, scope conflict, mandatory independence and currency hold',async()=>{
  assert.equal((await selectApprovalPolicy(context,[row()])).status,'HELD');
  assert.equal((await resolve([row()],context,async()=>false)).reason,'UNQUALIFIED_SOURCE');
  assert.equal((await resolve([row()],context,async()=> 'fake')).reason,'UNQUALIFIED_SOURCE');
  assert.equal((await resolve([row(),row(7)])).reason,'SCOPE_CONFLICT');
  assert.equal((await resolve([row({})])).status,'HELD');
  assert.equal((await resolve([row(4,{tenantId:id(99)})])).reason,'SOURCE_MISSING');
  assert.equal((await resolve([row(4,{effectiveTo:'2000000'})])).reason,'SOURCE_MISSING');
  assert.equal((await resolve([row(4,{parameters:{...params,independent:false}})])).reason,'MANDATORY_INDEPENDENCE');
  assert.equal((await resolve([row(4,{parameters:{...params,currency:'USD'}})])).reason,'CURRENCY_MISMATCH');
  const business=row(7,{scopeId:id(3),scopeKind:'BUSINESS'});
  assert.equal((await resolve([row(),business],context,async r=>r.policyVersionId===id(4))).reason,'UNQUALIFIED_SOURCE');
});
test('nonmonetary class never receives a synthetic amount/currency; no default settings',async()=>{
  assert.equal((await resolve([row()],{...context,subject:{kind:'NONMONETARY'}})).reason,'NONMONETARY_ROUTE_REQUIRED');
  assert.equal((await resolve([row()],{...context,actionKey:'initial_owned_empire_classification'})).reason,'NONMONETARY_ROUTE_REQUIRED');
  const b={policyVersionId:id(4),scopeId:id(2),actionKey:context.actionKey,mandatoryReview:true,subjectKind:'MONETARY'};
  const p=prepareApprovalSettingsProposal(params,b),other=prepareApprovalSettingsProposal({...params,expiry_minutes:19},b);
  assert.equal(p.status,'NONOPERATIVE_PROPOSAL');assert.notEqual(p.proposalDigest,other.proposalDigest);assert.equal(p.basePolicyVersionId,id(4));
  assert.throws(()=>prepareApprovalSettingsProposal({...params,independent:false},b));
  assert.throws(()=>prepareApprovalSettingsProposal(params,{...b,subjectKind:'NONMONETARY'}));
  assert.throws(()=>prepareApprovalSettingsProposal(undefined,b));
});
test('R02 definition review intent remains distinct from historical selector and generated approval',()=>{
  const definition={family_key:'APPROVAL',version_key:'synthetic.fixture',scope_id:id(2),schema_version:'synthetic.schema',definition_artifact_id:id(5),
    definition_hash:'a'.repeat(64),effective_from:'2026-12-04T00:00:00Z',evidence_intent_id:id(6)};
  const payload={action_key:'RegisterRuleDefinition',scope_id:id(2),reason:'Synthetic fixture',requested_payload:{action_key:'RegisterRuleDefinition',schema_version:r2DefinitionIntentVersion,payload:definition}};
  const wire=()=>({envelope:{command_id:id(7),tenant_id:id(1),scope_id:id(2),action:'RequestAction',contract_version:'0.3-audit-candidate',idempotency_key:'fixture',occurred_at:'2026-12-04T00:00:00Z',correlation_id:id(8),payload_hash:semanticHash(payload),channel:'API'},payload});
  assert.equal(parseR2ApprovalDefinitionReviewIntent(wire()).payload.requested_payload.schema_version,r2DefinitionIntentVersion);
  assert.throws(()=>parseDefinitionReviewIntent(wire()));definition.approval_id=id(9);assert.throws(()=>parseR2ApprovalDefinitionReviewIntent(wire()));delete definition.approval_id;
  definition.family_key='OTHER';assert.throws(()=>parseR2ApprovalDefinitionReviewIntent(wire()));
});
