// Real PostgreSQL with disposable offline legal-evidence attestations. Only public
// keys, synthetic documents and detached signed evidence survive to the restore check.
import assert from 'node:assert/strict';
import {createHash,createPublicKey,generateKeyPairSync,sign} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {createOwnedMembershipLookup} from '../src/owned-portfolio.ts';

const [, ,socket,database,mode,file]=process.argv;
const sql=postgres({path:join(socket,'.s.PGSQL.5432'),database,username:'postgres',ssl:false,max:1,onnotice:()=>{}});
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const domain='local.owned.synthetic', policy='fixture.owned.1';
let tenant;
const kinds=['sas.owned_portfolio.registrar','sas.owned_portfolio.reviewer',
             'sas.owned_portfolio_membership.registrar','sas.owned_portfolio_membership.reviewer'];
const purposes=kinds.map((action,i)=>({action,action_version:'07E15',scope_kind:i<2?'PLATFORM':'TENANT',capability_key:'fixture.owned.'+i}));
const people=[901,902,903,904,905,906,907].map(id),[owner,root,witness,...actors]=people;
const keyMap=new Map(), now=BigInt(Date.now())*1000n;
const instant=days=>(now+BigInt(days)*86400000000n).toString();
const iso=micros=>new Date(Number(BigInt(micros)/1000n)).toISOString();
const sha=data=>createHash('sha256').update(data).digest('hex');
const keyId=k=>sha(k.export({type:'spki',format:'der'}));
const authHash=(purpose,facts)=>semanticHash({protocol:'core10.platform-authority.v1',domain,purpose,facts});
const ownHash=(purpose,facts)=>semanticHash({protocol:'core10.owned-custody.v1',domain,purpose,facts});
function signature(person,digest) {
  const k=keyMap.get(person);
  return {principalId:person,keyId:keyId(k.publicKey),signature:sign(null,Buffer.from(digest,'hex'),k.privateKey).toString('base64url')};
}
const pin={portfolio_id:id(920),membership_id:id(921)};
let data;
async function seed(db) {
  const fingerprint=semanticHash({setup_key:'owned-test',portfolio:'Synthetic.legal.group',scope:'local'});
  // PostgreSQL issues the identity inside this disposable transaction. Bind its actual
  // returned value only after insertion; the original bootstrap request has no tenant ID.
  const [issued]=await db`INSERT INTO sas.tenant
    (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    SELECT gen_random_uuid(),1,now(),now(),'Synthetic owned',plan_version_id,'ACTIVE','owned-test',bootstrap_principal_id,${fingerprint}
    FROM sas.tenant WHERE id=${id(3)} RETURNING id`;
  tenant=issued.id;
  for(const p of people){
    await db`INSERT INTO iam.principal VALUES(${p},1,now(),now(),${'fixture.owned.'+p},'ACTIVE')`;
    keyMap.set(p,generateKeyPairSync('ed25519'));
  }
  const keys=people.map(principalId=>({principalId,pem:keyMap.get(principalId).publicKey.export({type:'spki',format:'pem'})}));
  const r={id:id(909),root_principal_id:root,independent_witness_principal_id:witness,policy_version_key:policy,
    event_kind:'ESTABLISH',previous_root_record_id:null,effective_at:instant(-5),valid_until:instant(6)};
  const rootKeyId=keyId(keyMap.get(root).publicKey);
  const facts={record:r,rootKeyId,priorCeremonyDigest:null,capabilitySet:purposes};
  const ownerMessage=authHash('owner-mandate',facts), ownerSignature=signature(owner,ownerMessage);
  const owner_authorization_digest=semanticHash({message:ownerMessage,attestation:ownerSignature});
  const ceremony=authHash('independent-ceremony',{...facts,owner_authorization_digest});
  const witnessSignature=signature(witness,ceremony);
  const ceremony_evidence_digest=semanticHash({message:ceremony,attestation:witnessSignature});
  await db`INSERT INTO sas.platform_root_trust_record ${db({...r,effective_at:iso(r.effective_at),valid_until:iso(r.valid_until),
    owner_authorization_digest,ceremony_evidence_digest})}`;
  const checkpoint={headId:r.id,headDigest:ceremony_evidence_digest,validFrom:instant(-4),validUntil:instant(4),
    ceremonies:{[r.id]:{purposes:kinds,rootKeyId,ownerSignature,witnessSignature}},grants:{}};
  for(const [i,binding] of purposes.entries()){
    const record={id:id(910+i),principal_id:actors[i],capability_key:binding.capability_key,scope_kind:binding.scope_kind,
      tenant_id:i<2?null:tenant,valid_from:instant(-3),valid_to:instant(3),state:'ACTIVE',root_trust_record_id:r.id};
    const issuedAt=instant(-3);
    const msg=authHash('restricted-grant',{record,issuedAt,ceremony_evidence_digest,binding});
    const attestation=signature(root,msg);
    await db`INSERT INTO sas.platform_authority_grant ${db({...record,valid_from:iso(record.valid_from),valid_to:iso(record.valid_to),
      authority_evidence_digest:semanticHash({message:msg,attestation})})}`;
    checkpoint.grants[record.id]={issuedAt,signature:attestation};
  }
  function packet(purpose,subject,idx,document){
    const reviewedAt=instant(-1), reviewerGrantId=id(911+idx);
    const facts={root_id:r.id,subject,document_sha256:sha(document),reviewed_at:reviewedAt,
      registrar:{id:actors[idx],grant_id:id(910+idx)},reviewer:{id:actors[idx+1],grant_id:reviewerGrantId}};
    const attested=ownHash(purpose+'.registration',facts), registrarSignature=signature(actors[idx],attested);
    const reviewed=ownHash(purpose+'.review',{attested,registrarSignature});
    const reviewerSignature=signature(actors[idx+1],reviewed);
    const evidence=semanticHash({attested,registrarSignature,reviewed,reviewerSignature});
    return {packet:{document:document.toString('base64'),reviewedAt,reviewerGrantId,registrarSignature,reviewerSignature},evidence};
  }
  const portfolio={id:id(920),portfolio_key:'Synthetic.legal.group'};
  const p=packet('sas.owned_portfolio',portfolio,0,Buffer.from('Fixture signed legal ownership of the synthetic group'));
  await db`INSERT INTO sas.owned_portfolio VALUES(${portfolio.id},${portfolio.portfolio_key},${p.evidence},${id(910)},'CERTIFIED')`;
  const member={id:id(921),portfolio_id:portfolio.id,tenant_id:tenant,bootstrap_fingerprint:fingerprint,
    portfolio_evidence_digest:p.evidence,effective_from:instant(-1),effective_to:instant(2)};
  const m=packet('sas.owned_portfolio_membership',member,2,Buffer.from('Fixture legal binding of the issued subject to the synthetic group'));
  await db`INSERT INTO sas.owned_portfolio_membership VALUES(${member.id},${member.portfolio_id},${tenant},
    ${iso(member.effective_from)},${iso(member.effective_to)},${m.evidence},${id(912)},${id(913)},'CERTIFIED')`;
  return {tenant,keys,checkpoint,portfolio:p.packet,membership:m.packet};
}
const marker=Error('isolated transaction rollback');
try {
  if(mode==='seed') {data=await sql.begin(seed);await writeFile(file,JSON.stringify(data));}
  else data=JSON.parse(await readFile(file,'utf8'));
  tenant=data.tenant;pin.tenant_id=tenant;
  const {keys,checkpoint,portfolio,membership}=data, proof={portfolio,membership};
  const trust={domain,policyVersions:[policy],capabilityKey:'fixture.provision',ownerPrincipalId:owner,
    ownedCapabilities:Object.fromEntries(purposes.map(b=>[b.action,b.capability_key])),
    keys:keys.map(({principalId,pem})=>({principalId,publicKey:createPublicKey(pem)}))};
  const source={readCurrentAuthority:async()=>checkpoint,readCurrentOwnership:async()=>proof};
  const lookup=(db=sql,s=source)=>createOwnedMembershipLookup(trust,s)(db,pin);
  const qualified=await lookup();
  assert.ok(qualified,'current independently attested owned membership');
  assert.notEqual(tenant,id(3));
  assert.deepEqual([qualified.tenant_id,qualified.portfolio_id,qualified.membership_id],[tenant,id(920),id(921)]);
  // The database snapshot was taken while the evidence was current. Do not
  // emit its fact after the authority/ownership window has already expired.
  const realNow=Date.now;
  try {
    Date.now=()=>realNow()+8*86400*1000;
    assert.equal(await lookup(),null,'expiry by the time the result is consumed');
  } finally {Date.now=realNow;}
  if(database==='postgres'){
    let stopped=false, authorityReads=0;
    const hanging={readCurrentOwnership:async (_pin,signal)=>new Promise(()=>{
      signal.addEventListener('abort',()=>{stopped=true;},{once:true});
    }),readCurrentAuthority:async()=>{authorityReads++;return checkpoint;}};
    assert.equal(await lookup(sql,hanging),null);
    assert.equal(stopped,true);assert.equal(authorityReads,0);
  }
  for(const changed of [{tenant_id:id(4)},{membership_id:id(999)},{portfolio_id:id(999)}]){
    assert.equal(await createOwnedMembershipLookup(trust,source)(sql,{...pin,...changed}),null);
  }
  for(const [label,make] of Object.entries({
    'missing checkpoint':()=>({...source,readCurrentAuthority:async()=>null}),
    'revoked external grant':()=>({...source,readCurrentAuthority:async()=>{
      const c=structuredClone(checkpoint);delete c.grants[id(913)];return c;}}),
    'expired trust checkpoint':()=>({...source,readCurrentAuthority:async()=>({...checkpoint,validUntil:'0'})}),
    'changed original document':()=>({...source,readCurrentOwnership:async()=>({...proof,membership:{...proof.membership,document:'Yg=='}})}),
    'portfolio signatures swapped':()=>({...source,readCurrentOwnership:async()=>({...proof,portfolio:{...proof.portfolio,
      reviewerSignature:proof.portfolio.registrarSignature}})}),
    'signature from different subject':()=>({...source,readCurrentOwnership:async()=>({...proof,membership:proof.portfolio})}),
    'changed review time':()=>({...source,readCurrentOwnership:async()=>({...proof,membership:{...proof.membership,reviewedAt:'0'}})}),
    'one signer called independent':()=>({...source,readCurrentOwnership:async()=>({...proof,portfolio:{...proof.portfolio,reviewerGrantId:id(910)}})}),
  }))assert.equal(await lookup(sql,make()),null,label);
  async function inRollback(fn){await assert.rejects(sql.begin(async tx=>{await fn(tx);throw marker;}),e=>e===marker);}
  for(const cmd of [
     "UPDATE sas.owned_portfolio SET state='RETIRED'",
     "UPDATE sas.owned_portfolio_membership SET state='ENDED'",
     "UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE id='"+id(912)+"'",
     "UPDATE iam.principal SET state='SUSPENDED' WHERE id='"+actors[1]+"'",
     "UPDATE sas.tenant SET state='OFFBOARD_PENDING' WHERE id='"+tenant+"'",   // M045: SUSPENDED only through sas.tenant_lifecycle
  ])await inRollback(async tx=>{
    await tx.unsafe(cmd);
    const [r]=await tx`SELECT sas.owned_membership_basis(${tenant},${pin.portfolio_id},${pin.membership_id},${id(911)}) AS basis`;
    assert.ok(!r.basis || !r.basis.membership_registrar || !r.basis.portfolio_reviewer);
  });
  await assert.rejects(sql`UPDATE sas.owned_portfolio SET portfolio_key='other'`,{code:'23514'});
  await assert.rejects(sql`UPDATE sas.owned_portfolio_membership SET ownership_evidence_digest=repeat('f',64)`,{code:'23514'});
  await assert.rejects(sql`DELETE FROM sas.owned_portfolio_membership`,{code:'23514'});
  await assert.rejects(sql`INSERT INTO sas.tenant_class_history
    (id,tenant_id,tenant_class,effective_from,review_id,owned_membership_id,certified_portfolio_id)
    VALUES(${id(930)},${tenant},'OWNED_EMPIRE',now(),${id(909)},${id(921)},${id(920)})`,{code:'23514'});
  await assert.rejects(sql`INSERT INTO sas.owned_portfolio_membership SELECT ${id(932)},portfolio_id,tenant_id,
    effective_from+interval '1 second',effective_to,ownership_evidence_digest,registrar_grant_id,
    independent_reviewer_grant_id,'CERTIFIED' FROM sas.owned_portfolio_membership`,{code:'23P01'});
  await assert.rejects(sql`INSERT INTO sas.owned_portfolio_membership SELECT ${id(932)},portfolio_id,tenant_id,
    effective_to,effective_to+interval '1 day',ownership_evidence_digest,registrar_grant_id,
    registrar_grant_id,'PROPOSED' FROM sas.owned_portfolio_membership`,{code:'23514'});
  await assert.rejects(sql`INSERT INTO sas.owned_portfolio_membership SELECT ${id(932)},portfolio_id,${id(4)},
    effective_from,effective_to,ownership_evidence_digest,registrar_grant_id,
    independent_reviewer_grant_id,'PROPOSED' FROM sas.owned_portfolio_membership`,{code:'23503'});
  await inRollback(async tx=>{
    const [before]=await tx`SELECT effective_to FROM sas.owned_portfolio_membership WHERE id=${pin.membership_id}`;
    const [after]=await tx`UPDATE sas.owned_portfolio_membership SET state='ENDED',effective_to=now()
      WHERE id=${pin.membership_id} RETURNING effective_to,registered_effective_to`;
    assert.ok(after.effective_to<before.effective_to);
    assert.equal(after.registered_effective_to.toISOString(),before.effective_to.toISOString());
    await assert.rejects(tx.savepoint(t=>t`UPDATE sas.owned_portfolio_membership SET registered_effective_to=now()`),{code:'23514'});
  });
  // Different grant IDs for the same original principal still cannot supply an independent review.
  await inRollback(async tx=>{
    await tx`INSERT INTO sas.platform_authority_grant SELECT ${id(933)},principal_id,'fixture.other.role',
      scope_kind,tenant_id,valid_from,valid_to,'PROPOSED',authority_evidence_digest,root_trust_record_id
      FROM sas.platform_authority_grant WHERE id=${id(912)}`;
    await assert.rejects(tx.savepoint(t=>t`INSERT INTO sas.owned_portfolio_membership SELECT ${id(932)},portfolio_id,tenant_id,
      effective_to,effective_to+interval '1 day',ownership_evidence_digest,registrar_grant_id,
      ${id(933)},'PROPOSED' FROM sas.owned_portfolio_membership`),{code:'23514'});
  });
  await inRollback(async tx=>{
    // Adjacent windows are legal; expired and future memberships cannot qualify today.
    for(const [n,range] of [[935,"effective_to,effective_to+interval '1 day'"],
                             [936,"effective_from-interval '1 day',effective_from"]]){
      await tx.unsafe("INSERT INTO sas.owned_portfolio_membership SELECT $1,portfolio_id,tenant_id,"+range+
        ",ownership_evidence_digest,registrar_grant_id,independent_reviewer_grant_id,'CERTIFIED'"+
        " FROM sas.owned_portfolio_membership WHERE id=$2",[id(n),pin.membership_id]);
      const [r]=await tx`SELECT sas.owned_membership_basis(${tenant},${pin.portfolio_id},${id(n)},${id(911)}) AS basis`;
      assert.equal(r.basis,null);
    }
  });
  await inRollback(async tx=>{
    await tx`UPDATE sas.owned_portfolio SET state='RETIRED'`;
    await assert.rejects(tx.savepoint(t=>t`INSERT INTO sas.owned_portfolio_membership SELECT ${id(934)},portfolio_id,tenant_id,
      effective_to,effective_to+interval '1 day',ownership_evidence_digest,registrar_grant_id,
      independent_reviewer_grant_id,'CERTIFIED' FROM sas.owned_portfolio_membership`),{code:'23514'});
  });
  assert.equal((await sql`SELECT count(*) n FROM sas.tenant_class_history`)[0].n,'0');
  assert.ok(await lookup());
  const observer=postgres({path:join(socket,'.s.PGSQL.5432'),database,username:'postgres',ssl:false,max:1,onnotice:()=>{}});
  try {
    for(const isolation of ['repeatable read','serializable']){
      await observer.begin('isolation level '+isolation+' read only',async stale=>{
        const [current]=await stale`SELECT state FROM iam.principal WHERE id=${actors[1]}`;
        assert.equal(current.state,'ACTIVE');
        await sql`UPDATE iam.principal SET state='SUSPENDED' WHERE id=${actors[1]}`;
        const [historic]=await stale`SELECT state FROM iam.principal WHERE id=${actors[1]}`;
        assert.equal(historic.state,'ACTIVE','genuine preceding PostgreSQL snapshot remains in use');
        assert.equal(await lookup(stale),null,'a historical transaction cannot emit current custody');
        assert.equal(await lookup(),null,'fresh lookup observes committed suspension');
      });
      await sql`UPDATE iam.principal SET state='ACTIVE' WHERE id=${actors[1]}`;
      assert.ok(await lookup());
    }
  } finally {await observer.end();}
  if(database==='clean' || database==='restored'){
    // Each terminal change is committed on a disposable database. Its old
    // view stays readable only as history; the independent fresh lookup denies.
    if(database==='clean') await sql`UPDATE sas.owned_portfolio SET state='RETIRED'`;
    else await sql`UPDATE sas.owned_portfolio_membership SET state='ENDED',effective_to=now()`;
    assert.equal(await lookup(),null);
  }
  console.log('PASS '+database+' real signed portfolio and exact issued tenant membership; documentary bytes, distinct grants and signers, scope, clock, revocation, retention, overlaps, tenant isolation, POL hold; no ERP authority.');
} finally {await sql.end();}
