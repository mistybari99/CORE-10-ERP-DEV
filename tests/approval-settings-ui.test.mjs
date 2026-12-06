import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {validateApprovalSettings,parseRoles,FIELD_ERRORS,isWorkspaceList,validActionKey} from '../web/approval-settings.js';
import {parseApprovalThresholdParameters} from '../src/approval-policy.ts';
const base={independent:'independent.required',threshold_amount:'42',currency:'XTS',reviewer_role_keys:'fixture.review',expiry_minutes:'11',qualification_age_minutes:'7',required_reviewer_count:'2'};
const toServer=v=>({action_key:'fixture.purchase',threshold_amount:v.threshold_amount,currency:v.currency,reviewer_role_keys:parseRoles(v.reviewer_role_keys),independent:v.independent==='independent.required',expiry_minutes:/^[0-9]+$/.test(v.expiry_minutes)?Number(v.expiry_minutes):NaN,qualification_age_minutes:/^[0-9]+$/.test(v.qualification_age_minutes)?Number(v.qualification_age_minutes):NaN,required_reviewer_count:/^[0-9]+$/.test(v.required_reviewer_count)?Number(v.required_reviewer_count):NaN});
const serverOk=v=>{try{parseApprovalThresholdParameters(toServer(v));return true;}catch{return false;}};
test('the browser preview rules agree with the server parser on a battery of values (drift guard)',()=>{
  const bad={threshold_amount:['','-1','01','1.123456789','abc','1e3',' 5','9'.repeat(37)],currency:['','xts','XT','XTSS','1TS'],
    reviewer_role_keys:['',' , ','a,a','bad key','x'.repeat(161)],expiry_minutes:['','0','-3','1.5','abc','99999999999999999'],qualification_age_minutes:['','0','-3','1.5','abc','52560001','99999999999999999'],required_reviewer_count:['','0','-1','1.5','abc','21','99']};
  assert.equal(validateApprovalSettings(base).length,0);assert.equal(serverOk(base),true);
  for(const [field,values] of Object.entries(bad))for(const value of values){const v={...base,[field]:value};
    assert.equal(validateApprovalSettings(v).length===0,serverOk(v),`${field}=${JSON.stringify(value)}`);assert.ok(validateApprovalSettings(v).includes(field),`${field}=${JSON.stringify(value)}`);}
  for(const good of [{threshold_amount:'0'},{threshold_amount:'12.5'},{currency:'ABC'},{reviewer_role_keys:'a.b, c:d'},{expiry_minutes:'1'},{qualification_age_minutes:'1'},{qualification_age_minutes:'52560000'},{required_reviewer_count:'1'},{required_reviewer_count:'20'}]){const v={...base,...good};assert.equal(validateApprovalSettings(v).length,0);assert.equal(serverOk(v),true);}
});
test('the alternative independence option is never accepted and nothing is selected by default',()=>{
  assert.deepEqual(validateApprovalSettings({...base,independent:'independent.not_required'}),['independent']);
  assert.deepEqual(validateApprovalSettings({...base,independent:null}),['independent']);assert.deepEqual([...validateApprovalSettings(null)].sort(),['currency','expiry_minutes','independent','qualification_age_minutes','required_reviewer_count','reviewer_role_keys','threshold_amount']);
  const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');assert.ok(!/\schecked\b/.test(html));assert.ok(!/\svalue="[^"]*\d/.test(html.replace('independent.required','').replace('independent.not_required','')));
});
test('all three language profiles carry every settings string, and none is empty',()=>{
  const d=JSON.parse(readFileSync(new URL('../web/locales.json',import.meta.url),'utf8'));
  const keys=['settingsTitle','settingsNotice','settingsSetupRequired','settingsIndependence','settingsRecommended','settingsAlternative','settingsThreshold','settingsCurrency','settingsRoles','settingsExpiry','settingsCheck','settingsValid','settingsInvalid','settingsWorkspace','settingsAction','settingsQualAge','settingsLoad','settingsSubmit','settingsWithdraw','settingsHistory','settingsProposed','settingsEffective','settingsHeld','settingsSubmitted','settingsWithdrawn','lcTitle','lcNone','lcEffectiveLine','lcApproval','lcRule','lcProof','lcStart','lcEnd','lcSchema','lcPublish','lcPublication','lcAdopt','lcReason','lcSuspend','lcResume','lcRevoke','lcEvents','lcPublished','lcAdopted','lcEnded','lcResumed',...Object.values(FIELD_ERRORS),'lcReviewUntil','lcQuorum','lcRequestId','lcVersionKey','lcArtifact','lcRequestRegister','lcRequestPublish','lcApprove','lcReject','lcRegister','lcRequested','lcVoted','lcRegistered'];
  for(const l of ['BN','ENG_BNG','EN'])for(const k of keys)assert.ok(typeof d.messages[k]?.[l]==='string'&&d.messages[k][l].length>8,`${l}.${k}`);
  assert.ok(/[ঀ-৿]/.test(d.messages.settingsTitle.BN));
});
test('the alternative option is accepted only where the server catalog offers it; mandatory review can never be disabled by the browser',()=>{
  const alt={...base,independent:'independent.not_required'};
  assert.deepEqual(validateApprovalSettings(alt),['independent']);assert.deepEqual(validateApprovalSettings(alt,{allowAlternative:false}),['independent']);
  assert.deepEqual(validateApprovalSettings(alt,{allowAlternative:true}),[]);assert.deepEqual(validateApprovalSettings({...alt,independent:'bogus'},{allowAlternative:true}),['independent']);
  assert.deepEqual(validateApprovalSettings(base,{allowAlternative:'yes'}),[]);assert.deepEqual(validateApprovalSettings(alt,{allowAlternative:'yes'}),['independent']);
});
test('workspaces must be exactly server-shaped {tenant_id,scope_id} UUID pairs; action keys follow the server key rule',()=>{
  const u='12345678-1234-4012-8123-123456789001',v='12345678-1234-4012-8123-123456789002';
  assert.equal(isWorkspaceList([{tenant_id:u,scope_id:v}]),true);assert.equal(isWorkspaceList([]),true);
  for(const bad of [null,{},'x',[null],[{tenant_id:u}],[{tenant_id:u,scope_id:v,principal:u}],[{tenant_id:'x',scope_id:v}],[{tenant_id:u,scope_id:v},1]])assert.equal(isWorkspaceList(bad),false);
  assert.equal(validActionKey('fixture.purchase'),true);for(const bad of ['','a b','x'.repeat(161),null,7])assert.equal(validActionKey(bad),false);
});
