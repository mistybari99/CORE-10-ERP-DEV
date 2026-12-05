// Owner preview usability (CR-B02-MC-OWNER-PREVIEW-USABILITY-01): the browse summary route, named workspace lists, readable action labels and
// capability-driven controls. Display helpers never authorize; the route summarises an action only after the same READ check as single reads.
import test from 'node:test';import assert from 'node:assert/strict';
import {createApprovalSettingsRoute} from '../src/approval-settings-route.ts';
import {isWorkspaceList,actionLabel,allowedControls} from '../web/approval-settings.js';
const u=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,T=u(1),S=u(2);
const post=(h,body,auth='Bearer x')=>h({method:'POST',path:'/api/v1/approval-settings/overview',authorization:auth,body});
const version=(n,state,amount)=>({id:u(50+n),versionNo:n,state,supersedesId:null,parameters:{threshold_amount:amount,currency:'XTS'},basePolicyVersionId:null,actorId:u(9),at:'1',chain:'c'});
function deps({readable=['a.effective','a.proposed','a.none'],overview=true,refuse=false}={}){
  const calls=[];
  const service={
    async authorizeRead(auth,t,s,a){calls.push(['read',a]);return auth==='Bearer x'&&t===T&&s===S&&readable.includes(a);},
    async history(t,s,a){return {status:'OK',versions:a==='a.effective'?[version(1,'PROPOSED','25000')]:a==='a.proposed'?[version(1,'PROPOSED','10000')]:[]};},
    async status(t,s,a){return a==='a.effective'?'EFFECTIVE':a==='a.proposed'?'PROPOSED':'SETUP_REQUIRED';}};
  const lifecycle={
    async terminationHistory(auth,t,s,a){return a==='a.proposed'?[{id:u(70),settingsVersionId:u(52),seq:1,kind:'SUSPEND',reason:'paused',actorId:u(9),at:'1'}]:[];},
    async effective(auth,t,s,a){return a==='a.effective'?{settingsVersionId:u(51),versionNo:1,policyVersionId:u(60),adoptionId:u(61),parameters:{threshold_amount:'25000',currency:'XTS'},effectiveFrom:new Date('2026-12-05T17:58:08Z'),effectiveTo:null}:null;},
    ...(overview?{async overview(auth,t,s){calls.push(['overview',auth,t,s]);if(refuse)throw new Error('authority held');
      return {actions:[{actionKey:'a.effective',subjectKind:'MONETARY'},{actionKey:'a.proposed',subjectKind:'MONETARY'},{actionKey:'a.none',subjectKind:'MONETARY'},{actionKey:'a.hidden',subjectKind:'MONETARY'},{actionKey:'bad key',subjectKind:'MONETARY'}],
        capabilities:['approval_settings.read']};}}:{})};
  return {h:createApprovalSettingsRoute({service,mandatoryReview:async()=>true,isEffective:async()=>true,lifecycle}),calls};
}
test('overview summarises only READ-authorized, well-formed actions with their real state and effective limit',async()=>{
  const {h,calls}=deps();const r=await post(h,{tenant_id:T,scope_id:S});
  assert.equal(r.status,200);
  assert.deepEqual(r.body.actions.map(a=>[a.action_key,a.status]),[['a.effective','EFFECTIVE'],['a.proposed','PROPOSED'],['a.none','SETUP_REQUIRED']]);
  assert.deepEqual(r.body.actions[0].effective,{version_no:1,threshold_amount:'25000',currency:'XTS',effective_from:'2026-12-05T17:58:08.000Z',effective_to:null});
  assert.deepEqual(r.body.actions[1].latest,{version_no:1,state:'PROPOSED',threshold_amount:'10000',currency:'XTS'});
  assert.equal(r.body.actions[2].latest,null);
  assert.deepEqual(r.body.actions[1].last_event,{kind:'SUSPEND',reason:'paused',at:'1'});assert.equal(r.body.actions[0].last_event,null);
  assert.deepEqual(r.body.capabilities,['approval_settings.read']);
  assert.ok(calls.some(c=>c[0]==='read'&&c[1]==='a.hidden'),'an action without READ is checked and then omitted');
  assert.ok(!calls.some(c=>c[0]==='read'&&c[1]==='bad key'),'a malformed key is never queried');
});
test('overview refuses missing bearer, extra or missing fields, bad ids, an absent adapter and any database refusal uniformly',async()=>{
  let {h,calls}=deps();
  assert.equal((await post(h,{tenant_id:T,scope_id:S},'')).status,401);
  for(const body of [{tenant_id:T},{tenant_id:T,scope_id:S,action_key:'a.effective'},{tenant_id:'x',scope_id:S},{tenant_id:T,scope_id:S,capabilities:['x']}])
    assert.equal((await post(h,body)).status,400,JSON.stringify(body));
  assert.equal(calls.length,0);
  ({h}=deps({overview:false}));assert.deepEqual(await post(h,{tenant_id:T,scope_id:S}),{status:403,body:{code:'held',effect_refs:[]}});
  ({h}=deps({refuse:true}));assert.deepEqual(await post(h,{tenant_id:T,scope_id:S}),{status:403,body:{code:'held',effect_refs:[]}});
});
test('named workspace lists are accepted, anything else is rejected',()=>{
  assert.ok(isWorkspaceList([{tenant_id:T,scope_id:S}]));
  assert.ok(isWorkspaceList([{tenant_id:T,scope_id:S,name:'DEMO — Misty Bari',scope_kind:'TENANT'}]));
  assert.ok(!isWorkspaceList([{tenant_id:T,scope_id:S,name:''}]));
  assert.ok(!isWorkspaceList([{tenant_id:T,scope_id:S,name:'x'.repeat(201)}]));
  assert.ok(!isWorkspaceList([{tenant_id:T,scope_id:S,role:'owner'}]));
  assert.ok(!isWorkspaceList([{tenant_id:'x',scope_id:S,name:'n'}]));
});
test('actions read as words in every language, with the locale label first',()=>{
  assert.equal(actionLabel('demo.purchase.approval',{'action.demo.purchase.approval':'ক্রয় অনুমোদন'}),'ক্রয় অনুমোদন');
  assert.equal(actionLabel('demo.stock_adjustment.approval',{}),'Stock adjustment approval');
  assert.equal(actionLabel('fixture.e2e.purchase',null),'Fixture e2e purchase');
});
test('controls follow the caller’s own capabilities; read-only shows none',()=>{
  const none=allowedControls(['approval_settings.read']);assert.ok(Object.values(none).every(v=>v===false));
  assert.ok(Object.values(allowedControls(undefined)).every(v=>v===false));
  const reviewer=allowedControls(['approval_settings.read','ReviewAction']);
  assert.deepEqual(Object.entries(reviewer).filter(([,v])=>v).map(([k])=>k).sort(),['approve','reject']);
  const proposer=allowedControls(['approval_settings.propose','approval_settings.withdraw']);
  assert.deepEqual(Object.entries(proposer).filter(([,v])=>v).map(([k])=>k).sort(),['submit','withdraw']);
});

test('overview derives status from the versions and effective settings it read, with the service\'s rule',async()=>{
  const v=(n,state,amount,id,supersedes=null)=>({id,versionNo:n,state,supersedesId:supersedes,parameters:{threshold_amount:amount,currency:'XTS'},basePolicyVersionId:null,actorId:u(9),at:'1',chain:'c'});
  const cases={
    // adopted v1, newer pending v2: still EFFECTIVE (a later pending proposal never disables an adopted one)
    adopted_then_pending:{versions:[v(1,'PROPOSED','100',u(81)),v(2,'PROPOSED','200',u(82))],eff:u(81),want:'EFFECTIVE'},
    // adopted version whose proposal was later withdrawn: not effective; newest is WITHDRAWN
    withdrawn_after:{versions:[v(1,'PROPOSED','100',u(83)),v(2,'WITHDRAWN','100',u(84),u(83))],eff:u(83),want:'SETUP_REQUIRED'},
    open_only:{versions:[v(1,'PROPOSED','300',u(85))],eff:null,want:'PROPOSED'},
    only_withdrawn:{versions:[v(1,'PROPOSED','300',u(86)),v(2,'WITHDRAWN','300',u(87),u(86))],eff:null,want:'SETUP_REQUIRED'},
    none:{versions:[],eff:null,want:'SETUP_REQUIRED'},
    effective_id_not_in_history:{versions:[v(1,'PROPOSED','100',u(88))],eff:u(89),want:'PROPOSED'}};
  for(const [name,c] of Object.entries(cases)){
    const service={async authorizeRead(){return true;},async history(){return {status:'OK',versions:c.versions};},async status(){throw new Error('overview must not call status()');}};
    const lifecycle={async effective(){return c.eff?{settingsVersionId:c.eff,versionNo:1,policyVersionId:u(60),adoptionId:u(61),parameters:{threshold_amount:'100',currency:'XTS'},effectiveFrom:new Date('2026-12-05T17:58:08Z'),effectiveTo:null}:null;},
      async terminationHistory(){return [];},async overview(){return {actions:[{actionKey:'a.x',subjectKind:'MONETARY'}],capabilities:['approval_settings.read']};}};
    const r=await post(createApprovalSettingsRoute({service,mandatoryReview:async()=>true,isEffective:async()=>true,lifecycle}),{tenant_id:T,scope_id:S});
    assert.equal(r.status,200,name);assert.equal(r.body.actions[0].status,c.want,name);
  }
});
test('history that cannot be verified reports SETUP_REQUIRED and never leaks versions',async()=>{
  const service={async authorizeRead(){return true;},async history(){return {status:'HELD'};}};
  const lifecycle={async effective(){return null;},async terminationHistory(){return [];},async overview(){return {actions:[{actionKey:'a.x',subjectKind:'MONETARY'}],capabilities:[]};}};
  const r=await post(createApprovalSettingsRoute({service,mandatoryReview:async()=>true,lifecycle}),{tenant_id:T,scope_id:S});
  assert.deepEqual([r.status,r.body.actions[0].status,r.body.actions[0].versions,r.body.actions[0].latest],[200,'SETUP_REQUIRED',0,null]);
});
test('a failure in one action\'s reads holds the whole overview uniformly and keeps actions independent',async()=>{
  const service={async authorizeRead(a,t,s,k){return true;},async history(t,s,k){if(k==='a.bad')throw new Error('boom');return {status:'OK',versions:[]};}};
  const lifecycle={async effective(){return null;},async terminationHistory(){return [];},async overview(){return {actions:[{actionKey:'a.ok',subjectKind:'MONETARY'},{actionKey:'a.bad',subjectKind:'MONETARY'}],capabilities:[]};}};
  assert.deepEqual(await post(createApprovalSettingsRoute({service,mandatoryReview:async()=>true,lifecycle}),{tenant_id:T,scope_id:S}),{status:403,body:{code:'held',effect_refs:[]}});
});

test('without an injected effectiveness check nothing is EFFECTIVE (route contract)',async()=>{
  const v={id:u(90),versionNo:1,state:'PROPOSED',supersedesId:null,parameters:{threshold_amount:'1',currency:'XTS'},basePolicyVersionId:null,actorId:u(9),at:'1',chain:'c'};
  const service={async authorizeRead(){return true;},async history(){return {status:'OK',versions:[v]};}};
  const lifecycle={async effective(){return {settingsVersionId:u(90),versionNo:1,policyVersionId:u(60),adoptionId:u(61),parameters:{threshold_amount:'1',currency:'XTS'},effectiveFrom:new Date('2026-12-05T17:58:08Z'),effectiveTo:null};},
    async terminationHistory(){return [];},async overview(){return {actions:[{actionKey:'a.x',subjectKind:'MONETARY'}],capabilities:[]};}};
  const r=await post(createApprovalSettingsRoute({service,mandatoryReview:async()=>true,lifecycle}),{tenant_id:T,scope_id:S});
  assert.equal(r.body.actions[0].status,'PROPOSED');
});
test('an action without READ is omitted and none of its data is read before the READ check resolves',async()=>{
  const order=[];let release;const gate=new Promise(r=>{release=r;});
  const service={async authorizeRead(a,t,s,k){order.push('auth:'+k);if(k==='a.slow'){await gate;}return k!=='a.denied';},
    async history(t,s,k){order.push('history:'+k);return {status:'OK',versions:[]};}};
  const lifecycle={async effective(a,t,s,k){order.push('effective:'+k);return null;},async terminationHistory(a,t,s,k){order.push('events:'+k);return [];},
    async overview(){return {actions:[{actionKey:'a.slow',subjectKind:'MONETARY'},{actionKey:'a.denied',subjectKind:'MONETARY'},{actionKey:'a.ok',subjectKind:'MONETARY'}],capabilities:[]};}};
  const pending=post(createApprovalSettingsRoute({service,mandatoryReview:async()=>true,isEffective:async()=>true,lifecycle}),{tenant_id:T,scope_id:S});
  await new Promise(r=>setTimeout(r,20));
  assert.ok(!order.some(x=>x.endsWith(':a.slow')&&!x.startsWith('auth:')),'nothing is read for a.slow before its READ check resolves: '+order);
  release();const r=await pending;
  assert.deepEqual(r.body.actions.map(a=>a.action_key).sort(),['a.ok','a.slow']);
  assert.ok(!order.some(x=>x.endsWith(':a.denied')&&!x.startsWith('auth:')),'no data read for the denied action: '+order);
});
