import test from 'node:test';import assert from 'node:assert/strict';
import {approvalSettingsCatalog,createApprovalSettingsService,verifySettingsChain,effectivenessFrom} from '../src/approval-settings.ts';
// Synthetic in-memory store and authority only. Values below are test fixtures, not recommendations.
const id=n=>`cccc0000-0000-4000-8000-${String(n).padStart(12,'0')}`;const T=id(1),S=id(2),OWNER=id(9),ACTION='fixture.purchase';
const params=(o={})=>({action_key:ACTION,threshold_amount:'42',currency:'XTS',reviewer_role_keys:['fixture.review'],independent:true,expiry_minutes:11,qualification_age_minutes:7,required_reviewer_count:2,...o});
function setup({authority=true}={}){
  const w={rows:[],audit:[],n:0,failAppend:false,now:1000,grant:true};
  const store={async transaction(work){const snap=structuredClone({r:w.rows,a:w.audit});
    const tx={async lock(){},async versions(t,s,a){return structuredClone(w.rows.filter(r=>r.tenantId===t&&r.scopeId===s&&r.actionKey===a));},
      async append(v,a){if(w.failAppend)throw new Error('append');w.rows.push(structuredClone(v));w.audit.push(structuredClone(a));},newId:()=>id(500+w.n++),async published(t,sc,a){return w.rows.filter(r=>r.tenantId===t&&r.scopeId===sc&&r.actionKey===a&&(w.published??[]).includes(r.id)).map(r=>r.id);},async derive(t,s,a){return {subjectKind:a==='initial_owned_empire_classification'?'NONMONETARY':'MONETARY',baseId:w.base??null};}};
    try{return await work(tx);}catch(e){w.rows=snap.r;w.audit=snap.a;throw e;}}};
  const auth={async authorize(a,t,s,op){return w.grant&&a===`owner.${op}`?{actorId:OWNER,authorityDecisionId:id(77),observedAt:String(w.now++)}:null;}};
  return {w,svc:createApprovalSettingsService(store,authority?auth:undefined)};
}
test('catalog has no invented values: only independence has recommended/alternative options; the alternative is refused when mandatory',()=>{
  for(const mandatory of [true,false]){const c=approvalSettingsCatalog(mandatory);const byField=Object.fromEntries(c.map(f=>[f.field,f]));
    assert.deepEqual(Object.keys(byField),['independent','threshold_amount','currency','reviewer_role_keys','required_reviewer_count','expiry_minutes','qualification_age_minutes']);
    for(const f of ['threshold_amount','currency','reviewer_role_keys','required_reviewer_count','expiry_minutes','qualification_age_minutes']){assert.equal(byField[f].options.length,0);assert.equal(byField[f].custom,true);}
    assert.equal(byField.independent.options[0].kind,'RECOMMENDED');assert.equal(byField.independent.options[0].value,true);
    assert.equal(byField.independent.options.length,mandatory?1:2);}
});
test('unconfigured is SETUP_REQUIRED; proposals are versioned, chained, audited and never effective on their own',async()=>{
  const {w,svc}=setup();assert.equal(await svc.status(T,S,ACTION),'SETUP_REQUIRED');
  const v1=await svc.propose('owner.PROPOSE',T,S,ACTION,true,params());assert.equal(v1.versionNo,1);assert.equal(v1.state,'PROPOSED');
  assert.equal(await svc.status(T,S,ACTION),'PROPOSED');assert.equal(await svc.status(T,S,ACTION,async()=>false),'PROPOSED');assert.equal(await svc.status(T,S,ACTION,async()=>{throw new Error('x');}),'PROPOSED');
  assert.equal(await svc.status(T,S,ACTION,async v=>v.id===v1.id),'EFFECTIVE');
  const v2=await svc.propose('owner.PROPOSE',T,S,ACTION,true,params({threshold_amount:'43'}));assert.equal(v2.versionNo,2);assert.equal(v2.supersedesId,v1.id);assert.equal(v2.priorChain,v1.chain);
  const h=await svc.history(T,S,ACTION);assert.equal(h.status,'OK');assert.equal(h.versions.length,2);assert.equal(verifySettingsChain(h.versions),true);assert.equal(w.audit.length,2);
  const wd=await svc.withdraw('owner.WITHDRAW',T,S,ACTION);assert.equal(wd.state,'WITHDRAWN');assert.equal(await svc.status(T,S,ACTION),'SETUP_REQUIRED');assert.equal(await svc.status(T,S,ACTION,async x=>x.id===v2.id),'SETUP_REQUIRED','a withdrawn proposal is never effective');assert.equal(await svc.status(T,S,ACTION,async x=>x.id===v1.id),'EFFECTIVE','withdrawing the open proposal does not remove an adopted one');
  await assert.rejects(svc.withdraw('owner.WITHDRAW',T,S,ACTION));});
test('B2: a published version is never withdrawn by the service; an unpublished proposal still can be',async()=>{
  const {w,svc}=setup();
  const v1=await svc.propose('owner.PROPOSE',T,S,ACTION,false,params());
  w.published=[v1.id];                                  // the store reports a publication for v1
  await assert.rejects(svc.withdraw('owner.WITHDRAW',T,S,ACTION),/approval_settings_held/);
  assert.equal(w.rows.length,1,'nothing was appended');
  w.published=[];                                       // never published: the legitimate withdrawal path is unchanged
  const wd=await svc.withdraw('owner.WITHDRAW',T,S,ACTION);assert.equal(wd.state,'WITHDRAWN');assert.equal(w.rows.length,2);
  // a later proposal is withdrawable while the earlier, published one stays untouched
  const v3=await svc.propose('owner.PROPOSE',T,S,ACTION,false,params({threshold_amount:'43'}));w.published=[v1.id];
  assert.equal((await svc.withdraw('owner.WITHDRAW',T,S,ACTION)).supersedesId,v3.id);
});
test('fail closed: no authority, forged/absent authorization, bad values, mandatory independence, duplicate open proposal, rollback',async()=>{
  const none=setup({authority:false});await assert.rejects(none.svc.propose('owner.PROPOSE',T,S,ACTION,true,params()));assert.equal(none.w.rows.length,0);
  const {w,svc}=setup();await assert.rejects(svc.propose('',T,S,ACTION,true,params()));await assert.rejects(svc.propose('forged',T,S,ACTION,true,params()));
  for(const bad of [params({threshold_amount:'-1'}),params({currency:'xts'}),params({reviewer_role_keys:[]}),params({expiry_minutes:0}),params({qualification_age_minutes:0}),params({required_reviewer_count:0}),params({required_reviewer_count:21}),params({required_reviewer_count:1.5}),params({required_reviewer_count:'2'}),params({qualification_age_minutes:1.5}),params({qualification_age_minutes:'7'}),params({qualification_age_minutes:undefined}),params({action_key:'other.action'}),{...params(),extra:1},null,'x'])
    await assert.rejects(svc.propose('owner.PROPOSE',T,S,ACTION,false,bad));
  await assert.rejects(svc.propose('owner.PROPOSE',T,S,ACTION,true,params({independent:false})));
  await assert.rejects(svc.propose('owner.PROPOSE',T,S,'initial_owned_empire_classification',false,params({action_key:'initial_owned_empire_classification'})));
  assert.equal(w.rows.length,0);assert.equal(w.audit.length,0);
  await svc.propose('owner.PROPOSE',T,S,ACTION,true,params());await assert.rejects(svc.propose('owner.PROPOSE',T,S,ACTION,true,params()));
  w.failAppend=true;await assert.rejects(svc.propose('owner.PROPOSE',T,S,ACTION,true,params({threshold_amount:'50'})));assert.equal(w.rows.length,1);assert.equal(w.audit.length,1);
  w.failAppend=false;w.grant=false;await assert.rejects(svc.propose('owner.PROPOSE',T,S,ACTION,true,params({threshold_amount:'51'})));assert.equal(w.rows.length,1);});
test('tampered or foreign history holds the scope; histories do not leak across tenants or scopes',async()=>{
  const {w,svc}=setup();await svc.propose('owner.PROPOSE',T,S,ACTION,true,params());await svc.propose('owner.PROPOSE',T,S,ACTION,true,params({threshold_amount:'44'}));
  assert.equal((await svc.history(id(99),S,ACTION)).versions?.length??0,0);assert.equal((await svc.history(T,id(98),ACTION)).versions?.length??0,0);
  w.rows[0].parameters.threshold_amount='1';assert.equal(verifySettingsChain(w.rows),false); // parameters are bound into the chain
  w.rows[0].parameters.threshold_amount='42';assert.equal(verifySettingsChain(w.rows),true);
  w.rows[0].proposalDigest='f'.repeat(64);assert.equal((await svc.history(T,S,ACTION)).status,'HELD');assert.equal(await svc.status(T,S,ACTION,async()=>true),'SETUP_REQUIRED');
  await assert.rejects(svc.propose('owner.PROPOSE',T,S,ACTION,true,params({threshold_amount:'60'})));assert.equal(w.rows.length,2);
  assert.equal((await svc.history('bad',S,ACTION)).status,'HELD');});

test('effectivenessFrom: only a CURRENT_QUALIFIED release backing the version makes it effective; every other case is not effective',async()=>{
  const {svc}=setup();const v=await svc.propose('owner.PROPOSE',T,S,ACTION,true,params());let verdict='CURRENT_QUALIFIED';let seen;
  const coord={async verifyCurrent(t,r,at){seen=[t,r,at];return {status:verdict};}};
  assert.equal(await effectivenessFrom(coord,()=>id(900),()=>'5')(v),true);assert.deepEqual(seen,[T,id(900),'5']);
  assert.equal(await effectivenessFrom(coord,()=>null,()=>'5')(v),false);assert.equal(await effectivenessFrom(coord,()=>'not-a-uuid',()=>'5')(v),false);
  verdict='HELD';assert.equal(await effectivenessFrom(coord,()=>id(900),()=>'5')(v),false);
  assert.equal(await svc.status(T,S,ACTION,effectivenessFrom(coord,()=>id(900),()=>'5')),'PROPOSED');
  verdict='CURRENT_QUALIFIED';assert.equal(await svc.status(T,S,ACTION,effectivenessFrom(coord,()=>id(900),()=>'5')),'EFFECTIVE');
});
test('authorizeRead needs current READ authority; no authority, forged tokens, or an unconfigured service never authorize',async()=>{
  const {svc,w}=setup();w.grant=true;
  assert.equal(await svc.authorizeRead('owner.READ',T,S,ACTION),true);assert.equal(await svc.authorizeRead('forged',T,S,ACTION),false);
  assert.equal(await svc.authorizeRead('',T,S,ACTION),false);assert.equal(await svc.authorizeRead('owner.READ','x',S,ACTION),false);
  w.grant=false;assert.equal(await svc.authorizeRead('owner.READ',T,S,ACTION),false);
  assert.equal(await setup({authority:false}).svc.authorizeRead('owner.READ',T,S,ACTION),false);
});
