import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {validateApprovalSettings,parseRoles,FIELD_ERRORS} from '../web/approval-settings.js';
import {parseApprovalThresholdParameters} from '../src/approval-policy.ts';
const base={independent:'independent.required',threshold_amount:'42',currency:'XTS',reviewer_role_keys:'fixture.review',expiry_minutes:'11'};
const toServer=v=>({action_key:'fixture.purchase',threshold_amount:v.threshold_amount,currency:v.currency,reviewer_role_keys:parseRoles(v.reviewer_role_keys),independent:v.independent==='independent.required',expiry_minutes:/^[0-9]+$/.test(v.expiry_minutes)?Number(v.expiry_minutes):NaN});
const serverOk=v=>{try{parseApprovalThresholdParameters(toServer(v));return true;}catch{return false;}};
test('the browser preview rules agree with the server parser on a battery of values (drift guard)',()=>{
  const bad={threshold_amount:['','-1','01','1.123456789','abc','1e3',' 5','9'.repeat(37)],currency:['','xts','XT','XTSS','1TS'],
    reviewer_role_keys:['',' , ','a,a','bad key','x'.repeat(161)],expiry_minutes:['','0','-3','1.5','abc','99999999999999999']};
  assert.equal(validateApprovalSettings(base).length,0);assert.equal(serverOk(base),true);
  for(const [field,values] of Object.entries(bad))for(const value of values){const v={...base,[field]:value};
    assert.equal(validateApprovalSettings(v).length===0,serverOk(v),`${field}=${JSON.stringify(value)}`);assert.ok(validateApprovalSettings(v).includes(field),`${field}=${JSON.stringify(value)}`);}
  for(const good of [{threshold_amount:'0'},{threshold_amount:'12.5'},{currency:'ABC'},{reviewer_role_keys:'a.b, c:d'},{expiry_minutes:'1'}]){const v={...base,...good};assert.equal(validateApprovalSettings(v).length,0);assert.equal(serverOk(v),true);}
});
test('the alternative independence option is never accepted and nothing is selected by default',()=>{
  assert.deepEqual(validateApprovalSettings({...base,independent:'independent.not_required'}),['independent']);
  assert.deepEqual(validateApprovalSettings({...base,independent:null}),['independent']);assert.deepEqual([...validateApprovalSettings(null)].sort(),['currency','expiry_minutes','independent','reviewer_role_keys','threshold_amount']);
  const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');assert.ok(!/\schecked\b/.test(html));assert.ok(!/\svalue="[^"]*\d/.test(html.replace('independent.required','').replace('independent.not_required','')));
});
test('all three locales carry every settings string, and none is empty',()=>{
  const d=JSON.parse(readFileSync(new URL('../web/locales.json',import.meta.url),'utf8'));
  const keys=['settingsTitle','settingsNotice','settingsSetupRequired','settingsIndependence','settingsRecommended','settingsAlternative','settingsThreshold','settingsCurrency','settingsRoles','settingsExpiry','settingsCheck','settingsValid','settingsInvalid',...Object.values(FIELD_ERRORS)];
  for(const l of ['en','bn','en-bn'])for(const k of keys)assert.ok(typeof d[l][k]==='string'&&d[l][k].length>8,`${l}.${k}`);
  assert.ok(/[ঀ-৿]/.test(d.bn.settingsTitle));
});
