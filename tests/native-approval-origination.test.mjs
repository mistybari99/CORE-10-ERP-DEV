import test from 'node:test';import assert from 'node:assert/strict';
import {createApprovalOriginationCoordinator,approvalQualifierFor} from '../src/native-approval-origination.ts';
import {selectApprovalPolicy} from '../src/approval-policy-selection.ts';
// Synthetic only: an in-memory transactional store (snapshot/rollback) and a stand-in qualification. Nothing here is
// real authority, a real release or a real approval; the coordinator must never accept this as production evidence.
const id=n=>`dddd0000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const D=c=>c.repeat(64);const T=id(1),S=id(2),R=id(3),ACT={ORIGINATE:id(10),REGISTER:id(11),PUBLISH:id(12),ADOPT:id(13)};
const POLICY={policyVersionId:id(50),settingsDigest:D('a'),maxQualificationAgeMicros:'600000000'};
const STEPS=['ORIGINATE','REGISTER','PUBLISH','ADOPT'];const STAGE={ORIGINATE:'ORIGINATED',REGISTER:'REGISTERED',PUBLISH:'PUBLISHED',ADOPT:'ADOPTED'};
function world(opts={}){
  const w={record:null,receipts:[],policy:opts.policy===undefined?POLICY:opts.policy,revalidate:true,current:{currentAuthorityDigest:D('c'),checkedAt:'1000'},actor:null,evidenceOf:s=>D('e'),dropWrite:false,counter:100};
  const tx={
    async lockCommand(){},
    async readReceipt(t,s,k){return w.receipts.find(r=>r.step===s&&r.idempotencyKey===k&&r.tenantId===t)??null;},
    async lockRecord(t,r){return w.record&&w.record.tenantId===t&&w.record.releaseId===r?structuredClone(w.record):null;},
    async persist(step,basis,expected,key){
      if((w.record?w.record.version:null)!==expected)throw new Error('cas');
      const prev=w.record;const actors={...(prev?prev.actors:{ORIGINATE:null,REGISTER:null,PUBLISH:null,ADOPT:null}),[step]:basis.actorId};
      const evidence={...(prev?prev.evidence:{ORIGINATE:null,REGISTER:null,PUBLISH:null,ADOPT:null}),[step]:basis.evidenceDigest};
      const record={id:prev?prev.id:id(70),tenantId:basis.tenantId,scopeId:basis.scopeId,releaseId:basis.releaseId,stage:STAGE[step],version:expected===null?1:expected+1,releaseDigest:basis.releaseDigest,actors,evidence};
      const receipt={receiptId:id(w.counter++),recordId:record.id,step,actorId:basis.actorId,tenantId:basis.tenantId,idempotencyKey:key,commandDigest:basis.commandDigest,resultVersion:record.version};
      if(!w.dropWrite){w.record=record;}w.receipts.push(receipt);return {record,receipt};}
  };
  const store={async transaction(work){const snap=structuredClone({r:w.record,c:w.receipts});try{return await work(tx);}catch(e){w.record=snap.r;w.receipts=snap.c;throw e;}}};
  const qualification={
    async policy(){return w.policy;},
    async qualify(_tx,auth,step,wire,record){
      if(auth!==`synthetic.${step}`)return null;
      return {step,actorId:w.actor??ACT[step],tenantId:T,scopeId:S,releaseId:R,commandDigest:opts.digestOf(wire),authorityDecisionId:id(60),releaseDigest:D('b'),evidenceDigest:w.evidenceOf(step),observedAt:'100',validUntil:'500'};},
    async revalidate(){return w.revalidate;},
    async current(){return w.current;}
  };
  return {w,store,qualification};
}
import {semanticHash} from '../src/contract.ts';
const req=(step,key=`k.${step}`)=>({wire:{step,fixture:true},tenantId:T,scopeId:S,releaseId:R,idempotencyKey:key});
const mk=o=>{const x=world({...o,digestOf:semanticHash});return {...x,c:createApprovalOriginationCoordinator(x.store,x.qualification)};};
async function all(c){await c.originate(req('ORIGINATE'),'synthetic.ORIGINATE');await c.register(req('REGISTER'),'synthetic.REGISTER');await c.publish(req('PUBLISH'),'synthetic.PUBLISH');return c.adopt(req('ADOPT'),'synthetic.ADOPT');}
test('full lifecycle, exact replay returns the original receipt without a second write',async()=>{
  const {c,w}=mk();const last=await all(c);assert.equal(w.record.stage,'ADOPTED');assert.equal(w.record.version,4);assert.equal(w.receipts.length,4);
  const again=await c.adopt(req('ADOPT'),'synthetic.ADOPT');assert.deepEqual(again,last);assert.equal(w.receipts.length,4);
  await assert.rejects(c.adopt({...req('ADOPT'),wire:{step:'ADOPT',fixture:'changed'}},'synthetic.ADOPT'));});
test('fail closed without qualification, policy, authorization or with a bad policy',async()=>{
  const x=world({digestOf:semanticHash});const unq=createApprovalOriginationCoordinator(x.store);await assert.rejects(unq.originate(req('ORIGINATE'),'synthetic.ORIGINATE'));
  for(const policy of [null,{...POLICY,settingsDigest:'zz'},{...POLICY,maxQualificationAgeMicros:'0'},{...POLICY,policyVersionId:'nope'}]){const m=mk({policy});await assert.rejects(m.c.originate(req('ORIGINATE'),'synthetic.ORIGINATE'));assert.equal(m.w.record,null);}
  const m=mk();await assert.rejects(m.c.originate(req('ORIGINATE'),''));await assert.rejects(m.c.originate(req('ORIGINATE'),'forged'));assert.equal(m.w.record,null);});
test('stages cannot be skipped, repeated under a new key or reordered',async()=>{
  const {c,w}=mk();await assert.rejects(c.publish(req('PUBLISH'),'synthetic.PUBLISH'));await assert.rejects(c.register(req('REGISTER'),'synthetic.REGISTER'));
  await c.originate(req('ORIGINATE'),'synthetic.ORIGINATE');await assert.rejects(c.originate(req('ORIGINATE','k.again'),'synthetic.ORIGINATE'));
  await assert.rejects(c.adopt(req('ADOPT'),'synthetic.ADOPT'));assert.equal(w.record.stage,'ORIGINATED');assert.equal(w.record.version,1);});
test('adopter must be a distinct current authority from the publisher',async()=>{
  const {c,w}=mk();await c.originate(req('ORIGINATE'),'synthetic.ORIGINATE');await c.register(req('REGISTER'),'synthetic.REGISTER');await c.publish(req('PUBLISH'),'synthetic.PUBLISH');
  w.actor=ACT.PUBLISH;await assert.rejects(c.adopt(req('ADOPT'),'synthetic.ADOPT'));assert.equal(w.record.stage,'PUBLISHED');});
test('failed revalidation rolls the whole step back (no record, no receipt)',async()=>{
  const {c,w}=mk();w.revalidate=false;await assert.rejects(c.originate(req('ORIGINATE'),'synthetic.ORIGINATE'));assert.equal(w.record,null);assert.equal(w.receipts.length,0);});
test('a store that does not persist the qualified fields is rejected and rolled back',async()=>{
  const {c,w}=mk();await c.originate(req('ORIGINATE'),'synthetic.ORIGINATE');w.dropWrite=true;await assert.rejects(c.register(req('REGISTER'),'synthetic.REGISTER'));assert.equal(w.record.stage,'ORIGINATED');assert.equal(w.receipts.length,1);});
test('qualification time window must be inside the configured maximum age',async()=>{
  const m=mk({policy:{...POLICY,maxQualificationAgeMicros:'100'}});await assert.rejects(m.c.originate(req('ORIGINATE'),'synthetic.ORIGINATE'));assert.equal(m.w.record,null);});
test('verifyCurrent holds unless adopted, same tenant, fresh and authority is currently verified',async()=>{
  const {c,w}=mk();assert.equal((await c.verifyCurrent(T,R,'1100')).status,'HELD');
  await c.originate(req('ORIGINATE'),'synthetic.ORIGINATE');assert.equal((await c.verifyCurrent(T,R,'1100')).status,'HELD');
  await c.register(req('REGISTER'),'synthetic.REGISTER');await c.publish(req('PUBLISH'),'synthetic.PUBLISH');await c.adopt(req('ADOPT'),'synthetic.ADOPT');
  assert.equal((await c.verifyCurrent(T,R,'1100')).status,'CURRENT_QUALIFIED');assert.equal((await c.verifyCurrent(id(999),R,'1100')).status,'HELD');
  w.current=null;assert.equal((await c.verifyCurrent(T,R,'1100')).status,'HELD'); // revoked
  w.current={currentAuthorityDigest:D('c'),checkedAt:'1'};assert.equal((await c.verifyCurrent(T,R,'900000000')).status,'HELD'); // stale
  w.current={currentAuthorityDigest:D('c'),checkedAt:'5000'};assert.equal((await c.verifyCurrent(T,R,'1100')).status,'HELD'); // future
  w.policy=null;w.current={currentAuthorityDigest:D('c'),checkedAt:'1000'};assert.equal((await c.verifyCurrent(T,R,'1100')).status,'HELD');});
test('drives selectApprovalPolicy only through current authority; revocation removes the route input',async()=>{
  const {c,w}=mk();await all(c);
  const params={action_key:'fixture.purchase',threshold_amount:'42',currency:'XTS',reviewer_role_keys:['fixture.review'],independent:true,expiry_minutes:11,qualification_age_minutes:7};
  const row={tenantId:T,scopeId:S,scopeKind:'TENANT',policyVersionId:id(80),ruleDefinitionId:id(81),proofId:id(82),artifactDigest:D('1'),sourceReleaseDigest:D('2'),assignmentDigest:D('3'),effectiveFrom:'0',effectiveTo:null,parameters:params};
  const ctx={tenantId:T,actionKey:'fixture.purchase',scopes:[{kind:'TENANT',id:S}],observedAt:'1100',mandatoryReview:true,subject:{kind:'MONETARY',amount:'50',currency:'XTS'}};
  const q=approvalQualifierFor(c,()=>R);
  assert.equal((await selectApprovalPolicy(ctx,[row],q)).status,'ROUTE_INPUT_ONLY');
  w.current=null;assert.deepEqual(await selectApprovalPolicy(ctx,[row],q),{status:'HELD',reason:'UNQUALIFIED_SOURCE'});
  assert.equal((await selectApprovalPolicy(ctx,[row],approvalQualifierFor(c,()=>null))).status,'HELD');});
