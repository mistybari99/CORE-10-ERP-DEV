import {readFileSync} from 'node:fs';
// Owner preview usability (CR-B02-MC-OWNER-PREVIEW-USABILITY-01): the browse summary route, named workspace lists, readable action labels and
// capability-driven controls. Display helpers never authorize; the route summarises an action only after the same READ check as single reads.
import test from 'node:test';import assert from 'node:assert/strict';
import {createApprovalSettingsRoute} from '../src/approval-settings-route.ts';
import {isWorkspaceList,actionLabel,allowedControls} from '../web/approval-settings.js';
import {createLanguage,validateBundle,initialProfile,parseTemplate,PROFILE_IDS,PROFILE_NAMES,SAFE_FAILURE} from '../web/language.js';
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
test('actions read from the shared catalog; without a reviewed resource the original key is shown, never a synthesized label',()=>{
  const bundle=JSON.parse(readFileSync(new URL('../web/locales.json',import.meta.url),'utf8'));
  assert.equal(actionLabel('demo.purchase.approval',createLanguage(bundle,'BN')),'পারচেজ অ্যাপ্রুভাল');
  assert.equal(actionLabel('demo.purchase.approval',createLanguage(bundle,'ENG_BNG')),'Purchase Approval');
  assert.equal(actionLabel('demo.purchase.approval',createLanguage(bundle,'EN')),'Purchase approval');
  assert.equal(actionLabel('fixture.e2e.purchase',createLanguage(bundle,'BN')),'fixture.e2e.purchase');
  assert.equal(actionLabel('fixture.e2e.purchase',null),'fixture.e2e.purchase');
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

// ---- Shared Language System (CR-MC04-OWNER-LANGUAGE-CONFORMANCE-01, CR-MC04-LANGUAGE-SHARED-FOUNDATION-01) ----
// Source: CP0025 master/language (OWNER_LANGUAGE_SYSTEM_ORIGINAL.md, 01_LANGUAGE_ARCHITECTURE.md, 06/07/08). These checks
// gate release qualification; they are not linguistic approval, which needs native and domain review.
const LANG_BUNDLE=()=>JSON.parse(readFileSync(new URL('../web/locales.json',import.meta.url),'utf8'));
const WEB=name=>readFileSync(new URL('../web/'+name,import.meta.url),'utf8');
test('OLS-T02: exactly three independent profiles with invariant names in order, and the bundle passes release qualification',()=>{
  const b=LANG_BUNDLE();
  assert.deepEqual(validateBundle(b),[]);
  assert.deepEqual(b.profiles.map(p=>[p.id,p.name]),[['BN','বাংলা'],['ENG_BNG','Eng-Bng'],['EN','English']]);
  assert.deepEqual(PROFILE_IDS,['BN','ENG_BNG','EN']);
  const html=WEB('index.html');
  assert.deepEqual([...html.matchAll(/<option value="([^"]+)" lang="([^"]+)">([^<]+)<\/option>/g)].filter(m=>PROFILE_IDS.includes(m[1])).map(m=>[m[1],m[3]]),
    PROFILE_IDS.map(id=>[id,PROFILE_NAMES[id]]));
  // Profile IDs and BCP 47 tags are separate: Eng-Bng is never tagged as Latin-script Bengali, and 'en-bn' is not a locale.
  for(const text of [html,WEB('shell.js'),WEB('language.js').replace(/const LEGACY[^\n]*\n/,''),JSON.stringify(b)]) assert.ok(!/bn-Latn|"en-bn"/.test(text));
  assert.equal(b.profiles.find(p=>p.id==='ENG_BNG').lang,'bn');
});
test('OLS-T04: no Romanized Bengali anywhere; Bengali and Eng-Bng sentences are in Bengali script',()=>{
  const b=LANG_BUNDLE();
  for(const bad of ['Apni sign in korechhen','Bhasha','Khoroch onumodon','Bortoman settings load korun','Kormokhetro','Prostabito','Setup dorkar'])
    assert.ok(!JSON.stringify(b).includes(bad),bad);
  for(const [key,e] of Object.entries(b.messages)){
    if(['message','status','error','guidance'].includes(e.type)&&e.ENG_BNG) assert.ok(/[\u0980-\u09FF]/.test(e.ENG_BNG),'ENG_BNG sentence in Bengali script: '+key);
    if(e.BN&&e.script!=='latin') assert.ok(/[\u0980-\u09FF]/.test(e.BN),'BN in Bengali script: '+key);
    assert.ok(!/[\u0980-\u09FF]/.test(e.EN),'EN has no Bengali: '+key);
  }
  // Representative examples, read in each mode (familiar English terms in Bengali script / English spelling).
  const t=id=>createLanguage(b,id).t;
  assert.equal(t('BN')('settingsTitle'),'অ্যাপ্রুভাল সেটিংস');
  assert.equal(t('ENG_BNG')('closedDetail'),'এই Session-এ কোনো Workspace বা Business Action নেই।');
  assert.equal(t('EN')('closedDetail'),'This session has no workspace or business actions.');
});
test('OLS-T08 / T16: one central term dictionary; each term renders the same approved wording in every key and avoided words never appear',()=>{
  const b=LANG_BUNDLE();
  assert.equal(b.terms['TERM-042'].BN,'অ্যাপ্রুভাল');assert.equal(b.terms['TERM-002'].BN,'কাস্টমার');assert.equal(b.terms['LT-WORKSPACE'].BN,'ওয়ার্কস্পেস');
  const avoid=Object.values(b.terms).flatMap(x=>x.avoid_BN);
  for(const [key,e] of Object.entries(b.messages)) for(const w of avoid) assert.ok(!e.BN.includes(w),key+' uses avoided '+w);
  // A terminology revision is one bundle change: the validator then rejects every key still using the old wording.
  const revised=structuredClone(b);revised.terms['LT-WORKSPACE'].BN='ওয়ার্ক-স্পেস';
  assert.ok(validateBundle(revised).some(e=>e.startsWith('term_use:BN:')));
  assert.deepEqual(Object.keys(revised.messages),Object.keys(b.messages),'a terminology change never changes keys or business values');
});
test('OLS-T11 / T32: every text the shipped shell and panel render is registered in the shared catalog for all three profiles',()=>{
  const b=LANG_BUNDLE();
  const used=new Set([...WEB('index.html').matchAll(/data-key="([^"]+)"/g)].map(m=>m[1]));
  for(const src of [WEB('shell.js'),WEB('approval-settings.js')]) for(const m of src.matchAll(/\bt\('([A-Za-z.]*[A-Za-z])'/g)) used.add(m[1]);
  for(const stage of ['loading','closed','error','signedIn','signinError']){used.add(stage);used.add(stage+'Detail');}
  for(const m of WEB('approval-settings.js').matchAll(/say\('([A-Za-z]+)'\)/g)) used.add(m[1]);
  for(const m of WEB('approval-settings.js').matchAll(/:'(err[A-Za-z]+)'/g)) used.add(m[1]);
  for(const k of ['event.SUSPEND','event.RESUME','event.REVOKE','versionState.PROPOSED','versionState.WITHDRAWN','missingResource']) used.add(k);
  assert.ok(used.size>90);
  for(const k of used) for(const p of PROFILE_IDS) assert.equal(typeof b.messages[k]?.[p],'string',p+' '+k);
});
test('OLS-T18: a missing resource uses the approved fallback visibly with a redacted diagnostic; a missing key never shows a raw key',()=>{
  const b=LANG_BUNDLE();const broken=structuredClone(b);delete broken.messages.settingsHeld.BN;
  assert.ok(validateBundle(broken).includes('missing:BN:settingsHeld'),'release qualification fails on a missing resource');
  const seen=[];const lang=createLanguage(broken,'BN',{onDiagnostic:e=>seen.push(e)});
  const r=lang.resolve('settingsHeld');
  assert.equal(r.fallback,true);assert.equal(r.profile,'EN');assert.equal(r.text,b.messages.settingsHeld.EN);
  assert.deepEqual(seen.slice(0,1),[{code:'fallback',key:'settingsHeld',profile:'BN',bundle_version:b.bundle_version}]);
  assert.equal(lang.t('settingsHeld'),b.messages.settingsHeld.EN+' [English]','text from another profile is visibly marked');
  // At load only structural errors reject the bundle; one missing entry is handled by this per-key fallback.
  assert.deepEqual(validateBundle(broken,{structuralOnly:true}),[]);
  const none=lang.resolve('noSuchKey',{secret:'do-not-log'});
  assert.equal(none.text,SAFE_FAILURE.BN.missing);assert.ok(!none.text.includes('noSuchKey'));
  assert.ok(!JSON.stringify(seen).includes('do-not-log'),'diagnostics never carry parameters');
  for(const p of PROFILE_IDS) for(const f of ['status','detail','retry','choose','missing']) assert.ok(SAFE_FAILURE[p][f].length>3);
});
test('OLS-T19 / T20 / PARITY-01: typed templates format counts by profile and pass canonical values and original names through unchanged',()=>{
  const b=LANG_BUNDLE();const L=Object.fromEntries(PROFILE_IDS.map(p=>[p,createLanguage(b,p)]));
  assert.equal(L.EN.t('signedInWorkspaces',{n:1}),'Signed in. 1 workspace is available to you. Choose one below.');
  assert.equal(L.EN.t('signedInWorkspaces',{n:2}),'Signed in. 2 workspaces are available to you. Choose one below.');
  assert.equal(L.BN.t('signedInWorkspaces',{n:2}),'সাইন ইন হয়েছে। আপনার জন্য 2টি ওয়ার্কস্পেস আছে। নিচে একটি বেছে নিন।');
  // Digits are a formatting setting independent of language (ch. 19): the same bundle with Bengali digits for BN.
  const beng=structuredClone(b);beng.profiles[0].numbering='beng';assert.deepEqual(validateBundle(beng),[]);
  assert.equal(createLanguage(beng,'BN').t('signedInWorkspaces',{n:12}),'সাইন ইন হয়েছে। আপনার জন্য ১২টি ওয়ার্কস্পেস আছে। নিচে একটি বেছে নিন।');
  assert.equal(L.BN.t('errThreshold',{places:8}),'শূন্য বা তার বেশি একটি পরিমাণ লিখুন, দশমিকের পরে সর্বোচ্চ 8টি ঘর।');
  const params={currency:'BDT',amount:'1234567.50',version:'7'};const frozen=JSON.stringify(params);
  for(const p of PROFILE_IDS){
    const text=L[p].t('overviewEffectiveLimit',params);
    assert.ok(text.includes('BDT 1234567.50'),p+': amounts are canonical, never regrouped or re-digited');
    const reason='মিষ্টি বাড়ি <b>owner</b> note';
    assert.ok(L[p].t('overviewEnded',{state:L[p].t('stateSuspended'),reason}).endsWith(reason),p+': the person\'s own text is preserved');
  }
  assert.equal(JSON.stringify(params),frozen,'rendering never mutates the canonical input');
  assert.equal(L.ENG_BNG.t('lcEffectiveLine',{version:'1',currency:'XTS',amount:'2500',from:'2026-12-05T00:00:00Z',end:'until',until:'2027-01-01T00:00:00Z'}),
    'এখন কার্যকর: Version 1 · XTS 2500 · শুরু 2026-12-05T00:00:00Z · শেষ 2027-01-01T00:00:00Z');
});
test('templates: placeholders must match across profiles; malformed templates and mismatches fail qualification',()=>{
  const b=LANG_BUNDLE();
  const drift=structuredClone(b);drift.messages.signedInWorkspaces.ENG_BNG='Sign in হয়েছে। আপনার জন্য {count}টি Workspace আছে।';
  assert.ok(validateBundle(drift).includes('params:ENG_BNG:signedInWorkspaces'));
  const bad=structuredClone(b);bad.messages.historyLine.BN='ভার্সন {version · {state}';
  assert.ok(validateBundle(bad).includes('template:BN:historyLine'));
  const roman=structuredClone(b);roman.messages.closed.ENG_BNG='Kono workspace khola nei';
  assert.ok(validateBundle(roman).some(e=>e.startsWith('romanized:ENG_BNG:closed')));
  const tag=structuredClone(b);tag.profiles[1].lang='bn-Latn';
  assert.ok(validateBundle(tag).includes('profile_lang:ENG_BNG'));
  const names=structuredClone(b);names.profiles[1].name='Banglish';
  assert.ok(validateBundle(names).includes('profiles'));
  assert.throws(()=>parseTemplate('{n, plural, one {x}}'));
});
test('preference: device choice first (legacy values kept), then the explicit release default; no default means the neutral chooser',()=>{
  const b=LANG_BUNDLE();
  assert.equal(b.system_default,'EN');
  assert.equal(initialProfile(b,'en-bn'),'ENG_BNG');assert.equal(initialProfile(b,'bn'),'BN');assert.equal(initialProfile(b,'ENG_BNG'),'ENG_BNG');
  assert.equal(initialProfile(b,null),'EN');assert.equal(initialProfile(b,'fr'),'EN');
  assert.equal(initialProfile({...b,system_default:null},null),null);
});
test('meaning parity: threshold wording matches enforcement (review at or above the amount) and resumption is not reported as ended',()=>{
  // src/approval-enforcement-postgres.ts: review is required whenever the amount is not BELOW the threshold.
  const b=LANG_BUNDLE();const L=Object.fromEntries(PROFILE_IDS.map(p=>[p,createLanguage(b,p)]));
  const p={currency:'XTS',amount:'2500',version:'1'};
  assert.match(L.EN.t('overviewEffectiveLimit',p),/at or above XTS 2500/);
  assert.match(L.BN.t('overviewEffectiveLimit',p),/XTS 2500 বা তার বেশি হলে/);
  assert.match(L.ENG_BNG.t('overviewEffectiveLimit',p),/XTS 2500 বা তার বেশি হলে/);
  for(const id of PROFILE_IDS){assert.ok(!/\babove\b/.test(L[id].t('overviewPendingLimit',p).replace('at or above','')));}
  assert.match(L.EN.t('lcResumed'),/effective again/);assert.doesNotMatch(L.EN.t('lcResumed'),/no longer/);
  assert.match(WEB('approval-settings.js'),/kind === 'RESUME' \? 'lcResumed' : 'lcEnded'/);
  // Suspension and on-hold are different states in Bengali too.
  assert.notEqual(L.BN.t('stateSuspended'),'স্থগিত');assert.ok(!L.BN.t('lcSuspend').includes('স্থগিত'));
});
test('no assumed-language placeholder text in the page: catalog-driven nodes are empty until a language resolves',()=>{
  const html=WEB('index.html');
  assert.deepEqual([...html.matchAll(/data-key="([^"]+)"[^>]*>([^<]+)</g)].map(m=>m[1]),[]);
  assert.match(html,/<section id="approval-settings"[^>]*hidden>/);
  assert.match(html,/aria-label="ভাষা · Language"/);
  // The provider meta tag in <head> carries data-key="<publishable key>": the shell must translate only body content,
  // so configuration is never treated (or logged) as a language resource key.
  assert.match(WEB('shell.js'),/querySelectorAll\('body \[data-key\]'\)/);
  assert.doesNotMatch(WEB('shell.js'),/querySelectorAll\('\[data-key\]'\)/);
  assert.match(readFileSync(new URL('../src/server.ts',import.meta.url),'utf8'),/core10-auth/);
});
