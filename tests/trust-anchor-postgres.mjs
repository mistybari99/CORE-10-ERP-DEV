// Real PostgreSQL verification of migration 030 + the trust-anchor service and signed genesis intent.
// Usage: node tests/trust-anchor-postgres.mjs <unix-socket-dir> <database>
// Every key here is a SYNTHETIC test key generated in this process, labelled SYNTHETIC_TEST, in a throwaway database. Private keys never
// leave this process and are never stored. One operational-labelled row is used ONLY to prove the ceremony-window mechanics.
import assert from 'node:assert/strict';
import {randomUUID as uuid,generateKeyPairSync,sign} from 'node:crypto';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {createTrustAnchorService,enrollmentDigest,parsePublicKey,verifyEventChain} from '../src/trust-anchor.ts';
import {createPostgresTrustStore} from '../src/trust-anchor-postgres.ts';
import {GENESIS_ROUTE_VERSION,intentDigest,verifyGenesisIntent} from '../src/signed-intent.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const hex=c=>c.repeat(64);
const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const msg=async p=>{try{await p;}catch(e){return e?.message??String(e);}throw new Error('expected rejection');};
const OWNER=uuid(),WITNESS=uuid(),HOLDER=uuid(),OTHER=uuid(),STRANGER=uuid();
await sql.begin(async tx=>{for(const [p,n] of [[OWNER,'owner'],[WITNESS,'witness'],[HOLDER,'holder'],[OTHER,'other'],[STRANGER,'stranger']])
  await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${'synthetic-'+n},'ACTIVE')`;});
const DAY=86400000,T0=new Date(Date.now()-5*DAY);
const ceremony=async(key,kind,{valid_until=null,previous=null,effective=T0,witness=WITNESS}={})=>{const id=uuid();
  await sql`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,previous_root_record_id,effective_at,valid_until)
    VALUES (${id},${OWNER},${hex('a')},${witness},${hex('b')},${key},${kind},${previous},${effective},${valid_until})`;return id;};
const R1=await ceremony('p1','ESTABLISH');
const mk=()=>{const {publicKey,privateKey}=generateKeyPairSync('ed25519');const spki=publicKey.export({type:'spki',format:'der'});return {spki,pub:spki.toString('base64url'),priv:privateKey,sign:d=>sign(null,Buffer.from(d,'hex'),privateKey).toString('base64url')};};
const synth=createTrustAnchorService(createPostgresTrustStore(sql,{syntheticTestGuc:true}),{allowSynthetic:true});
const operational=createTrustAnchorService(createPostgresTrustStore(sql),{}); // production-shaped: refuses synthetic keys
const results={};
const proof=(k,over={})=>{let keyId;try{keyId=parsePublicKey(k.pub).keyId;}catch{return 'x'.repeat(86);}return k.sign(enrollmentDigest({keyId,principalId:over.principalId??HOLDER,rootRecordId:over.root??R1,enrolledBy:over.enroller??OWNER}));};
const enroll=(svc,k,over={})=>svc.enroll({enrollerId:over.enroller??OWNER,principalId:over.principalId??HOLDER,rootRecordId:over.root??R1,publicKey:k.pub,proofSignature:over.proof??proof(k,over),provenance:over.provenance??'SYNTHETIC_TEST'});

// ---- input hygiene: only public Ed25519 keys; secrets are refused without being stored ----
const K1=mk(),K2=mk(),K3=mk();
results.input_hygiene={
  private_pem:await msg(enroll(synth,{...K1,pub:'-----BEGIN PRIVATE KEY-----MC4CAQAwBQYDK2VwBCIEIA'})),
  password_like:await msg(enroll(synth,{...K1,pub:'password-hunter2'})),
  wrong_length:await msg(enroll(synth,{...K1,pub:K1.pub.slice(0,40)})),
  not_ed25519_prefix:await msg(enroll(synth,{...K1,pub:Buffer.concat([Buffer.alloc(12),K1.spki.subarray(12)]).toString('base64url')})),
  bad_proof_of_possession:await msg(enroll(synth,K1,{proof:K2.sign(hex('1'))})),
  proof_for_other_principal:await msg(enroll(synth,K1,{proof:proof(K1,{principalId:OTHER})})),
  synthetic_without_test_service:await msg(enroll(operational,K1)),
  synthetic_without_guc_at_sql:await code(sql`INSERT INTO sas.platform_trust_key (id,principal_id,key_id,algorithm,public_key_spki,provenance,root_trust_record_id,enrolled_by,possession_proof_digest,created_at)
    VALUES (${uuid()},${HOLDER},${parsePublicKey(K1.pub).keyId},'ed25519',${K1.spki},'SYNTHETIC_TEST',${R1},${OWNER},${hex('c')},now())`),
  non_44_byte_key_at_sql:await code(sql`INSERT INTO sas.platform_trust_key (id,principal_id,key_id,algorithm,public_key_spki,provenance,root_trust_record_id,enrolled_by,possession_proof_digest,created_at)
    VALUES (${uuid()},${HOLDER},${hex('e')},'ed25519',${Buffer.alloc(32)},'SYNTHETIC_TEST',${R1},${OWNER},${hex('c')},now())`),
  key_id_not_hash_of_key:await code(sql`INSERT INTO sas.platform_trust_key (id,principal_id,key_id,algorithm,public_key_spki,provenance,root_trust_record_id,enrolled_by,possession_proof_digest,created_at)
    VALUES (${uuid()},${HOLDER},${hex('e')},'ed25519',${K1.spki},'SYNTHETIC_TEST',${R1},${OWNER},${hex('c')},now())`),
};
for(const v of Object.values(results.input_hygiene))assert.ok(v&&v!=='expected rejection');
assert.equal((await sql`SELECT count(*)::int n FROM sas.platform_trust_key`)[0].n,0); // nothing persisted by any refusal
assert.equal(JSON.stringify(Object.values(results.input_hygiene)).includes('MC4CAQAwBQYDK2VwBCIEIA'),false); // refusals do not echo secret-shaped input

// ---- lifecycle: enroll -> independent verify -> activate ----
const e1=await enroll(synth,K1);
assert.equal(await synth.resolve(e1.keyId),null); // ENROLLED only: not usable
results.verification_independence={
  by_enroller:await msg(synth.verify({witnessId:OWNER,keyId:e1.keyId,observedFingerprint:e1.keyId})),
  by_key_holder:await msg(synth.verify({witnessId:HOLDER,keyId:e1.keyId,observedFingerprint:e1.keyId})),
  by_non_witness:await msg(synth.verify({witnessId:STRANGER,keyId:e1.keyId,observedFingerprint:e1.keyId})),
  wrong_fingerprint:await msg(synth.verify({witnessId:WITNESS,keyId:e1.keyId,observedFingerprint:hex('9')})),
  activate_before_verify:await msg(synth.activate({actorId:OWNER,keyId:e1.keyId})),
  sql_forged_verification_by_enroller:await code(sql`INSERT INTO sas.platform_trust_key_event (id,key_ref,seq,event_kind,actor_id,witness_id,successor_key_ref,evidence_digest,at,prior_chain,chain)
    VALUES (${uuid()},${e1.keyRef},2,'VERIFIED',${OWNER},${OWNER},NULL,${hex('d')},now(),(SELECT chain FROM sas.platform_trust_key_event WHERE key_ref=${e1.keyRef} AND seq=1),${hex('f')})`),
};
for(const v of Object.values(results.verification_independence))assert.ok(v&&v!=='expected rejection');
await synth.verify({witnessId:WITNESS,keyId:e1.keyId,observedFingerprint:e1.keyId});
assert.equal(await synth.resolve(e1.keyId),null); // VERIFIED is still not ACTIVE
results.verification_independence.activate_by_non_enroller=await msg(synth.activate({actorId:WITNESS,keyId:e1.keyId}));
await synth.activate({actorId:OWNER,keyId:e1.keyId});
assert.equal((await synth.resolve(e1.keyId)).principalId,HOLDER);
results.synthetic_never_operational={operational_service_resolves:await operational.resolve(e1.keyId)};assert.equal(results.synthetic_never_operational.operational_service_resolves,null);
const h1=await synth.history(e1.keyId);assert.equal(h1.ok,true);assert.deepEqual(h1.events.map(e=>e.kind),['ENROLLED','VERIFIED','ACTIVATED']);

// ---- signed exact definition intent ----
const NOW=BigInt(Date.now())*1000n,iso=d=>String(d);
const TENANT=uuid(),SCOPE=uuid();
const intentOf=(over={})=>({tenantId:TENANT,scopeId:SCOPE,familyKey:'APPROVAL',schemaVersion:'fixture.v1',definitionHash:hex('7'),routeVersion:GENESIS_ROUTE_VERSION,actorId:HOLDER,
  issuedAt:iso(NOW-60_000_000n),expiresAt:iso(NOW+3_600_000_000n),nonce:'n'+uuid().replace(/-/g,''),...over});
const signed=(k,keyId,over={},sigOver)=>{const intent=intentOf(over);return {intent,keyId,signature:sigOver??k.sign(intentDigest(intent))};};
const now=()=>String(BigInt(Date.now())*1000n); // verification instant is always the CURRENT server time
const vi=(s,svc=synth,opts={allowSynthetic:true})=>verifyGenesisIntent(svc,s,now(),opts);
const good=signed(K1,e1.keyId);
assert.ok(await vi(good));
results.signed_intent={
  valid:true,
  operational_mode_refuses_synthetic:await vi(good,operational,{}),
  tampered_definition:await vi({...good,intent:{...good.intent,definitionHash:hex('8')}}),
  tampered_scope:await vi({...good,intent:{...good.intent,scopeId:uuid()}}),
  tampered_tenant:await vi({...good,intent:{...good.intent,tenantId:uuid()}}),
  tampered_expiry:await vi({...good,intent:{...good.intent,expiresAt:iso(NOW+9_000_000_000n)}}),
  actor_not_key_holder:await vi(signed(K1,e1.keyId,{actorId:OTHER})),
  signed_by_other_key:await vi(signed(K2,e1.keyId)),
  unknown_key:await vi(signed(K1,hex('1'))),
  expired:await vi(signed(K1,e1.keyId,{issuedAt:iso(NOW-9_000_000_000n),expiresAt:iso(NOW-1_000_000n)})),
  not_yet_valid:await vi(signed(K1,e1.keyId,{issuedAt:iso(NOW+1_000_000n),expiresAt:iso(NOW+9_000_000_000n)})),
  wrong_route_version:await vi(signed(K1,e1.keyId,{routeVersion:'other'})),
  wrong_family:await vi(signed(K1,e1.keyId,{familyKey:'rate_rule_id'})),
  malformed_signature:await vi(signed(K1,e1.keyId,{},'x'.repeat(86))),
};
for(const [k,v] of Object.entries(results.signed_intent))if(k!=='valid')assert.equal(v,null,k);

// ---- rotation ----
const e2=await enroll(synth,K2);await synth.verify({witnessId:WITNESS,keyId:e2.keyId,observedFingerprint:e2.keyId});
results.rotation={rotate_to_unactivated_successor:await msg(synth.rotate({actorId:OWNER,keyId:e1.keyId,successorKeyId:e2.keyId}))};
await synth.activate({actorId:OWNER,keyId:e2.keyId});
const e3=await enroll(synth,K3,{principalId:OTHER});await synth.verify({witnessId:WITNESS,keyId:e3.keyId,observedFingerprint:e3.keyId});await synth.activate({actorId:OWNER,keyId:e3.keyId});
results.rotation.successor_for_different_principal=await msg(synth.rotate({actorId:OWNER,keyId:e1.keyId,successorKeyId:e3.keyId}));
results.rotation.rotate_by_unauthorized=await msg(synth.rotate({actorId:STRANGER,keyId:e1.keyId,successorKeyId:e2.keyId}));
await synth.rotate({actorId:OWNER,keyId:e1.keyId,successorKeyId:e2.keyId});
assert.equal(await synth.resolve(e1.keyId),null);assert.ok(await synth.resolve(e2.keyId));
results.rotation.old_key_intent_after_rotation=await vi(good);assert.equal(results.rotation.old_key_intent_after_rotation,null);
results.rotation.new_key_intent=!!(await vi(signed(K2,e2.keyId)));assert.equal(results.rotation.new_key_intent,true);
results.rotation.revoke_rotated_key=await msg(synth.revoke({actorId:OWNER,keyId:e1.keyId,reasonDigest:hex('5')}));
for(const [k,v] of Object.entries(results.rotation))if(typeof v==='string')assert.ok(v&&v!=='expected rejection',k);

// ---- revocation ----
results.revocation={by_stranger:await msg(synth.revoke({actorId:STRANGER,keyId:e2.keyId,reasonDigest:hex('5')})),bad_reason:await msg(synth.revoke({actorId:OWNER,keyId:e2.keyId,reasonDigest:'x'}))};
await synth.revoke({actorId:WITNESS,keyId:e2.keyId,reasonDigest:hex('5')}); // the independent witness may revoke
assert.equal(await synth.resolve(e2.keyId),null);
results.revocation.intent_after_revocation=await vi(signed(K2,e2.keyId));assert.equal(results.revocation.intent_after_revocation,null);
results.revocation.double_revoke=await msg(synth.revoke({actorId:OWNER,keyId:e2.keyId,reasonDigest:hex('5')}));
for(const [k,v] of Object.entries(results.revocation))if(k!=='intent_after_revocation')assert.ok(v&&v!=='expected rejection',k);

// ---- ceremony windows (OPERATIONAL mechanics only; the key is discarded and never used to sign) ----
const RX=await ceremony('p2','ESTABLISH',{valid_until:new Date(Date.now()-DAY),effective:new Date(Date.now()-3*DAY)});
const RK=mk();
results.ceremony={
  expired_ceremony_operational_enroll:await msg(enroll(operational,RK,{root:RX,provenance:'OPERATIONAL'})),
  non_establish_ceremony_operational:await msg((async()=>{const rv=await ceremony('p4','ESTABLISH');const rr=await ceremony('p4','REVOKE',{previous:rv,effective:new Date(Date.now()-DAY)});return enroll(operational,RK,{root:rr,provenance:'OPERATIONAL'});})()),
};
for(const v of Object.values(results.ceremony))assert.ok(v&&v!=='expected rejection');
const R3=await ceremony('p3','ESTABLISH',{effective:new Date(Date.now()-4*DAY)}),MK=mk();
const op=await enroll(operational,MK,{root:R3,provenance:'OPERATIONAL'});results.ceremony.live_ceremony_enrolls=true;
await operational.verify({witnessId:WITNESS,keyId:op.keyId,observedFingerprint:op.keyId});
await ceremony('p3','REVOKE',{previous:R3,effective:new Date(Date.now()-1000)}); // the policy line is revoked BEFORE activation
results.ceremony.activation_after_policy_line_revoked=await msg(operational.activate({actorId:OWNER,keyId:op.keyId}));assert.ok(results.ceremony.activation_after_policy_line_revoked);

// ---- raw SQL: immutability, ordering, chain ----
results.sql_negatives={
  update_key:await code(sql`UPDATE sas.platform_trust_key SET provenance='OPERATIONAL'`),delete_key:await code(sql`DELETE FROM sas.platform_trust_key`),
  truncate_key:await code(sql`TRUNCATE sas.platform_trust_key CASCADE`),update_event:await code(sql`UPDATE sas.platform_trust_key_event SET chain=${hex('0')}`),
  delete_event:await code(sql`DELETE FROM sas.platform_trust_key_event`),truncate_event:await code(sql`TRUNCATE sas.platform_trust_key_event CASCADE`),
  skipped_seq:await code(sql`INSERT INTO sas.platform_trust_key_event (id,key_ref,seq,event_kind,actor_id,witness_id,successor_key_ref,evidence_digest,at,prior_chain,chain)
    VALUES (${uuid()},${e3.keyRef},9,'REVOKED',${OWNER},NULL,NULL,${hex('d')},now(),${hex('1')},${hex('f')})`),
  wrong_prior_chain:await code(sql`INSERT INTO sas.platform_trust_key_event (id,key_ref,seq,event_kind,actor_id,witness_id,successor_key_ref,evidence_digest,at,prior_chain,chain)
    SELECT ${uuid()},${e3.keyRef},max(seq)+1,'REVOKED',${OWNER},NULL,NULL,${hex('d')},now(),${hex('1')},${hex('f')} FROM sas.platform_trust_key_event WHERE key_ref=${e3.keyRef}`),
};
for(const [k,v] of Object.entries(results.sql_negatives))assert.equal(v,'23514',k);
// App-level tamper detection (fixture only: lift immutability in this throwaway DB to simulate storage tampering).
const orig=(await sql`SELECT evidence_digest FROM sas.platform_trust_key_event WHERE key_ref=${e3.keyRef} AND seq=2`)[0].evidence_digest;
await sql`ALTER TABLE sas.platform_trust_key_event DISABLE TRIGGER immutable_history`;
await sql`UPDATE sas.platform_trust_key_event SET evidence_digest=${hex('0')} WHERE key_ref=${e3.keyRef} AND seq=2`;
assert.equal((await synth.history(e3.keyId)).ok,false);assert.equal(await synth.resolve(e3.keyId),null);
assert.equal(await vi(signed(K3,e3.keyId,{actorId:OTHER})),null);
await sql`UPDATE sas.platform_trust_key_event SET evidence_digest=${orig} WHERE key_ref=${e3.keyRef} AND seq=2`;
await sql`ALTER TABLE sas.platform_trust_key_event ENABLE TRIGGER immutable_history`;
assert.equal((await synth.history(e3.keyId)).ok,true);
results.tamper_detected=true;
console.log(JSON.stringify({trust_anchor:'pass',...results}));
await sql.end();
