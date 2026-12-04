// Real PostgreSQL verification of src/genesis-coordinator-postgres.ts: signed intent -> verified -> native authority decision -> pol.genesis_route.
// Usage: node tests/genesis-coordinator-postgres.mjs <unix-socket-dir> <database>. SYNTHETIC keys/principals in a throwaway DB; nothing is disabled.
import assert from 'node:assert/strict';
import {randomUUID as uuid,generateKeyPairSync,sign} from 'node:crypto';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createTrustAnchorService,enrollmentDigest,parsePublicKey} from '../src/trust-anchor.ts';
import {createPostgresTrustStore} from '../src/trust-anchor-postgres.ts';
import {GENESIS_ROUTE_VERSION,intentDigest} from '../src/signed-intent.ts';
import {createGenesisCoordinator} from '../src/genesis-coordinator-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000;
const msg=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const OWNER=uuid(),WITNESS=uuid(),SIGN=uuid(),NOGRANT=uuid(),DENIED=uuid(),MAKER=uuid(),PLAN=uuid();
const {seedEvidence}=makeFixtures(sql,MAKER);
await sql.begin(async tx=>{for(const [p,n] of [[OWNER,'owner'],[WITNESS,'witness'],[SIGN,'signer'],[NOGRANT,'nogrant'],[DENIED,'denied'],[MAKER,'maker']])
  await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${'synthetic-'+n},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;});
const T=uuid(),R=uuid(),vf=new Date(Date.now()-3*DAY),m={};
await sql.begin(async tx=>{
  await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint) VALUES (${T},1,${vf},${vf},'Synthetic gc',${PLAN},'RESERVED','setup-gc',${MAKER},${hex('c')})`;
  await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
  for(const [k,p] of [['sign',SIGN],['nogrant',NOGRANT],['denied',DENIED]]){m[k]=uuid();await tx`INSERT INTO iam.membership VALUES (${m[k]},${T},1,${vf},${vf},${p},${R},${vf},NULL,'ACTIVE')`;}
  const g=(k,effect,from=vf)=>tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${T},1,${vf},${vf},${m[k]},'pol.genesis.intent',${R},NULL,NULL,${from},NULL,NULL,${effect})`;
  await g('sign','ALLOW');await g('denied','ALLOW');await g('denied','DENY',new Date(vf.getTime()+1000));
});
const ev=await seedEvidence(T,R,vf);
// trust key for SIGN, enrolled -> independently verified -> activated through the real service (SYNTHETIC_TEST provenance)
const root=uuid();await sql`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,previous_root_record_id,effective_at,valid_until)
  VALUES (${root},${OWNER},${hex('a')},${WITNESS},${hex('b')},'gc1','ESTABLISH',NULL,${new Date(Date.now()-5*DAY)},NULL)`;
const mk=()=>{const {publicKey,privateKey}=generateKeyPairSync('ed25519');const spki=publicKey.export({type:'spki',format:'der'});return {pub:spki.toString('base64url'),sign:d=>sign(null,Buffer.from(d,'hex'),privateKey).toString('base64url')};};
const synth=createTrustAnchorService(createPostgresTrustStore(sql,{syntheticTestGuc:true}),{allowSynthetic:true});
const operational=createTrustAnchorService(createPostgresTrustStore(sql),{});
const K=mk(),{keyId}=parsePublicKey(K.pub),OTHERK=mk();
await synth.enroll({enrollerId:OWNER,principalId:SIGN,rootRecordId:root,publicKey:K.pub,provenance:'SYNTHETIC_TEST',proofSignature:K.sign(enrollmentDigest({keyId,principalId:SIGN,rootRecordId:root,enrolledBy:OWNER}))});
await synth.verify({witnessId:WITNESS,keyId,observedFingerprint:keyId});await synth.activate({actorId:OWNER,keyId});

const coordinator=createGenesisCoordinator(sql,synth,{allowSynthetic:true});
const operationalCoordinator=createGenesisCoordinator(sql,operational,{});
const mkIntent=(over={})=>{const issued=BigInt(Date.now()-60_000)*1000n;return {tenantId:T,scopeId:R,familyKey:'APPROVAL',schemaVersion:'fixture.v1',definitionHash:ev.hash,routeVersion:GENESIS_ROUTE_VERSION,actorId:SIGN,
  issuedAt:String(issued),expiresAt:String(issued+BigInt(DAY)*1000n),nonce:uuid().replaceAll('-',''),...over};};
const signed=(i,k=K,kid=keyId)=>({intent:i,keyId:kid,signature:k.sign(intentDigest(i))});
const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const results={};
const countRoutes=async()=>(await sql`SELECT count(*)::int n FROM pol.genesis_route WHERE tenant_id=${T}`)[0].n;
results.negatives={
  tampered_definition:await msg(coordinator.openRoute({signed:{...signed(mkIntent()),intent:mkIntent({definitionHash:hex('9')})},verificationReceiptId:ev.receipt})),
  signed_by_other_key:await msg(coordinator.openRoute({signed:signed(mkIntent(),OTHERK),verificationReceiptId:ev.receipt})),
  unknown_key:await msg(coordinator.openRoute({signed:signed(mkIntent(),K,hex('7')),verificationReceiptId:ev.receipt})),
  expired_intent:await msg(coordinator.openRoute({signed:signed(mkIntent({issuedAt:String(BigInt(Date.now()-2*DAY)*1000n),expiresAt:String(BigInt(Date.now()-DAY)*1000n)})),verificationReceiptId:ev.receipt})),
  operational_refuses_synthetic_key:await msg(operationalCoordinator.openRoute({signed:signed(mkIntent()),verificationReceiptId:ev.receipt})),
  receipt_for_other_hash:await msg(coordinator.openRoute({signed:signed(mkIntent({definitionHash:hex('9')})),verificationReceiptId:ev.receipt})),
  unknown_receipt:await msg(coordinator.openRoute({signed:signed(mkIntent()),verificationReceiptId:uuid()})),
  actor_without_key_binding:await msg(coordinator.openRoute({signed:signed(mkIntent({actorId:NOGRANT})),verificationReceiptId:ev.receipt})),
};
for(const [k,v] of Object.entries(results.negatives))assert.ok(v&&v!=='expected rejection',k);
assert.equal(await countRoutes(),0,'no refusal may leave a route');
assert.equal((await sql`SELECT count(*)::int n FROM iam.scope_decision WHERE tenant_id=${T}`)[0].n,0,'no refusal may leave an authority decision');
// A valid intent opens exactly one route with a natively produced current-authority decision.
const good=signed(mkIntent());
const route=await coordinator.openRoute({signed:good,verificationReceiptId:ev.receipt});
const [row]=await sql`SELECT g.*,d.action_key,d.allowed,d.principal_id FROM pol.genesis_route g JOIN iam.scope_decision d ON d.id=g.authority_decision_id WHERE g.id=${route.routeId}`;
assert.equal(row.action_key,'pol.genesis.intent');assert.equal(row.allowed,true);assert.equal(row.principal_id,SIGN);assert.equal(row.intent_digest,intentDigest(good.intent));
assert.equal((await sql`SELECT pol.genesis_route_state(${T},${route.routeId},clock_timestamp()) s`)[0].s,'OPEN');
results.opened={state:'OPEN',provenance:route.provenance};
// Replay of the same signed intent and a fresh nonce both fail: one live genesis route per scope+family.
results.replay_and_duplicate={replay:await msg(coordinator.openRoute({signed:good,verificationReceiptId:ev.receipt})),fresh_nonce:await msg(coordinator.openRoute({signed:signed(mkIntent()),verificationReceiptId:ev.receipt}))};
for(const v of Object.values(results.replay_and_duplicate))assert.equal(v,'23514');
assert.equal(await countRoutes(),1);
// Authority is real: no grant / DENY grant / revoked membership cannot obtain a decision (the route is never created).
results.authority={};
for(const [name,principal] of [['no_grant',NOGRANT],['deny_overrides_allow',DENIED]]){
  const k=mk(),{keyId:kid}=parsePublicKey(k.pub);
  await synth.enroll({enrollerId:OWNER,principalId:principal,rootRecordId:root,publicKey:k.pub,provenance:'SYNTHETIC_TEST',proofSignature:k.sign(enrollmentDigest({keyId:kid,principalId:principal,rootRecordId:root,enrolledBy:OWNER}))});
  await synth.verify({witnessId:WITNESS,keyId:kid,observedFingerprint:kid});await synth.activate({actorId:OWNER,keyId:kid});
  results.authority[name]=await msg(coordinator.openRoute({signed:signed(mkIntent({actorId:principal}),k,kid),verificationReceiptId:ev.receipt}));
}
for(const [k,v] of Object.entries(results.authority))assert.equal(v,'23514',k);
// R3: the route binds the exact signing key and the key's event-chain head that were proved active inside the same transaction.
const [head]=await sql`SELECT e.chain FROM sas.platform_trust_key k JOIN sas.platform_trust_key_event e ON e.key_ref=k.id WHERE k.key_id=${keyId} ORDER BY e.seq DESC LIMIT 1`;
assert.equal(row.signing_key_id,keyId);assert.equal(row.key_head_chain,head.chain);
results.key_evidence_bound=true;
// R3: everything the signature relied on is re-proved atomically at the write. The resolver below answers "active" and THEN the key is revoked
// (a revocation that lands between verification and the SQL transaction); expiry and later authority loss are raced the same way.
const K2=mk(),{keyId:kid2}=parsePublicKey(K2.pub);
await synth.enroll({enrollerId:OWNER,principalId:SIGN,rootRecordId:root,publicKey:K2.pub,provenance:'SYNTHETIC_TEST',proofSignature:K2.sign(enrollmentDigest({keyId:kid2,principalId:SIGN,rootRecordId:root,enrolledBy:OWNER}))});
await synth.verify({witnessId:WITNESS,keyId:kid2,observedFingerprint:kid2});await synth.activate({actorId:OWNER,keyId:kid2});
const racing=(after)=>createGenesisCoordinator(sql,{resolve:async(k,at)=>{const r=await synth.resolve(k,at);await after();return r;}},{allowSynthetic:true});
const decisionsBefore=(await sql`SELECT count(*)::int n FROM iam.scope_decision WHERE tenant_id=${T}`)[0].n,routesBefore=await countRoutes();
results.atomic_revalidation={
  revoked_between_verify_and_write:await msg(racing(()=>synth.revoke({actorId:OWNER,keyId:kid2,reasonDigest:hex('9')})).openRoute({signed:signed(mkIntent(),K2,kid2),verificationReceiptId:ev.receipt})),
  expired_between_verify_and_write:await msg(racing(()=>new Promise(r=>setTimeout(r,700))).openRoute({signed:signed(mkIntent({issuedAt:String(BigInt(Date.now()-1000)*1000n),expiresAt:String(BigInt(Date.now()+300)*1000n)}),K,keyId),verificationReceiptId:ev.receipt})),
};
assert.equal(results.atomic_revalidation.revoked_between_verify_and_write,'genesis_key_not_current');
assert.equal(results.atomic_revalidation.expired_between_verify_and_write,'genesis_intent_expired');
// authority revoked between verification and write (DENY grant effective immediately): refused atomically with no decision left behind
const denyAfter=()=>sql`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${T},1,${vf},${vf},${m.sign},'pol.genesis.intent',${R},NULL,NULL,${new Date(Date.now()-50)},NULL,NULL,'DENY')`;
results.atomic_revalidation.authority_revoked_between_verify_and_write=await msg(racing(denyAfter).openRoute({signed:signed(mkIntent(),K,keyId),verificationReceiptId:ev.receipt}));
assert.equal(results.atomic_revalidation.authority_revoked_between_verify_and_write,'23514');
assert.equal(await countRoutes(),routesBefore,'no raced refusal may leave a route');
assert.equal((await sql`SELECT count(*)::int n FROM iam.scope_decision WHERE tenant_id=${T}`)[0].n,decisionsBefore,'no raced refusal may leave an authority decision');
// mismatched key evidence cannot be inserted: the two columns are all-or-nothing and shape-checked
results.key_evidence_constraints={half:await code(sql`UPDATE pol.genesis_route SET signing_key_id=NULL WHERE id=${route.routeId}`)};
console.log(JSON.stringify({genesis_coordinator:'pass',...results}));
await sql.end();
