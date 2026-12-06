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
test('support lifecycle panel (042 D1): no default, consequences shown, only the person\'s choice is forwarded, controls follow capabilities',async()=>{
  const {mountApprovalSettings}=await import('../web/approval-settings.js');
  const {createLanguage}=await import('../web/language.js');
  const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
  assert.deepEqual([...html.matchAll(/name="suspension_mode" value="([A-Z]+)"/g)].map(m=>m[1]),['REVERSIBLE','TERMINAL']);
  assert.ok(!/name="suspension_mode"[^>]*checked/.test(html),'no mode is preselected');
  const bundle=JSON.parse(readFileSync(new URL('../web/locales.json',import.meta.url),'utf8'));
  for(const l of ['BN','ENG_BNG','EN'])for(const k of ['slTitle','slNotice','slNotConfigured','slCurrent','slMode','supportMode.REVERSIBLE','supportMode.TERMINAL','slFloors','slRequest','slApply','slApplied','slRequested','slVersionLine','slRequestLine','supportModeName.REVERSIBLE','supportModeName.TERMINAL'])
    assert.ok(typeof bundle.messages[k]?.[l]==='string'&&bundle.messages[k][l].length>2,`${l}.${k}`);
  const nodes=new Map();
  const el=()=>Object.assign(new EventTarget(),{hidden:false,disabled:false,textContent:'',value:'',dataset:{},children:[],options:[],
    replaceChildren(...c){this.children=c;},append(...c){this.children.push(...c);}});
  const field=()=>Object.assign(el(),{value:''});
  const form=()=>{const f=el();f.elements=new Proxy({},{get:(o,k)=>typeof k==='string'?(o[k]??=field()):undefined});return f;};
  const get=sel=>{if(!nodes.has(sel))nodes.set(sel,sel.endsWith('-form')?form():el());return nodes.get(sel);};
  const root={querySelector:get,querySelectorAll:()=>[]};
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,writable:true,value:{createElement:()=>el()}});
  try{
    const T='12345678-1234-4012-8123-123456789001',S='12345678-1234-4012-8123-123456789002';
    let caps=['approval_settings.read','ConfigureSupportLifecycle','ReviewAction'],state={current:null,versions:[],requests:[]};
    const posts=[];
    const reply={overview:()=>({status:200,body:{actions:[],capabilities:caps}}),'support-lifecycle':()=>({status:200,body:state}),
      'support-lifecycle-request':()=>({status:201,body:{request_id:'r-1'}}),vote:()=>({status:201,body:{decision_id:'d-1',request_state:'APPROVED'}}),
      'support-lifecycle-apply':()=>{state={current:{setting_id:'s-1',version_no:1,suspension_mode:'TERMINAL',effective_from:'2026-12-06T00:00:00.000Z'},
        versions:[{setting_id:'s-1',version_no:1,suspension_mode:'TERMINAL',effective_from:'2026-12-06T00:00:00.000Z'}],requests:[]};
        return {status:201,body:{setting_id:'s-1',version_no:1,suspension_mode:'TERMINAL',effective_from:'2026-12-06T00:00:00.000Z'}};}};
    const ui=mountApprovalSettings(root);ui.render(createLanguage(bundle,'EN'));
    get('#settings-workspace').value='0';
    ui.connect({workspaces:[{tenant_id:T,scope_id:S}],post:async(op,body)=>{posts.push([op,body]);return reply[op]?.()??{status:403,body:null};}});
    const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
    await settle();
    const stateLine=get('#support-lifecycle-state'),slForm=get('#support-lifecycle-form');
    assert.equal(stateLine.textContent,bundle.messages.slNotConfigured.EN);assert.equal(slForm.hidden,false);
    // No mode chosen: nothing is sent.
    const before=posts.length;get('#support-lifecycle-request').dispatchEvent(new Event('click'));await settle();
    assert.equal(posts.length,before);assert.equal(get('#settings-result').textContent,bundle.messages.settingsHeld.EN);
    slForm.elements.suspension_mode.value='TERMINAL';slForm.elements.review_until.value='2026-12-07T00:00:00Z';
    get('#support-lifecycle-request').dispatchEvent(new Event('click'));await settle();
    assert.deepEqual(posts.find(p=>p[0]==='support-lifecycle-request')[1],{tenant_id:T,scope_id:S,suspension_mode:'TERMINAL',review_until:'2026-12-07T00:00:00Z'});
    assert.equal(slForm.elements.request_id.value,'r-1');
    slForm.elements.reason.value='synthetic review';get('#support-lifecycle-approve').dispatchEvent(new Event('click'));await settle();
    assert.deepEqual(posts.find(p=>p[0]==='vote')[1],{tenant_id:T,scope_id:S,action_key:'ConfigureSupportLifecycle',request_id:'r-1',decision:'APPROVE',reason:'synthetic review'});
    get('#support-lifecycle-apply').dispatchEvent(new Event('click'));await settle();
    assert.deepEqual(posts.find(p=>p[0]==='support-lifecycle-apply')[1],{tenant_id:T,scope_id:S,request_id:'r-1'});
    assert.equal(stateLine.textContent,'In force: End for good · v1 · from 2026-12-06T00:00:00.000Z');
    assert.equal(get('#support-lifecycle-versions').children.length,1);
    // A reviewer without ConfigureSupportLifecycle sees the vote controls only; a refused read claims nothing.
    caps=['approval_settings.read','ReviewAction'];ui.connect({workspaces:[{tenant_id:T,scope_id:S}],post:async(op,body)=>reply[op]?.()??{status:403,body:null}});await settle();
    assert.deepEqual([get('#support-lifecycle-request').hidden,get('#support-lifecycle-apply').hidden,get('#support-lifecycle-approve').hidden],[true,true,false]);
    reply['support-lifecycle']=()=>({status:403,body:{code:'held'}});ui.connect({workspaces:[{tenant_id:T,scope_id:S}],post:async(op)=>reply[op]?.()??{status:403,body:null}});await settle();
    assert.deepEqual([stateLine.hidden,slForm.hidden],[true,true]);
  }finally{if(prior)Object.defineProperty(globalThis,'document',prior);else delete globalThis.document;}
});
