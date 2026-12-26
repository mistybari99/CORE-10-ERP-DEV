// The stock valuation method through the console (migration 132; Center K-159 (1), K-160). Throwaway synthetic database only, the restricted
// application login, the production route: paper -> proof -> platform review -> registration -> request -> independent review -> the definition in
// force. Every value a command takes comes from the method_definitions read, as a screen would fill it.
// Checked here:
//   * the commands are listed only when their read is deployed too;
//   * the read takes the action it is asked for: the method of recipes goes the same way, and neither shows the paper or the proof of the other;
//   * each step by its own person; the requester does not review, a member without the right gets no read and no command;
//   * a retry with the same key replays, a refusal writes nothing.
// Harness, not product: the platform root with its two grants, and the release row, which a deployment writes (049).
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['record_release_evidence','review_capability_registration','register_capability','request_method_definition','register_method_definition'];
if (process.argv.length===2) {
  test('The method commands are listed only when their read is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const [deployed,live] of [[['status',...OPS],false],[['status','method_definitions',...OPS],true]]){
      const probe=async()=>new Set(deployed);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
    }
  });
  test('A stock valuation method goes from its paper to the definition in force, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-method-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_method')
        psql(run_pg.migration_sql(Path('migrations')),db='app_method')
        subprocess.run(['node','tests/app-method-ops.test.mjs',str(sock),'app_method'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.method,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','clerk','reviewer','checker','registrar','plain'];
  const H=await uiHarness('mo',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P}=H,sha=b=>createHash('sha256').update(b).digest('hex');
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    for(const a of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition'])await A.grant('clerk',a);
    await A.grant('reviewer','ReviewAction');
    const root=await syntheticRoot(admin),at=new Date(Date.now()-60000),release=randomUUID();
    await platformGrant(admin,root,{principal:P.checker,capability:'ReviewCapabilityRegistration'});
    await platformGrant(admin,root,{principal:P.registrar,capability:'RegisterCapability'});
    await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
      VALUES (${release},${A.T},1,${at},${at},'method-ops',${sha('repo')},${sha('commit').slice(0,40)},${sha('build')},'SYNTH-STAGING')`;

    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const send=(who,op,input,k=key(op))=>call(who,op,input,{idempotency_key:k});
    const done=async(who,op,input,k)=>{const r=await send(who,op,input,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    let asks={};const read=async who=>{const r=await call(who,'method_definitions',asks);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.rows;};
    const row=async(who,kind)=>{const rows=(await read(who)).filter(r=>r.kind===kind);assert.equal(rows.length,1,kind+' '+JSON.stringify(rows));return rows[0];};
    const refused=async(who,op,input)=>{const before=await H.census(),r=await send(who,op,input);assert.notEqual(r.status,200,op);assert.deepEqual(H.delta(before,await H.census()),{},op+' wrote something');return r.body.reason;};
    const until=()=>new Date(Date.now()+3600000).toISOString();

    // both methods go the same way (K-209 (4)): the valuation of the stock, which a page that names no action gets, then the method of recipes beside it
    for(const [action,rule] of [[undefined,{method:'MOVING_AVERAGE'}],['PublishRecipeBOM',{}]]){
      asks=action===undefined?{}:{action_key:action};
      if(action){const rows=await read('clerk');assert.deepEqual(rows.map(r=>r.kind).sort(),['RELEASE','SCHEMA'],'nothing of the other method, neither its paper nor its proof');}
      // 1. the paper, for the version the read names
      const schema=await row('clerk','SCHEMA'),names={action_key:schema.action_key,version_key:schema.version_key,schema_version:schema.schema_version};
      const bytes=Buffer.from(JSON.stringify({family_key:'method_version_ref',...names,handler_key:schema.handler_key,...rule})),hash=sha(bytes);
      const {intent_id}=await done('clerk','open_evidence_intent',{intent_kind:'RULE_DEFINITION',intent_key:key('method'),target_key:'method_version_ref',version_key:schema.version_key,
        target_digest:hash,expires_at:until()});
      await done('clerk','register_rule_definition_evidence',{intent_id,quarantine_id:randomUUID(),expected_content_hash:hash,captured_at:new Date(Date.now()-1000).toISOString(),
        source_description:'SYNTHETIC valuation method (NOT OPERATIONAL)',content_base64:bytes.toString('base64')});
      const paper=await row('clerk','PAPER');assert.deepEqual([paper.state,paper.digest,paper.intent_id],['READY',hash,intent_id]);

      // 2. the capability: proof, platform review, registration
      const current=await row('clerk','RELEASE');
      const proofInput={release_id:current.id,environment:current.environment,artifact_id:paper.id,artifact_hash:paper.digest,test_key:'synthetic.method.pass',result:'PASS'};
      await refused('plain','record_release_evidence',proofInput);
      await done('clerk','record_release_evidence',proofInput);
      const proof=await row('checker','PROOF');
      const reviewInput={registration_digest:proof.digest,decision:'APPROVE',reason:'synthetic capability review',valid_until:until()};
      await refused('clerk','review_capability_registration',reviewInput);
      await done('checker','review_capability_registration',reviewInput);
      const reviewed=await row('registrar','REVIEW');assert.equal(reviewed.digest,proof.digest);
      const capability={action_key:schema.action_key,handler_key:schema.handler_key,schema_version:schema.schema_version,proof_id:proof.id,review_id:reviewed.id};
      await refused('checker','register_capability',capability);
      await done('registrar','register_capability',capability);

      // 3. the definition: request, one independent reviewer (no approval setting here), registration
      const ask={...names,artifact_id:paper.id,artifact_hash:paper.digest,intent_id:paper.intent_id,valid_until:until()},k=key('ask');
      await refused('plain','request_method_definition',ask);
      const asked=await done('clerk','request_method_definition',ask,k);
      assert.deepEqual(await done('clerk','request_method_definition',ask,k),asked);
      const pending=await row('clerk','REQUEST');assert.equal(pending.approval_id,null);
      const card=async who=>(await call(who,'reviews',{})).body.rows.find(r=>r.id===pending.id);
      const c=await card('reviewer');assert.ok(c,'the request is in the reviewer\'s queue');
      const decide={request_id:c.id,reason:'synthetic independent review',expected_request_version:Number(c.request_version),review_stage_key:c.stage_key,request_payload_hash:c.request_payload_hash,
        route_version_id:c.route_version_id,stage_assignment_id:c.stage_assignment_id};
      await refused('clerk','review_approve',decide);
      await done('reviewer','review_approve',decide);
      const approved=await row('clerk','REQUEST');assert.ok(approved.approval_id);
      const put={approval_id:approved.approval_id,effective_from:new Date(Date.now()+1500).toISOString()};
      await refused('plain','register_method_definition',put);
      await done('clerk','register_method_definition',put);
      await new Promise(r=>setTimeout(r,1700));
      const def=await row('clerk','DEFINITION');assert.deepEqual([def.state,def.version_key,def.digest],['IN_FORCE',schema.version_key,hash]);
      assert.equal((await row('clerk','SCHEMA')).version_key,schema.action_key+'/2');
    }
    // each keeps to its own; the proof of the recipe method is no proof of the valuation
    for(const [input,action] of [[{},'ApproveOpening'],[{action_key:'ApproveOpening'},'ApproveOpening'],[{action_key:'PublishRecipeBOM'},'PublishRecipeBOM']]){
      asks=input;const rows=await read('checker'),of=kind=>rows.filter(r=>r.kind===kind);
      assert.deepEqual(['PAPER','PROOF','REVIEW','REQUEST','DEFINITION'].map(k=>of(k).length),[1,1,1,1,1],action);assert.ok(rows.every(r=>r.kind==='RELEASE'||r.action_key===action),JSON.stringify(rows));}
    // a proof that rests on no paper of a method is shown with both, as it was
    const [{proofs}]=await admin`SELECT count(*)::int proofs FROM aud.evidence_receipt WHERE tenant_id=${A.T} AND result='PASS'`;
    assert.equal(proofs,2);await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;      // FIXTURE: the first paper is a paper of something else
      await tx`UPDATE ops.evidence_intent SET target_key='warranty_ref' WHERE tenant_id=${A.T} AND version_key='ApproveOpening/1'`;});
    for(const [input,n] of [[{},1],[{action_key:'PublishRecipeBOM'},2]]){asks=input;assert.equal((await read('checker')).filter(r=>r.kind==='PROOF').length,n);}
    asks={};
    for(const action_key of ['IssueStock','approve_opening'])assert.equal((await call('clerk','method_definitions',{action_key})).status,422,action_key);
    assert.equal((await call('clerk','method_definitions',{action_key:7})).status,400);

    // 4. who does not see it
    for(const who of ['plain','outsider'])for(const input of [{},{action_key:'PublishRecipeBOM'},{action_key:'IssueStock'}])assert.equal((await call(who,'method_definitions',input)).status,403,who);
    process.stdout.write(JSON.stringify({method:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
