// Route contract for the native approval workflow (CR-B02-MC-CP07-B1B3-REMEDIATION-01 B3): strict fields, uniform refusal, and nothing taken from the client
// that the database must decide (reviewer, stage, scope of a vote, quorum state).
import test from 'node:test';import assert from 'node:assert/strict';
import {createApprovalSettingsRoute} from '../src/approval-settings-route.ts';
const u=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,T=u(1),S=u(2),ACTION='fixture.purchase';
const seen=[];
const lifecycle=(over={})=>({
  async requestDefinitionRegistration(i){seen.push(['rr',i]);return {requestId:u(10),stageId:u(11)};},
  async requestPolicyPublication(i){seen.push(['rp',i]);return {requestId:u(12),stageId:u(13)};},
  async castReview(i){seen.push(['vote',i]);return {decisionId:u(14),stageState:'APPROVED',requestState:'APPROVED'};},
  async registerDefinition(i){seen.push(['reg',i]);return {definitionId:u(15)};},
  ...over});
const route=life=>createApprovalSettingsRoute({service:{},mandatoryReview:async()=>true,lifecycle:life});
const post=(h,op,body,auth='Bearer x')=>h({method:'POST',path:'/api/v1/approval-settings/'+op,authorization:auth,body});
const base={tenant_id:T,scope_id:S,action_key:ACTION};
const UNTIL='2026-12-05T01:00:00Z';
test('request, vote and register run as the bearer and return only references',async()=>{
  seen.length=0;const h=route(lifecycle());
  let r=await post(h,'request-register',{...base,settings_version_id:u(3),review_until:UNTIL});assert.deepEqual([r.status,r.body.request_id],[201,u(10)]);
  r=await post(h,'request-publish',{...base,settings_version_id:u(3),proof_id:u(4),effective_from:'2026-12-05T00:30:00Z',effective_to:null,review_until:UNTIL});assert.deepEqual([r.status,r.body.request_id],[201,u(12)]);
  r=await post(h,'vote',{...base,request_id:u(10),decision:'APPROVE',reason:'checked'});assert.deepEqual([r.status,r.body.decision_id,r.body.request_state],[201,u(14),'APPROVED']);
  r=await post(h,'register',{...base,approval_id:u(14),version_key:'v1.e2e',schema_version:'fixture.v1',artifact_id:u(5)});assert.deepEqual([r.status,r.body.rule_definition_id],[201,u(15)]);
  assert.ok(seen.every(([,i])=>i.authorization==='Bearer x'));
  // M041: the route never forwards a quorum; the database derives it from the effective policy.
  assert.ok(seen.filter(([k])=>k==='rr'||k==='rp').every(([,i])=>!('quorum' in i)));
  assert.equal(seen.find(([k])=>k==='vote')[1].requestId,u(10));
});
test('unknown, extra or malformed fields are refused before any database call; the client can never name a reviewer, stage or approval state',async()=>{
  seen.length=0;const h=route(lifecycle());
  const bad=[['vote',{...base,request_id:u(10),decision:'APPROVE',reason:'x',reviewer_id:u(9)}],['vote',{...base,request_id:u(10),decision:'APPROVE',reason:'x',stage_id:u(9)}],
    ['vote',{...base,request_id:u(10),decision:'APPROVE',reason:'x',state:'APPROVED'}],['vote',{...base,request_id:'nope',decision:'APPROVE',reason:'x'}],
    ['vote',{...base,request_id:u(10),decision:'MAYBE',reason:'x'}],['vote',{...base,request_id:u(10),decision:'APPROVE',reason:''}],['vote',{...base,request_id:u(10),decision:'APPROVE'}],
    ['request-register',{...base,settings_version_id:u(3),review_until:UNTIL,quorum:0}],['request-register',{...base,settings_version_id:u(3),review_until:UNTIL,quorum:21}],
    ['request-register',{...base,settings_version_id:u(3),review_until:UNTIL,quorum:'2'}],['request-register',{...base,settings_version_id:u(3),review_until:'tomorrow'}],['request-register',{...base,settings_version_id:u(3),review_until:UNTIL,quorum:2}],
    ['request-register',{...base,settings_version_id:u(3),review_until:UNTIL,mandatory_review:false}],
    ['request-publish',{...base,settings_version_id:u(3),proof_id:u(4),effective_from:'2026-12-05T00:30:00Z',review_until:UNTIL}],['request-publish',{...base,settings_version_id:u(3),proof_id:u(4),effective_from:'2026-12-05T00:30:00Z',effective_to:null,review_until:UNTIL,quorum:2}],
    ['register',{...base,approval_id:u(14),version_key:'bad key',schema_version:'fixture.v1',artifact_id:u(5)}],['register',{...base,approval_id:u(14),version_key:'v1',schema_version:'fixture.v1',artifact_id:u(5),hash:'x'}]];
  for(const [op,body] of bad){const r=await post(h,op,body);assert.equal(r.status,400,op+JSON.stringify(body));}
  assert.equal(seen.length,0);
});
test('without lifecycle dependencies, without a bearer, or when the dependency refuses, every workflow operation is held uniformly',async()=>{
  seen.length=0;
  for(const op of ['request-register','request-publish','vote','register']){
    const good={'request-register':{settings_version_id:u(3),review_until:UNTIL},'request-publish':{settings_version_id:u(3),proof_id:u(4),effective_from:'2026-12-05T00:30:00Z',effective_to:null,review_until:UNTIL},
      vote:{request_id:u(10),decision:'REJECT',reason:'no'},register:{approval_id:u(14),version_key:'v1',schema_version:'fixture.v1',artifact_id:u(5)}}[op];
    assert.equal((await post(createApprovalSettingsRoute({service:{},mandatoryReview:async()=>true}),op,{...base,...good})).status,403);
    assert.equal((await post(route(lifecycle()),op,{...base,...good},'')).status,401);
    const refuse=()=>{throw new Error('SQLSTATE 42501 detail that must not leak');};
    const held=await post(route(lifecycle({requestDefinitionRegistration:refuse,requestPolicyPublication:refuse,castReview:refuse,registerDefinition:refuse})),op,{...base,...good});
    assert.deepEqual([held.status,held.body.code,JSON.stringify(held.body).includes('42501')],[403,'held',false]);
    assert.equal((await post(route({}),op,{...base,...good})).status,403); // a lifecycle without the writer is held, never half-served
  }
  assert.equal(seen.length,0);
});
test('M041: a proposal without a valid reviewer count is held uniformly (403) and never reaches the service, with or without a valid bearer',async()=>{
  // the reference refusal: a VALID count whose proposal the service itself refuses (no authority) -> the same uniform body
  const held=await post(createApprovalSettingsRoute({service:{async propose(){throw new TypeError('approval_settings_held');}},mandatoryReview:async()=>true,lifecycle:lifecycle()}),
    'propose',{...base,parameters:{action_key:ACTION,threshold_amount:'1',currency:'XTS',reviewer_role_keys:['fixture.review'],independent:true,expiry_minutes:5,qualification_age_minutes:5,required_reviewer_count:2}});
  assert.equal(held.status,403);
  const calls=[];const service={async propose(...a){calls.push(a);return {};}};
  const h=createApprovalSettingsRoute({service,mandatoryReview:async()=>true,lifecycle:lifecycle()});
  const p={action_key:ACTION,threshold_amount:'1',currency:'XTS',reviewer_role_keys:['fixture.review'],independent:true,expiry_minutes:5,qualification_age_minutes:5};
  for(const count of [undefined,0,21,2.5,'2',null,true,[2]])for(const auth of ['Bearer x','Bearer forged']){
    const parameters=count===undefined?p:{...p,required_reviewer_count:count};
    const r=await post(h,'propose',{...base,parameters},auth);assert.deepEqual([r.status,r.body],[403,held.body],String(count));
  }
  assert.equal(calls.length,0);
});
test('support lifecycle (042 D1): read, request and apply run as the bearer, carry only their own fields, never a quorum, and refuse uniformly',async()=>{
  seen.length=0;const at=new Date('2026-12-06T00:00:00Z');
  const h=route(lifecycle({
    async supportLifecycle(a,t,s){seen.push(['slr',{authorization:a,t,s}]);return {current:{settingId:u(20),versionNo:1,mode:'REVERSIBLE',effectiveFrom:at},
      versions:[{settingId:u(20),versionNo:1,mode:'REVERSIBLE',effectiveFrom:at}],requests:[{requestId:u(21),mode:'TERMINAL',state:'SUBMITTED',at}]};},
    async requestSupportLifecycle(i){seen.push(['slq',i]);return {requestId:u(21)};},
    async applySupportLifecycle(i){seen.push(['sla',i]);return {settingId:u(22),versionNo:2,mode:'TERMINAL',effectiveFrom:at};}}));
  const ws={tenant_id:T,scope_id:S};
  let r=await post(h,'support-lifecycle',ws);
  assert.deepEqual(r,{status:200,body:{current:{setting_id:u(20),version_no:1,suspension_mode:'REVERSIBLE',effective_from:at.toISOString()},
    versions:[{setting_id:u(20),version_no:1,suspension_mode:'REVERSIBLE',effective_from:at.toISOString()}],
    requests:[{request_id:u(21),suspension_mode:'TERMINAL',state:'SUBMITTED',at:at.toISOString()}],effect_refs:[]}});
  r=await post(h,'support-lifecycle-request',{...ws,suspension_mode:'TERMINAL',review_until:UNTIL});assert.deepEqual([r.status,r.body.request_id],[201,u(21)]);
  r=await post(h,'support-lifecycle-apply',{...ws,request_id:u(21)});assert.deepEqual([r.status,r.body.version_no,r.body.suspension_mode],[201,2,'TERMINAL']);
  assert.ok(seen.every(([,i])=>i.authorization==='Bearer x'));
  const q=seen.find(([k])=>k==='slq')[1];assert.deepEqual(Object.keys(q).sort(),['authorization','mode','reviewUntil','scopeId','tenantId']);
  const n=seen.length;
  for(const [op,body] of [['support-lifecycle',{...ws,action_key:ACTION}],['support-lifecycle',{tenant_id:T}],['support-lifecycle',{tenant_id:'x',scope_id:S}],
    ['support-lifecycle-request',{...ws,suspension_mode:'DEFAULT',review_until:UNTIL}],['support-lifecycle-request',{...ws,suspension_mode:null,review_until:UNTIL}],
    ['support-lifecycle-request',{...ws,suspension_mode:'TERMINAL'}],['support-lifecycle-request',{...ws,suspension_mode:'TERMINAL',review_until:'tomorrow'}],
    ['support-lifecycle-request',{...ws,suspension_mode:'TERMINAL',review_until:UNTIL,quorum:1}],['support-lifecycle-apply',{...ws,request_id:'r'}],
    ['support-lifecycle-apply',{...ws,request_id:u(21),suspension_mode:'REVERSIBLE'}],['support-lifecycle-x',ws]]){
    const x=await post(h,op,body);assert.equal(x.status,op==='support-lifecycle-x'?403:400,`${op} ${JSON.stringify(body)}`);}
  assert.equal(seen.length,n,'nothing reached the database');
  // A refusal from the database and an absent capability are the same uniform 403.
  const refusing=route(lifecycle({async supportLifecycle(){throw Object.assign(new Error('authority held'),{code:'42501'});}}));
  for(const [op,body] of [['support-lifecycle',ws],['support-lifecycle-request',{...ws,suspension_mode:'REVERSIBLE',review_until:UNTIL}],['support-lifecycle-apply',{...ws,request_id:u(21)}]])
    assert.deepEqual(await post(refusing,op,body),{status:403,body:{code:'held',effect_refs:[]}});
});
