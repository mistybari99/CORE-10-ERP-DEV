// Real PostgreSQL verification of CR-B02-MC-CP07-RESTRICTED-RUNTIME-01 items 3 and 5 (migration 035) through ACTUAL restricted roles:
//   * the reusable enforcement contract at a real transaction boundary (permitted / held / approval proof / revalidation at commit / barrier),
//   * the controlled policy lifecycle: replacement, expiry, authorized revoke/suspend/resume, withdrawal kept separate, history never deleted.
// SYNTHETIC principals/grants/evidence in a throwaway DB. The fixture "purchase" effect below is a TEST OBJECT standing in for a future module's
// native writer; it is not a Purchase module. Usage: node tests/enforcement-postgres.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter} from '../src/policy-lifecycle-postgres.ts';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {createEnforcementContract,effectDigest,EnforcementHeld} from '../src/enforcement-contract-postgres.ts';
import {createApprovalEnforcer} from '../src/approval-enforcement-postgres.ts';
import {hex,DAY,code,seedPlan,world,makeFlow} from './lib-settings-flow.mjs';

const [socketDir,database]=process.argv.slice(2);
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const ACTION='fixture.purchase.order',results={};
const P={maker:uuid(),req:uuid(),sign:uuid(),rev1:uuid(),rev2:uuid(),owner:uuid(),publisher:uuid(),adopter:uuid(),buyer:uuid(),revoker:uuid(),nogrant:uuid(),other:uuid()};
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const writer=createPolicyLifecycleWriter(admin);
const run=uuid().slice(0,8),W='c10_en_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const contract=createEnforcementContract(verify);

await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'a',['req','sign','rev1','rev2','owner','publisher','adopter','buyer','revoker','nogrant']);
const B=await world(admin,P,PLAN,'b',['other']);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await A.grant('owner',a);
await A.grant('publisher',K.PUBLISH);await A.grant('adopter',K.ADOPT);await A.grant('revoker',K.REVOKE);await A.grant('revoker',K.RESUME);await A.grant('revoker',K.READ);
await A.grant('sign','pol.genesis.intent');for(const k of ['sign','rev1','rev2','req','buyer'])await A.grant(k,'ReviewAction');
await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');
await A.grant('buyer',ACTION);await A.grant('rev1',ACTION);
await B.grant('other',ACTION);await B.grant('other',K.REGISTER_ACTION);
const params=(o={})=>({action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,...o});
const flow=makeFlow({admin,writer,rt,service,tok,P,A,ACTION,seedEvidence,K,params});

// ---- test-only module surface: a fixture native writer in the shape a future module's writer must have ----
await admin.unsafe(`
  CREATE SCHEMA fixture;
  CREATE TABLE fixture.purchase_effect (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, scope_id uuid NOT NULL, amount text NOT NULL, currency text NOT NULL, enforcement_id uuid NOT NULL,
    FOREIGN KEY (tenant_id,enforcement_id) REFERENCES pol.effect_enforcement(tenant_id,id));
  GRANT USAGE ON SCHEMA fixture TO c10_definer; GRANT INSERT ON fixture.purchase_effect TO c10_definer;
  CREATE FUNCTION api.fixture_purchase(p_subject text,p_tenant uuid,p_scope uuid,p_amount text,p_currency text,p_digest text,p_approval uuid,p_mandatory boolean) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $f$
  DECLARE e record; id uuid:=gen_random_uuid();
  BEGIN
    SELECT * INTO e FROM api.enforce_effect(p_subject,p_tenant,p_scope,'${ACTION}',p_amount,p_currency,p_mandatory,p_digest,p_approval);
    INSERT INTO fixture.purchase_effect VALUES (id,p_tenant,p_scope,p_amount,p_currency,e.enforcement_id);
    RETURN id;
  END $f$;
  CREATE FUNCTION api.fixture_record(p_enforcement uuid,p_tenant uuid,p_scope uuid,p_amount text,p_currency text,p_digest text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $f$
  DECLARE id uuid:=gen_random_uuid();
  BEGIN
    PERFORM api.assert_enforced(p_enforcement,p_tenant,'${ACTION}',p_digest);
    INSERT INTO fixture.purchase_effect VALUES (id,p_tenant,p_scope,p_amount,p_currency,p_enforcement);
    RETURN id;
  END $f$;
  REVOKE ALL ON FUNCTION api.fixture_record(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
  ALTER FUNCTION api.fixture_record(uuid,uuid,uuid,text,text,text) OWNER TO c10_definer;
  GRANT EXECUTE ON FUNCTION api.fixture_record(uuid,uuid,uuid,text,text,text) TO c10_app_writer;
  REVOKE ALL ON FUNCTION api.fixture_purchase(text,uuid,uuid,text,text,text,uuid,boolean) FROM PUBLIC;
  ALTER FUNCTION api.fixture_purchase(text,uuid,uuid,text,text,text,uuid,boolean) OWNER TO c10_definer;
  GRANT EXECUTE ON FUNCTION api.fixture_purchase(text,uuid,uuid,text,text,text,uuid,boolean) TO c10_app_writer;`);
const effects=async()=>(await admin`SELECT count(*)::int n FROM fixture.purchase_effect`)[0].n;
const enfs=async()=>(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE tenant_id=${A.T}`)[0].n;
const buy=(who,{amount,currency='XTS',effect,approval=null,mandatory=false,tenant=A.T,scope=A.R}={})=>
  contract.withEnforcement(w,{authorization:tok(who),tenantId:tenant,scopeId:scope,actionKey:ACTION,amount,currency,mandatoryReview:mandatory,effectDigest:effectDigest(effect),approvalRequestId:approval},
    async(q,enf)=>{const [{id}]=await q`SELECT api.fixture_record(${enf.enforcementId}::uuid,${tenant}::uuid,${scope}::uuid,${amount}::text,${currency}::text,${effectDigest(effect)}::text) AS id`;return {id,enf};});
const held=async(f,expected)=>{const b=[await effects(),await enfs()];const e=await f().then(()=>null,x=>x);assert.ok(e instanceof EnforcementHeld,String(e?.message));
  if(expected)assert.equal(e.reason,expected);assert.deepEqual([await effects(),await enfs()],b,'a held effect leaves no effect and no enforcement row');return e.reason;};
const inputs=(n)=>({purchase:n});

// ================= 1. fail-closed until the Owner settings are EFFECTIVE =================
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'});
results.before_settings=await held(()=>buy('buyer',{amount:'10',effect:inputs(1)}),'SOURCE_MISSING');
const f1=await flow.propose_review_publish_adopt(params());
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f1.v.id);

// ================= 2. permitted / held at the real transaction boundary =================
const ok1=await buy('buyer',{amount:'500',effect:inputs(2)});
assert.equal(ok1.enf.outcome,'PERMITTED_BELOW_THRESHOLD');assert.equal(ok1.enf.policyVersionId,f1.pub.policyVersionId);assert.equal(await effects(),1);
const [row1]=await admin`SELECT * FROM pol.effect_enforcement WHERE id=${ok1.enf.enforcementId}`;
assert.equal(row1.actor_id,P.buyer);assert.equal(row1.amount,'500');assert.equal(row1.assignment_digest,f1.ad.assignmentDigest);assert.equal(row1.settings_version_id,f1.v.id);
results.permitted_below_threshold={outcome:ok1.enf.outcome};
results.replay_same_effect=await held(()=>buy('buyer',{amount:'500',effect:inputs(2)}),'EFFECT_ALREADY_ENFORCED');
results.negatives={
  at_threshold_without_approval:await held(()=>buy('buyer',{amount:'1000',effect:inputs(3)}),'APPROVAL_REQUIRED'),
  above_threshold_without_approval:await held(()=>buy('buyer',{amount:'5000',effect:inputs(4)}),'APPROVAL_REQUIRED'),
  mandatory_below_threshold:await held(()=>buy('buyer',{amount:'1',effect:inputs(5),mandatory:true}),'APPROVAL_REQUIRED'),
  other_currency:await held(()=>buy('buyer',{amount:'1',currency:'USD',effect:inputs(6)}),'CURRENCY_MISMATCH'),
  no_grant_for_action:await held(()=>buy('nogrant',{amount:'1',effect:inputs(7)}),'AUTHORITY'),
  other_tenants_subject:await held(()=>buy('other',{amount:'1',effect:inputs(8)}),'AUTHORITY'),
  forged_token:await held(()=>contract.withEnforcement(w,{authorization:'forged',tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'1',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(inputs(9))},async()=>1),'UNAUTHENTICATED'),
  bad_amount:await held(()=>buy('buyer',{amount:'1e9',effect:inputs(10)}),'INPUT_INVALID'),
  unregistered_action:await held(()=>contract.withEnforcement(w,{authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:'fixture.other',amount:'1',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(inputs(11))},async()=>1),'AUTHORITY'),
};
// the amount boundary is exact: 999.99 below, 1000 at threshold
assert.equal((await buy('buyer',{amount:'999.99',effect:inputs(12)})).enf.outcome,'PERMITTED_BELOW_THRESHOLD');

// a module writer handed someone else's enforcement id (other effect / not this transaction) is refused
const foreign=await code(w.begin(async q=>{const enf=await contract.enforce(q,{authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'1',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(inputs(13))});
  await q`SELECT api.fixture_record(${enf.enforcementId}::uuid,${A.T}::uuid,${A.R}::uuid,'1','XTS',${effectDigest(inputs(14))}::text)`;}));
assert.equal(foreign,'C1E01');
const idFromOtherTx=(await admin`SELECT id FROM pol.effect_enforcement WHERE tenant_id=${A.T} LIMIT 1`)[0].id;
assert.equal(await code(w.begin(q=>q`SELECT api.fixture_record(${idFromOtherTx}::uuid,${A.T}::uuid,${A.R}::uuid,'500','XTS',${effectDigest(inputs(2))}::text)`)),'C1E01');
results.foreign_enforcement_id='refused';

// ================= 3. approval proof =================
const eff20=inputs(20),dg20=effectDigest(eff20);
const ap20=await flow.approveEffect({amount:'5000',currency:'XTS',effectDigest:dg20});assert.equal(ap20.state,'APPROVED');
const ok20=await buy('buyer',{amount:'5000',effect:eff20,approval:ap20.requestId});
assert.equal(ok20.enf.outcome,'PERMITTED_WITH_APPROVAL');assert.equal(ok20.enf.requiresApproval,true);
results.permitted_with_approval={outcome:ok20.enf.outcome};
results.approval_negatives={
  other_amount:await held(()=>buy('buyer',{amount:'5001',effect:eff20,approval:ap20.requestId}),'APPROVAL_INVALID'),
  other_effect:await held(()=>buy('buyer',{amount:'5000',effect:inputs(21),approval:ap20.requestId}),'APPROVAL_INVALID'),
  approval_consumed:await held(()=>buy('buyer',{amount:'5000',effect:eff20,approval:ap20.requestId}),'EFFECT_ALREADY_ENFORCED'),
  unknown_request:await held(()=>buy('buyer',{amount:'5000',effect:inputs(22),approval:uuid()}),'APPROVAL_INVALID'),
};
// independence: an approval reviewed by the acting principal cannot authorise that principal's own effect
const eff23=inputs(23),ap23=await flow.approveEffect({requester:'buyer',reviewers:['rev1','rev2'],amount:'4000',currency:'XTS',effectDigest:effectDigest(eff23)});
results.approval_negatives.reviewer_is_actor=await held(()=>buy('rev1',{amount:'4000',effect:eff23,approval:ap23.requestId}),'APPROVAL_INVALID');
// mandatory review below the threshold is satisfied only by an approval
const eff24=inputs(24),ap24=await flow.approveEffect({amount:'10',currency:'XTS',effectDigest:effectDigest(eff24)});
assert.equal((await buy('buyer',{amount:'10',effect:eff24,approval:ap24.requestId,mandatory:true})).enf.outcome,'PERMITTED_WITH_APPROVAL');
// approvals expire by the Owner-set minutes (validated directly: 31 minutes after the last review the same proof is void)
assert.equal((await admin`SELECT pol.effect_approval_valid(${A.T},${A.R},${ACTION},${ap20.requestId},${dg20},'5000','XTS',${f1.pub.policyVersionId},${P.buyer},30,true,now()) v`)[0].v,true);
assert.equal((await admin`SELECT pol.effect_approval_valid(${A.T},${A.R},${ACTION},${ap20.requestId},${dg20},'5000','XTS',${f1.pub.policyVersionId},${P.buyer},30,true,now()+interval '31 minutes') v`)[0].v,false);
// an approval reviewed under a DIFFERENT policy version is void
assert.equal((await admin`SELECT pol.effect_approval_valid(${A.T},${A.R},${ACTION},${ap20.requestId},${dg20},'5000','XTS',${uuid()},${P.buyer},30,true,now()) v`)[0].v,false);
results.approval_expiry_and_policy_binding=true;

// ================= 4. revalidation AT COMMIT and the authority barrier =================
// 4a. authority revoked after the check but before commit (same transaction as an administrator would): the whole transaction fails, no effect.
const e30=inputs(30),b4=[await effects(),await enfs()];
const failedCommit=await code(admin.begin(async tx=>{
  await tx`SELECT api.fixture_purchase(${'synthetic-buyer'},${A.T}::uuid,${A.R}::uuid,'10','XTS',${effectDigest(e30)},NULL,false)`;
  const vf=new Date(Date.now()-3*DAY);
  await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,${vf},${vf},${A.m.buyer},${ACTION},${A.R},NULL,NULL,${new Date(Date.now()-50)},NULL,NULL,'DENY')`;
}));
assert.equal(failedCommit,'C1E02');assert.deepEqual([await effects(),await enfs()],b4,'failed revalidation rolled back the effect and its enforcement');
assert.equal((await admin`SELECT count(*)::int n FROM iam.authority_grant WHERE membership_id=${A.m.buyer} AND effect='DENY'`)[0].n,0,'the same transaction also rolled back the revoking write');
// 4b. settings suspended after the check but before commit: SETTINGS_CHANGED
await A.grant('revoker',K.REVOKE).catch(()=>{});
const e31=inputs(31);
const failedSettings=await admin.begin(async tx=>{
  await tx`SELECT api.fixture_purchase(${'synthetic-buyer'},${A.T}::uuid,${A.R}::uuid,'10','XTS',${effectDigest(e31)},NULL,false)`;
  await tx`SELECT * FROM api.end_settings(${'synthetic-revoker'},${A.T}::uuid,${A.R}::uuid,${ACTION},'SUSPEND','same-transaction suspension')`;
}).then(()=>null,e=>e);
assert.equal(failedSettings?.code,'C1E02');assert.match(failedSettings.message,/SETTINGS_CHANGED/);
results.revalidation_at_commit={authority:'C1E02',settings:'C1E02'};
// 4c. the barrier: a revocation WAITS for an in-flight enforcement to commit, and the next enforcement then sees it
const e32=inputs(32);let release;const gate=new Promise(r=>release=r);
const inflight=w.begin(async q=>{const enf=await contract.enforce(q,{authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'10',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(e32)});
  await q`SELECT api.fixture_record(${enf.enforcementId}::uuid,${A.T}::uuid,${A.R}::uuid,'10','XTS',${effectDigest(e32)}::text)`;await gate;return enf;});
await sleep(400);
let denyDone=false;const vf0=new Date(Date.now()-3*DAY);
const deny=admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${A.T},1,${vf0},${vf0},${A.m.buyer},${ACTION},${A.R},NULL,NULL,${new Date(Date.now()-50)},NULL,NULL,'DENY')`.then(()=>{denyDone=true;});
await sleep(700);assert.equal(denyDone,false,'the revocation is waiting behind the in-flight enforcement (barrier)');
release();const enf32=await inflight;await deny;assert.equal(denyDone,true);assert.ok(enf32.enforcementId);
results.barrier={revocation_waited:true,effect_committed_before_revocation:true};
results.after_revocation=await held(()=>buy('buyer',{amount:'10',effect:inputs(33)}),'AUTHORITY');

// ================= 5. controlled lifecycle =================
// 5a. direct SQL denied for the app role; reader/other subjects cannot end settings
for(const t of ['pol.settings_termination','pol.effect_enforcement'])for(const stmt of [`SELECT * FROM ${t}`,`INSERT INTO ${t} (id) VALUES (gen_random_uuid())`,`UPDATE ${t} SET reason='x'`,`DELETE FROM ${t}`])
  assert.equal(await code(w.unsafe(stmt)),'42501',stmt);
const end=(who,kind,reason='synthetic',o={})=>rt.life.endSettings({authorization:tok(who),tenantId:A.T,scopeId:A.R,actionKey:ACTION,kind,reason,...o});
results.end_negatives={
  no_authority:await code(end('nogrant','SUSPEND')),
  proposer_without_revoke_grant:await code(end('owner','REVOKE')),
  other_tenant_subject:await code(end('other','SUSPEND')),
  forged:await end('forged','SUSPEND').then(()=>'accepted',e=>e.message),
  bad_kind:await end('revoker','DELETE').then(()=>'accepted',e=>e.message),
  resume_when_not_suspended:await code(end('revoker','RESUME')),
};
for(const [k,v] of Object.entries(results.end_negatives))assert.notEqual(v,'accepted',k);
const termCount=async()=>(await admin`SELECT count(*)::int n FROM pol.settings_termination WHERE tenant_id=${A.T}`)[0].n;
assert.equal(await termCount(),0,'refused terminations left nothing');
// a fresh buyer: the earlier DENY applies to the first buyer, so use a second tenant principal? keep the same world but restore authority by granting rev... (buyer is denied) -> use 'rev1' who holds the action grant
const buy2=(o)=>buy('rev1',o);
// effective + permitted for rev1 (independence is only an approval question)
assert.equal((await buy2({amount:'10',effect:inputs(40)})).enf.outcome,'PERMITTED_BELOW_THRESHOLD');
// 5b. SUSPEND -> held; RESUME -> permitted again; history shows both
const s1=await end('revoker','SUSPEND','audit hold');assert.equal(s1.seq,1);
assert.equal(await rt.life.effective(tok('owner'),A.T,A.R,ACTION),null,'suspended: no effective settings');
results.suspended=await held(()=>buy2({amount:'10',effect:inputs(41)}),'SOURCE_MISSING');
assert.equal(await code(end('revoker','SUSPEND')),'23514','cannot suspend what is not effective');
const r1=await end('revoker','RESUME','hold lifted');assert.equal(r1.seq,2);
assert.equal((await buy2({amount:'10',effect:inputs(42)})).enf.outcome,'PERMITTED_BELOW_THRESHOLD');
// 5c. replacement: v2 is only PROPOSED -> v1 still governs; adopted -> v2 governs (threshold 2000) and v1 does not
const f2=await flow.propose_review_publish_adopt(params({threshold_amount:'2000'}),{adopt:false});
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f1.v.id,'published but not adopted: v1 still governs');
const ad2=await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,publicationId:f2.pub.publicationId});
const e2=await rt.life.effective(tok('owner'),A.T,A.R,ACTION);assert.equal(e2.settingsVersionId,f2.v.id);assert.equal(e2.parameters.threshold_amount,'2000');
assert.equal((await buy2({amount:'1500',effect:inputs(43)})).enf.outcome,'PERMITTED_BELOW_THRESHOLD','v2 threshold (2000) now governs');
results.replacement={v2_effective:true,v1_superseded:true};
// 5d. the superseded v1 can no longer be revoked/resumed; REVOKE of v2 is final and does NOT revive v1
assert.equal((await end('revoker','REVOKE','retired')).seq,1);
assert.equal(await rt.life.effective(tok('owner'),A.T,A.R,ACTION),null,'newest adopted revoked: nothing governs (older versions are never revived)');
results.revoked=await held(()=>buy2({amount:'1',effect:inputs(44)}),'SOURCE_MISSING');
assert.equal(await code(end('revoker','RESUME')),'23514','a revoked version is final');
// 5e. a NEW replacement restores service; history is complete
const f3=await flow.propose_review_publish_adopt(params({threshold_amount:'3000'}));
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f3.v.id);
assert.equal((await buy2({amount:'2500',effect:inputs(45)})).enf.outcome,'PERMITTED_BELOW_THRESHOLD');
const th=await rt.life.terminationHistory(tok('revoker'),A.T,A.R,ACTION);
assert.deepEqual(th.map(x=>x.kind),['SUSPEND','RESUME','REVOKE']);assert.ok(th.every(x=>x.reason.length>0));
assert.equal((await service.history(A.T,A.R,ACTION,tok('owner'))).versions.length,3);
results.lifecycle_history={events:th.map(x=>x.kind),versions:3};
// 5f. withdrawal of a PENDING proposal is separate: it never ends the adopted settings and is not a termination
const f4=await service.propose(tok('owner'),A.T,A.R,ACTION,false,params({threshold_amount:'4000'}));
await service.withdraw(tok('owner'),A.T,A.R,ACTION);
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f3.v.id,'withdrawing a pending proposal never ends the adopted settings');
assert.equal((await rt.life.terminationHistory(tok('revoker'),A.T,A.R,ACTION)).length,3);
// 5g. expiry: a policy window that closes ends the settings with no actor involved; a window never reaches back
const f5=await flow.propose_review_publish_adopt(params({threshold_amount:'5000'}),{effectiveTo:new Date(Math.ceil((Date.now()+9000)/1000)*1000)});
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f5.v.id);
const tEff=new Date();await sleep(10_500);
assert.equal(await rt.life.effective(tok('owner'),A.T,A.R,ACTION),null,'window closed: expired settings govern nothing');
assert.ok(await rt.life.effective(tok('owner'),A.T,A.R,ACTION,tEff),'before expiry it was effective');
results.expired=await held(()=>buy2({amount:'1',effect:inputs(46)}),'SOURCE_MISSING');
// 5h. immutability: history is never deleted
for(const stmt of ['UPDATE pol.settings_termination SET reason=\'x\'','DELETE FROM pol.settings_termination','TRUNCATE pol.settings_termination CASCADE','UPDATE pol.effect_enforcement SET amount=\'1\'','DELETE FROM pol.effect_enforcement','TRUNCATE pol.effect_enforcement CASCADE'])
  assert.equal(await code(admin.unsafe(stmt)),'23514',stmt);
results.immutability='history rows cannot be updated, deleted or truncated';
// 5i. the enforcement evaluator (route-layer pre-check) consumes the same effective source
const enforcer=createApprovalEnforcer({effective:(t,s,a,at)=>rt.life.effective(tok('owner'),t,s,a,at)});
assert.equal((await enforcer.evaluate({tenantId:A.T,scopes:[{kind:'TENANT',id:A.R}],actionKey:ACTION,mandatoryReview:false,amount:'1',currency:'XTS'})).decision,'HELD');

console.log(JSON.stringify({enforcement_lifecycle:'pass',...results}));
await Promise.all([w.end(),admin.end()]);
const cleanup=postgres({host:socketDir,user:'postgres',database:'postgres',max:1,onnotice:()=>{}});
await cleanup.unsafe(`DROP OWNED BY ${W}`).then(()=>cleanup.unsafe(`DROP ROLE IF EXISTS ${W}`)).catch(()=>{});
await cleanup.end();
