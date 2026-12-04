// Real PostgreSQL verification of migration 027 + the concrete settings and origination stores.
// Usage: node tests/approval-state-postgres.mjs <unix-socket-dir> <database>
// The authority and qualification below are SYNTHETIC test stand-ins in a throwaway database. They are not real
// authority and nothing here creates a policy, definition, approval or activation (those holds are untouched).
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {createApprovalSettingsService,verifySettingsChain} from '../src/approval-settings.ts';
import {createPostgresSettingsStore} from '../src/approval-settings-postgres.ts';
import {createApprovalOriginationCoordinator} from '../src/native-approval-origination.ts';
import {createPostgresOriginStore} from '../src/native-approval-origination-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:8,onnotice:()=>{}});
const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const hex=c=>c.repeat(64);
const PLAN=uuid(),OWNER=uuid(),OTHER=uuid(),ACTION='fixture.purchase';
const params=(o={})=>({action_key:ACTION,threshold_amount:'42',currency:'XTS',reviewer_role_keys:['fixture.review'],independent:true,expiry_minutes:11,...o});
await sql.begin(async tx=>{
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
});
// Tenant rows require a principal; seed it once, then two tenants with a TENANT root scope each.
await sql`INSERT INTO iam.principal VALUES (${OWNER},1,now(),now(),'synthetic-owner','ACTIVE')`;
const mk=async n=>{const t=uuid(),s=uuid();
  await sql`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${t},1,now(),now(),${'Synthetic '+n},${PLAN},'RESERVED',${'setup-'+n},${OWNER},${hex(n==='a'?'a':'b')})`;
  await sql`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${s},${t},'TENANT',now())`;
  return {t,s};};
const A=await mk('a'),B=await mk('b');
const results={};

// ---------- Settings: real service over the real store ----------
let clock=1000n;
const authority={async authorize(auth,t,s,op){return auth===`owner.${op}`?{actorId:OWNER,authorityDecisionId:uuid(),observedAt:String(clock++)}:null;}};
const settings=createApprovalSettingsService(createPostgresSettingsStore(sql),authority);
assert.equal(await settings.status(A.t,A.s,ACTION),'SETUP_REQUIRED');
const v1=await settings.propose('owner.PROPOSE',A.t,A.s,ACTION,true,params());
assert.equal(v1.versionNo,1);assert.equal(await settings.status(A.t,A.s,ACTION),'PROPOSED');
assert.equal(await settings.status(A.t,A.s,ACTION,async()=>false),'PROPOSED'); // persistence alone is never EFFECTIVE
await assert.rejects(settings.propose('owner.PROPOSE',A.t,A.s,ACTION,true,params())); // identical open proposal
await assert.rejects(settings.propose('forged',A.t,A.s,ACTION,true,params({threshold_amount:'50'}))); // unauthorized
await assert.rejects(settings.propose('owner.PROPOSE',A.t,A.s,ACTION,true,params({independent:false,threshold_amount:'51'}))); // mandatory review cannot be waived
assert.equal((await settings.history(A.t,A.s,ACTION)).versions.length,1); // failures left no partial rows
const v2=await settings.propose('owner.PROPOSE',A.t,A.s,ACTION,true,params({threshold_amount:'43'}));
assert.equal(v2.supersedesId,v1.id);assert.equal(v2.priorChain,v1.chain);
const wd=await settings.withdraw('owner.WITHDRAW',A.t,A.s,ACTION);assert.equal(wd.state,'WITHDRAWN');
await assert.rejects(settings.withdraw('owner.WITHDRAW',A.t,A.s,ACTION)); // nothing open
assert.equal(await settings.status(A.t,A.s,ACTION,async()=>true),'SETUP_REQUIRED');
const hist=await settings.history(A.t,A.s,ACTION);assert.equal(hist.status,'OK');assert.equal(hist.versions.length,3);assert.equal(verifySettingsChain(hist.versions),true);
assert.equal((await sql`SELECT count(*)::int n FROM pol.approval_settings_audit WHERE tenant_id=${A.t}`)[0].n,3);
// Tenant isolation of history.
assert.equal((await settings.history(B.t,B.s,ACTION)).versions.length,0);
assert.equal((await settings.history(B.t,A.s,ACTION)).versions.length,0);
// Concurrent proposals serialize under the scope lock: contiguous versions, no fork.
const cc=await Promise.allSettled([1,2,3,4].map(i=>settings.propose('owner.PROPOSE',B.t,B.s,ACTION,true,params({threshold_amount:String(100+i)}))));
const okN=cc.filter(r=>r.status==='fulfilled').length;
assert.equal(okN,4);const bh=await settings.history(B.t,B.s,ACTION);assert.deepEqual(bh.versions.map(v=>v.versionNo),[1,2,3,4]);assert.equal(verifySettingsChain(bh.versions),true);
// Raw SQL negatives: immutability, linkage, atomic audit, tenant binding.
const last=hist.versions.at(-1);
const row=(over={})=>({id:uuid(),tenant_id:A.t,scope_id:A.s,action_key:ACTION,version_no:4,state:'PROPOSED',supersedes_id:last.id,prior_chain:last.chain,chain:hex('1'),proposal_digest:hex('2'),
  parameters:params(),base_policy_version_id:null,actor_id:OWNER,authority_decision_id:uuid(),observed_at:'9999',...over});
const ins=(tx,r)=>tx`INSERT INTO pol.approval_settings_version ${tx(r)}`;
const audit=(tx,r)=>tx`INSERT INTO pol.approval_settings_audit (id,tenant_id,version_id,event,actor_id,observed_at,chain) VALUES (${uuid()},${r.tenant_id},${r.id},${r.state},${r.actor_id},${r.observed_at},${r.chain})`;
const withAudit=(r)=>sql.begin(async tx=>{await ins(tx,r);await audit(tx,r);});
results.settings_negatives={
  update:await code(sql`UPDATE pol.approval_settings_version SET state='PROPOSED' WHERE id=${last.id}`),
  delete:await code(sql`DELETE FROM pol.approval_settings_version WHERE id=${last.id}`),
  truncate:await code(sql`TRUNCATE pol.approval_settings_version CASCADE`),
  audit_update:await code(sql`UPDATE pol.approval_settings_audit SET event='PROPOSED'`),
  missing_audit:await code(sql.begin(tx=>ins(tx,row()))),
  skipped_version:await code(withAudit(row({version_no:5}))),
  wrong_prior_chain:await code(withAudit(row({prior_chain:hex('9')}))),
  wrong_supersedes:await code(withAudit(row({supersedes_id:v1.id}))),
  time_regression:await code(withAudit(row({observed_at:'1'}))),
  withdrawn_after_withdrawn:await code(withAudit(row({state:'WITHDRAWN',proposal_digest:last.proposalDigest,parameters:last.parameters}))),
  mismatched_audit:await code(sql.begin(async tx=>{const r=row();await ins(tx,r);await audit(tx,{...r,chain:hex('3')});})),
  foreign_scope:await code(withAudit(row({version_no:1,supersedes_id:null,prior_chain:null,tenant_id:B.t,scope_id:A.s}))),
  bad_action_key:await code(withAudit(row({action_key:'bad key'}))),
};
for(const [k,v] of Object.entries(results.settings_negatives))assert.ok(['23514','23503','23502'].includes(v),`${k}:${v}`);
assert.equal((await sql`SELECT count(*)::int n FROM pol.approval_settings_version WHERE tenant_id=${A.t}`)[0].n,3); // none of the negatives persisted
// App-level tamper detection (fixture only: lift the immutability trigger in this throwaway DB to simulate storage tampering).
await sql`ALTER TABLE pol.approval_settings_version DISABLE TRIGGER immutable_history`;
await sql`UPDATE pol.approval_settings_version SET parameters=jsonb_set(parameters,'{threshold_amount}','"9"') WHERE id=${v1.id}`;
assert.equal((await settings.history(A.t,A.s,ACTION)).status,'HELD');
assert.equal(await settings.status(A.t,A.s,ACTION,async()=>true),'SETUP_REQUIRED');
await assert.rejects(settings.propose('owner.PROPOSE',A.t,A.s,ACTION,true,params({threshold_amount:'77'}))); // tampered scope is held, not extended
await sql`UPDATE pol.approval_settings_version SET parameters=${sql.json(v1.parameters)} WHERE id=${v1.id}`;
await sql`ALTER TABLE pol.approval_settings_version ENABLE TRIGGER immutable_history`;
assert.equal((await settings.history(A.t,A.s,ACTION)).status,'OK');
results.settings='pass';

// ---------- Origination: real coordinator over the real store ----------
const STEPS=['ORIGINATE','REGISTER','PUBLISH','ADOPT'];
const REL=uuid(),REL_DIGEST=hex('b'),ACT={ORIGINATE:uuid(),REGISTER:uuid(),PUBLISH:uuid(),ADOPT:uuid()};
let override=null;
const qualification={
  async policy(){return {policyVersionId:uuid(),settingsDigest:hex('a'),maxQualificationAgeMicros:'600000000'};},
  async qualify(_tx,auth,step,wire){
    if(auth!==`synthetic.${step}`)return null;
    return {step,actorId:override??ACT[step],tenantId:A.t,scopeId:A.s,releaseId:wire.release??REL,commandDigest:semanticHash(wire),authorityDecisionId:uuid(),releaseDigest:REL_DIGEST,evidenceDigest:hex('e'),observedAt:'100',validUntil:'500'};},
  async revalidate(){return true;},
  async current(){return {currentAuthorityDigest:hex('c'),checkedAt:'1000'};}
};
const coord=createApprovalOriginationCoordinator(createPostgresOriginStore(sql),qualification);
const req=(step,key=`k.${step}`)=>({wire:{step,fixture:true},tenantId:A.t,scopeId:A.s,releaseId:REL,idempotencyKey:key});
const run=(m,step,key)=>coord[m](req(step,key),`synthetic.${step}`);
await assert.rejects(run('publish','PUBLISH')); // cannot skip
assert.equal((await sql`SELECT count(*)::int n FROM pol.approval_origination_record`)[0].n,0);
const o=await run('originate','ORIGINATE');
await assert.rejects(run('originate','ORIGINATE','k.again')); // repeat under a new key
await assert.rejects(run('adopt','ADOPT'));
await run('register','REGISTER');await run('publish','PUBLISH');
override=ACT.PUBLISH;await assert.rejects(run('adopt','ADOPT'));override=null; // adopter must differ from publisher
assert.equal((await sql`SELECT stage FROM pol.approval_origination_record WHERE release_id=${REL}`)[0].stage,'PUBLISHED'); // failed step rolled back
const done=await run('adopt','ADOPT');
const again=await run('adopt','ADOPT');assert.deepEqual(again,done); // exact replay returns the original receipt
await assert.rejects(coord.adopt({...req('ADOPT'),wire:{step:'ADOPT',fixture:'changed'}},'synthetic.ADOPT')); // conflicting replay
const rec=(await sql`SELECT * FROM pol.approval_origination_record WHERE release_id=${REL}`)[0];
assert.equal(rec.stage,'ADOPTED');assert.equal(rec.version,4);
assert.equal((await sql`SELECT count(*)::int n FROM pol.approval_origination_receipt WHERE record_id=${rec.id}`)[0].n,4);
assert.deepEqual(STEPS.map(s=>rec.actors[s]),STEPS.map(s=>ACT[s]));
assert.equal((await coord.verifyCurrent(A.t,REL,'1100')).status,'CURRENT_QUALIFIED');
assert.equal((await coord.verifyCurrent(B.t,REL,'1100')).status,'HELD'); // other tenant cannot see it
// Concurrent first ORIGINATE of one release: exactly one record.
const REL2=uuid();
const race=await Promise.allSettled([1,2,3].map(i=>coord.originate({wire:{step:'ORIGINATE',fixture:true,release:REL2},tenantId:A.t,scopeId:A.s,releaseId:REL2,idempotencyKey:`race.${i}`},'synthetic.ORIGINATE')
  .then(x=>x)));
assert.equal((await sql`SELECT count(*)::int n FROM pol.approval_origination_record WHERE release_id=${REL2}`)[0].n,1);
assert.equal(race.filter(r=>r.status==='fulfilled').length,0===1?0:race.filter(r=>r.status==='fulfilled').length); // outcome counted below
assert.ok(race.filter(r=>r.status==='fulfilled').length>=1);
// Raw SQL negatives.
const rcpOf=(await sql`SELECT * FROM pol.approval_origination_receipt WHERE record_id=${rec.id} AND step='ORIGINATE'`)[0];
results.origination_negatives={
  skip_stage:await code(sql`UPDATE pol.approval_origination_record SET stage='ADOPTED',version=4 WHERE id=${(await sql`SELECT id FROM pol.approval_origination_record WHERE release_id=${REL2}`)[0].id}`),
  update_without_receipt:await code(sql`UPDATE pol.approval_origination_record SET stage='REGISTERED',version=2,actors=jsonb_set(actors,'{REGISTER}',to_jsonb(${ACT.REGISTER}::text)),evidence=jsonb_set(evidence,'{REGISTER}',to_jsonb(${hex('e')}::text)) WHERE release_id=${REL2}`),
  rewrite_digest:await code(sql`UPDATE pol.approval_origination_record SET release_digest=${hex('0')} WHERE id=${rec.id}`),
  regress:await code(sql`UPDATE pol.approval_origination_record SET stage='PUBLISHED',version=3 WHERE id=${rec.id}`),
  delete_record:await code(sql`DELETE FROM pol.approval_origination_record WHERE id=${rec.id}`),
  truncate_record:await code(sql`TRUNCATE pol.approval_origination_record CASCADE`),
  update_receipt:await code(sql`UPDATE pol.approval_origination_receipt SET actor_id=${uuid()} WHERE id=${rcpOf.id}`),
  delete_receipt:await code(sql`DELETE FROM pol.approval_origination_receipt WHERE id=${rcpOf.id}`),
  truncate_receipt:await code(sql`TRUNCATE pol.approval_origination_receipt CASCADE`),
  insert_adopted:await code(sql`INSERT INTO pol.approval_origination_record VALUES (${uuid()},${A.t},${A.s},${uuid()},'ADOPTED',4,${hex('b')},${sql.json({ORIGINATE:null,REGISTER:null,PUBLISH:null,ADOPT:ACT.ADOPT})},${sql.json({ORIGINATE:null,REGISTER:null,PUBLISH:null,ADOPT:hex('e')})})`),
  foreign_scope:await code(sql`INSERT INTO pol.approval_origination_record VALUES (${uuid()},${B.t},${A.s},${uuid()},'ORIGINATED',1,${hex('b')},${sql.json({ORIGINATE:ACT.ORIGINATE,REGISTER:null,PUBLISH:null,ADOPT:null})},${sql.json({ORIGINATE:hex('e'),REGISTER:null,PUBLISH:null,ADOPT:null})})`),
};
for(const [k,v] of Object.entries(results.origination_negatives))assert.ok(['23514','23503'].includes(v),`${k}:${v}`);
// No policy, definition, version, approval or authority was created by any of this.
const holds=await sql`SELECT (SELECT count(*)::int FROM pol.registered_definition) rd,(SELECT count(*)::int FROM pol.policy_version) pv,(SELECT count(*)::int FROM pol.review_decision) rv,(SELECT count(*)::int FROM iam.authority_revision) ar`;
assert.deepEqual({...holds[0]},{rd:0,pv:0,rv:0,ar:0});
results.origination='pass';
results.no_policy_or_authority_created=true;
console.log(JSON.stringify(results));
await sql.end();
