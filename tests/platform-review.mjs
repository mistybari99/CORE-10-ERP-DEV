// Isolated PostgreSQL and in-memory Ed25519 identities. The expected proof
// preimages below are constructed independently of the verification code.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeJwt, exportJWK, generateKeyPair, SignJWT } from 'jose';
import postgres from 'postgres';
import { isUuid, semanticHash } from '../src/contract.ts';
import { createOwnedBootstrapReviewVerifier } from '../src/platform-review.ts';

const [, , socket, database, mode, archive, providerSubject] = process.argv;
if (mode==='provider-seed' && !isUuid(providerSubject)) throw new Error('expected isolated provider subject UUID');
const sql = postgres({path:join(socket,'.s.PGSQL.5432'),username:'postgres',database,max:3,onnotice:()=>{}});
const uid = n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const platformOwner=uid(801),root=uid(802),witness=uid(803),owner=uid(804),registrar=mode==='self-mandate'?platformOwner:uid(805),
      reviewer=uid(806),executor=uid(807),producer=uid(808);
const domain='core10.owned.review.synthetic', policy='synthetic.review.1', action='ProvisionTenant',
      version='0.4-semantic-audit-candidate';
const registry='sas.activation_scope_registry', reviewing='sas.platform_activation_review';
const binding=(action,action_version,capability_key)=>({action,action_version,scope_kind:'PLATFORM',capability_key});
const bindings={[action]:binding(action,version,'synthetic.provision'),[registry]:binding(registry,'07E15','synthetic.scope'),
  [reviewing]:binding(reviewing,'07E15','synthetic.review')};
const pin={scopeId:uid(850),scopeKey:'exact-owned-setup-fixture',releaseHash:'d'.repeat(64),migrationVersion:'017',
           producerId:producer,qualificationTestType:'isolated-own-use'};
const payload={tenant_name:'Synthetic বাংলা 🚀',owner_principal_id:owner,plan_version_id:uid(811),setup_key:'fixture.owner:/01',
  tenant_class:'OWNED_EMPIRE',activation_review_id:uid(851)};
const wire={envelope:{command_id:uid(810),action,contract_version:'0.3-audit-candidate',idempotency_key:'owned.setup.1',
  occurred_at:new Date().toISOString(),correlation_id:uid(812),payload_hash:semanticHash(payload),channel:'API'},payload};
const {activation_review_id,...request}=payload;
const requestDigest=semanticHash(request);
const sigKeys=new Map();
const baseMicros=BigInt(Math.floor(Date.now()/1000))*1000000n;
const at = days=>String(baseMicros+BigInt(days)*86400000000n);
const date = micros=>new Date(Number(BigInt(micros)/1000n)).toISOString();
let checkpoint, proof, publicKeys, reviewDeadline, providerCalls=0;
const jwk=await generateKeyPair('ES256');
const idTrust={issuer:'urn:review:fixture:issuer',audience:'urn:review:fixture:erp',algorithm:'ES256',
  publicKeys:{keys:[await exportJWK(jwk.publicKey)]}};
const sessions=new Map();
const provider={async getUser(token) {
  if (mode==='late-expiry' && ++providerCalls===2) {
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,reviewDeadline-Date.now())+30));
  }
  const {sub,session_id}=decodeJwt(token);
  return sessions.get(session_id)===sub ? {data:{user:{id:sub,is_anonymous:false}},error:null}
    : {data:{user:null},error:{status:401,code:'session_not_found'}};
}};
async function auth(id,expiry='5m') {
  const session_id=randomUUID();sessions.set(session_id,id);
  return 'Bearer '+await new SignJWT({sub:id,session_id}).setIssuer(idTrust.issuer).setAudience(idTrust.audience)
      .setExpirationTime(expiry).setProtectedHeader({alg:'ES256'}).sign(jwk.privateKey);
}
const rawSign=(id,message)=>sign(null,Buffer.from(message,'hex'),sigKeys.get(id).privateKey).toString('base64url');
const keyId=id=>createHash('sha256').update(sigKeys.get(id).publicKey.export({format:'der',type:'spki'})).digest('hex');
const authorityMessage=(purpose,facts)=>semanticHash({protocol:'core10.platform-authority.v1',domain,purpose,facts});
const reviewMessage=(purpose,facts)=>semanticHash({protocol:'core10.owned-review.v1',domain,action,version,purpose,facts});
const attest=(id,msg)=>({principalId:id,keyId:keyId(id),signature:rawSign(id,msg)});
const storageDigest=(message,attestation)=>semanticHash({message,attestation});

async function seed() {
  for (const id of new Set([platformOwner,root,witness,owner,registrar,reviewer,executor,producer])) {
    sigKeys.set(id,generateKeyPairSync('ed25519'));
    const subject = mode==='provider-seed' && id===executor ? providerSubject : id;
    await sql`INSERT INTO iam.principal VALUES(${id},1,now(),now(),${subject},'ACTIVE')`;
  }
  publicKeys=[...sigKeys].map(([principalId,k])=>({principalId,pem:k.publicKey.export({type:'spki',format:'pem'})}));
  const r={id:uid(820),root_principal_id:root,independent_witness_principal_id:witness,policy_version_key:policy,
    event_kind:'ESTABLISH',previous_root_record_id:null,effective_at:at(-7),valid_until:at(5)};
  const purposes=Object.keys(bindings);
  const facts={record:r,rootKeyId:keyId(root),priorCeremonyDigest:null,capabilitySet:purposes.map(p=>bindings[p])};
  const mandate=authorityMessage('owner-mandate',facts), ownerSignature=attest(platformOwner,mandate);
  const owner_authorization_digest=storageDigest(mandate,ownerSignature);
  const ceremony=authorityMessage('independent-ceremony',{...facts,owner_authorization_digest}),witnessSignature=attest(witness,ceremony);
  const ceremony_evidence_digest=storageDigest(ceremony,witnessSignature);
  checkpoint={validFrom:at(-7),validUntil:at(3),headId:r.id,headDigest:ceremony_evidence_digest,
    ceremonies:{[r.id]:{purposes,rootKeyId:keyId(root),ownerSignature,witnessSignature}},grants:{}};
  await sql`INSERT INTO sas.platform_root_trust_record ${sql({...r,effective_at:date(r.effective_at),valid_until:date(r.valid_until),
    owner_authorization_digest,ceremony_evidence_digest})}`;
  for (const [id,principal_id,purpose] of [[uid(830),registrar,registry],[uid(831),reviewer,reviewing],[uid(832),executor,action]]) {
    const record={id,principal_id,capability_key:bindings[purpose].capability_key,scope_kind:'PLATFORM',tenant_id:null,
      valid_from:at(-6),valid_to:at(4),state:'ACTIVE',root_trust_record_id:r.id};
    const issuedAt=record.valid_from, msg=authorityMessage('restricted-grant',{record,issuedAt,ceremony_evidence_digest,binding:bindings[purpose]});
    const signature=attest(root,msg);checkpoint.grants[id]={issuedAt,signature};
    await sql`INSERT INTO sas.platform_authority_grant ${sql({...record,valid_from:date(record.valid_from),valid_to:date(record.valid_to),
      authority_evidence_digest:storageDigest(msg,signature)})}`;
  }
  const scope={id:pin.scopeId,scope_key:pin.scopeKey,scope_kind:'PLATFORM',tenant_id:null,adapter_version_id:null,
    authority_grant_id:uid(830),state:'ACTIVE'};
  await sql`INSERT INTO sas.activation_scope_registry ${sql(scope)}`;
  const review={id:activation_review_id,scope_ref:scope.id,lane_key:'OWNED_OPERATION',transition:'AUTHORIZE',
    request_digest:requestDigest,release_manifest_hash:pin.releaseHash,migration_version:pin.migrationVersion,
    reviewer_principal_id:reviewer,authority_grant_id:uid(831),decision:'APPROVED',decided_at:at(-1),expires_at:at(1)};
  if (mode==='late-expiry') {
    reviewDeadline=Date.now()+1800;review.expires_at=String(BigInt(reviewDeadline)*1000n);
  }
  const registration=reviewMessage('registered-scope',{scope,registrar_id:registrar,root_id:r.id});
  const setupManifest={fixture:'synthetic-owned',initial_grant:{action:'SwitchContext',scope:'new-tenant-root',delegation:false,valid_to:review.expires_at}};
  const context={review_id:review.id,scope_id:scope.id,scope_key:scope.scope_key,lane:review.lane_key,transition:review.transition,
    request_digest:requestDigest,release_hash:pin.releaseHash,migration_version:pin.migrationVersion,decided_at:review.decided_at,
    expires_at:review.expires_at,root_id:r.id,registration,reviewer_id:reviewer,reviewer_grant:uid(831),executor_id:executor,
    executor_grant:uid(832),owner_id:owner,setup_digest:semanticHash(setupManifest)};
  const report={kind:'OWNED_OPERATION',result:'PASS',evidence:{test_type:'isolated-own-use',fixture_digest:'b'.repeat(64)}};
  if(mode==='missing-kind') delete report.evidence.test_type;
  if(mode==='foreign-kind') report.evidence.test_type='unrelated-signed-case';
  const consent=reviewMessage('tenant-owner-consent',context),lane=reviewMessage('platform-owner-authorization',context);
  const qualification=reviewMessage('own-use-qualification',{binding:context,producer_id:producer,report});
  proof={setupManifest,qualification:report,registrarSignature:rawSign(registrar,registration),ownerConsent:rawSign(owner,consent),
    laneMandate:rawSign(platformOwner,lane),producerSignature:rawSign(producer,qualification)};
  const manifest=semanticHash({registration,registrar_signature:proof.registrarSignature,consent,owner_consent:proof.ownerConsent,
    mandate:lane,lane_mandate:proof.laneMandate,qualification,producer_signature:proof.producerSignature});
  review.proof_manifest_digest=manifest;
  proof.reviewerSignature=rawSign(reviewer,reviewMessage('independent-review',{review,binding:context,manifest}));
  await sql`INSERT INTO sas.platform_activation_review ${sql({...review,decided_at:date(review.decided_at),expires_at:date(review.expires_at)})}`;
}

try {
  if (mode==='restore') ({checkpoint,proof,publicKeys}=JSON.parse(await readFile(archive,'utf8')));
  else await seed();
  const trust={domain,capabilityKey:bindings[action].capability_key,scopeRegistrarCapabilityKey:bindings[registry].capability_key,
    independentReviewerCapabilityKey:bindings[reviewing].capability_key,ownerPrincipalId:platformOwner,policyVersions:[policy],
    keys:publicKeys.map(k=>({principalId:k.principalId,publicKey:createPublicKey(k.pem)}))};
  if(mode==='provider-seed') {
    // The isolated GoTrue harness owns its session and current issuer client.
    // Its driver needs only public material, and no private signing key leaves this process.
    const {keys:_keys,...authorityPin}=trust;
    await writeFile(archive,JSON.stringify({authorityPin,pin,wire,checkpoint,proof,publicKeys}),{mode:0o600});
    console.log('provider-seed wrote public evidence for the configured isolated executor subject');
  } else {
  const sources={readCurrentAuthority:async()=>checkpoint,readCurrentReview:async id=>id===activation_review_id?proof:null};
  const build=(p=pin,s=sources)=>createOwnedBootstrapReviewVerifier(trust,p,s,idTrust,provider);
  const verify=build(), token=await auth(executor);
  const inspect=(input=wire,authorization=token,checker=verify)=>checker(sql,authorization,input);
  const outcome=await inspect();
  if (['missing-kind','foreign-kind','self-mandate','late-expiry'].includes(mode)) {
    assert.equal(outcome,null);console.log(mode,'fully signed unsupported evidence held');
  } else {
  assert.equal(outcome?.review_id,activation_review_id);
  assert.equal(outcome.actor_id,executor);assert.equal(outcome.scope_id,pin.scopeId);assert.equal(outcome.grant_id,uid(832));
  assert.equal(outcome.setup_manifest_digest,semanticHash(proof.setupManifest));
  assert.equal(outcome.request_digest,requestDigest);assert.equal(outcome.root_record_id,uid(820));
  assert.equal((await inspect()).proof_manifest_digest,outcome.proof_manifest_digest);
  assert.equal(await inspect(wire,await auth(reviewer)),null);
  assert.equal(await inspect(wire,'Bearer unverified'),null);
  const loggedOut=await auth(executor);
  const identity=decodeJwt(loggedOut.slice(7));assert.ok(identity.exp>Date.now()/1000);
  assert.equal((await inspect(wire,loggedOut))?.actor_id,executor);
  sessions.delete(identity.session_id);
  assert.equal(await inspect(wire,loggedOut),null);
  const during=await auth(executor);
  const withdrawn=build(pin,{...sources,readCurrentReview:async id=>{
    sessions.delete(decodeJwt(during.slice(7)).session_id);return sources.readCurrentReview(id);
  }});
  assert.equal(await inspect(wire,during,withdrawn),null);

  const exp=Math.floor(Date.now()/1000)+2;
  const shortToken=await auth(executor,exp);
  let waited=false;
  const delayed=build(pin,{...sources,readCurrentReview:async id=>{
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,exp*1000-Date.now())+20));
    waited=true;return sources.readCurrentReview(id);
  }});
  assert.equal(await inspect(wire,shortToken,delayed),null);
  assert.equal(waited,true);

  // One deliberately nonresponsive reader cannot prevent an ordinary
  // concurrent principal disabling. Its eventual result must see the new state.
  let enter, release;
  const entering=new Promise(resolve=>{enter=resolve;});
  const pendingSource=new Promise(resolve=>{release=resolve;});
  const stalled=build(pin,{...sources,readCurrentReview:async()=>{enter();return pendingSource;}});
  const awaiting=inspect(wire,token,stalled);
  await entering;
  try {
    await sql.begin(async revoker=>{
      await revoker`SET LOCAL lock_timeout='300ms'`;
      await revoker`UPDATE iam.principal SET state='SUSPENDED' WHERE id=${executor}`;
    });
  } finally {release(proof);}
  assert.equal(await awaiting,null);
  await sql`UPDATE iam.principal SET state='ACTIVE' WHERE id=${executor}`;
  assert.equal((await inspect())?.review_id,activation_review_id);
  for (const changes of [{tenant_name:'Synthetic'}, {owner_principal_id:producer},{tenant_class:'INDEPENDENT'},
      {setup_key:'changed'},{plan_version_id:uid(998)}, {activation_review_id:uid(999)}]) {
    const changed={...wire.payload,...changes};
    assert.equal(await inspect({payload:changed,envelope:{...wire.envelope,payload_hash:semanticHash(changed)}}),null);
  }
  for(const changes of [{scopeId:uid(999)},{scopeKey:'another'},{releaseHash:'c'.repeat(64)},
                        {migrationVersion:'018'},{producerId:executor}]) {
    assert.equal(await inspect(wire,token,build({...pin,...changes})),null);
  }
  const original=structuredClone(proof), originalRoot=structuredClone(checkpoint);
  for (const modify of [p=>{p.ownerConsent=p.laneMandate;},p=>{p.reviewerSignature=p.producerSignature;},
    p=>{p.registrarSignature=p.reviewerSignature;},p=>{p.qualification.result='FAIL';},p=>{p.setupManifest.initial_grant.delegation=true;},
    p=>{p.qualification.evidence.test_type='unproven';},p=>{p.producerSignature=p.ownerConsent;}]) {
    proof=structuredClone(original);modify(proof);assert.equal(await inspect(),null);
  }
  proof=null;assert.equal(await inspect(),null);proof=original;
  for(const id of [uid(830),uid(831),uid(832)]) {
    checkpoint=structuredClone(originalRoot);delete checkpoint.grants[id];assert.equal(await inspect(),null);
  }
  checkpoint=structuredClone(originalRoot);checkpoint.validUntil=at(-1);assert.equal(await inspect(),null);
  checkpoint=originalRoot;
  async function deniedInTransaction(update) {
    await assert.rejects(sql.begin(async tx=>{
      await update(tx);
      // A real savepoint inside this test-only outer rollback lets the reader
      // observe this fixture's provisional state without retaining a revoked row.
      const connection={begin:(_options,check)=>tx.savepoint(check)};
      assert.equal(await verify(connection,token,wire),null);throw new Error('rollback-fixture');
    }),/rollback-fixture/);
  }
  await deniedInTransaction(tx=>tx`UPDATE sas.platform_activation_review SET decision='REVOKED'`);
  await deniedInTransaction(tx=>tx`UPDATE sas.activation_scope_registry SET state='RETIRED'`);
  for(const principal of [producer,owner,platformOwner,registrar,reviewer,executor,witness]) {
    await deniedInTransaction(tx=>tx`UPDATE iam.principal SET state='SUSPENDED' WHERE id=${principal}`);
  }
  for(const id of [uid(830),uid(831),uid(832)]) {
    await deniedInTransaction(tx=>tx`UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE id=${id}`);
  }
  for (const update of [
    tx=>tx`UPDATE sas.platform_activation_review SET reviewer_principal_id=${executor}`,
    tx=>tx`UPDATE sas.platform_activation_review SET lane_key='PROVIDER'`,
    tx=>tx`UPDATE sas.platform_activation_review SET request_digest=${'a'.repeat(64)}`,
    tx=>tx`UPDATE sas.activation_scope_registry SET scope_kind='TENANT'`,
    tx=>tx`UPDATE sas.activation_scope_registry SET adapter_version_id=${uid(999)}`,
    tx=>tx`UPDATE sas.activation_scope_registry SET scope_key='*'`,
    tx=>tx`DELETE FROM sas.platform_activation_review`]) {
    await assert.rejects(sql.begin(update),{code:'23514'});
  }
  for (const interval of [[-3,-1],[1,2]]) {
    const [start,end]=interval;
    await assert.rejects(sql.begin(async tx=>{
      await tx`INSERT INTO sas.platform_activation_review
        SELECT (jsonb_populate_record(NULL::sas.platform_activation_review,to_jsonb(r) ||
          jsonb_build_object('id',${uid(880)}::uuid,'request_digest',${'e'.repeat(64)}::text,
          'decided_at',${date(at(start))}::timestamptz,'expires_at',${date(at(end))}::timestamptz))).*
        FROM sas.platform_activation_review AS r WHERE r.id=${activation_review_id}`;
      const [actual]=await tx`SELECT sas.owned_review_basis(${uid(880)},${pin.scopeId},${pin.scopeKey},
        ${executor},${trust.scopeRegistrarCapabilityKey},${trust.independentReviewerCapabilityKey},
        ${trust.capabilityKey},${owner},${platformOwner},${producer}) AS basis`;
      assert.equal(actual.basis,null);throw new Error('rollback-fixture');
    }),/rollback-fixture/);
  }
  // A noncooperative reader never settles. No SQL connection is borrowed;
  // the deadline aborts cooperative work and a later normal check succeeds.
  let started, aborted=false;
  const startedReading=new Promise(resolve=>{started=resolve;});
  const hung=build({...pin,sourceTimeoutMs:350},{...sources,readCurrentReview:async(_id,signal)=>{
    signal.addEventListener('abort',()=>{aborted=true;},{once:true});started();
    await new Promise(()=>{});
  }});
  const abandoned=inspect(wire,token,hung);
  await startedReading;
  const idle=await sql`SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname=current_database() AND state='idle in transaction'`;
  assert.equal(idle[0].n,0);
  if(mode==='restore') {
    await sql.begin(async tx=>{await tx`SET LOCAL lock_timeout='250ms'`;
      await tx`UPDATE sas.platform_activation_review SET decision='REVOKED'`;});
  }
  assert.equal(await abandoned,null);assert.equal(aborted,true);
  if(mode!=='restore') assert.equal((await inspect())?.review_id,activation_review_id);
  if (mode!=='restore') await writeFile(archive,JSON.stringify({checkpoint,proof,publicKeys}),{mode:0o600});
  else {
    assert.equal(await inspect(),null);
    await assert.rejects(sql`UPDATE sas.platform_activation_review SET decision='APPROVED'`,{code:'23514'});
  }
  assert.equal((await sql`SELECT count(*)::int AS n FROM ops.command_receipt`)[0].n,0);
  console.log(mode,'positive private review, current signatures, consent and exact grant scopes, incorrect request/release/lane/actor, revocation, concurrency, zero command receipts');
  }
  }
} finally {await sql.end();}
