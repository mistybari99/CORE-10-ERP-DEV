// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute open_evidence_intent (opening staging file)',async()=>{
    const writerOnly=async()=>new Set(['open_evidence_intent']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.open_evidence_intent,undefined);
      assert.equal((await post('open_evidence_intent')).body.reason,'NOT_RELEASED');
    }
  });
  test('Opening source evidence, then StageOpeningR1 with exact source selection, replay and batch counts',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-evidence-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_evidence')
        psql(run_pg.migration_sql(Path('migrations')),db='app_evidence')
        subprocess.run(['node','tests/app-opening-staging.test.mjs',str(sock),'app_evidence'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.evidence,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','author','staff','peer'];
  const H=await uiHarness('evint',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    await A.grant('author','OpenEvidenceIntent');
    await A.grant('peer','OpenEvidenceIntent');
    const write='open_evidence_intent',read='evidence_intents';
    const catalog=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
      body:{tenant_id:A.T,scope_id:A.R}});
    assert.equal(catalog.status,200,JSON.stringify(catalog.body));
    assert.ok(catalog.body.screens.evidence.ops.includes(write));
    assert.equal(opState(catalog.body,write),'LIVE');
    const input={intent_kind:'RULE_DEFINITION',intent_key:key('intent'),target_key:'APPROVAL',version_key:'v1',
      target_digest:'a'.repeat(64),expires_at:new Date(Date.now()+3600000).toISOString().replace(/\.\d+Z$/,'Z')};
    const id={idempotency_key:key('record')};
    for(const who of ['staff','maker','outsider'])assert.equal((await call(who,write,input,id)).status,403);
    for(const invalid of [{scope_id:B.R},{target_digest:'abc'},{intent_key:'x'.repeat(161)},{expires_at:'2030-01-01T00:00Z'}])
      assert.equal((await call('author',write,{...input,...invalid},id)).status,400);
    const response=await call('author',write,input,id);
    assert.equal(response.body.status,'COMMITTED',JSON.stringify(response.body));
    assert.equal(response.body.receipt.state,'RECORDED');
    assert.equal((await call('author',write,input,{...id,scope_id:A.R.toUpperCase()})).body.status,'REPLAYED');
    assert.equal((await call('author',write,input,id)).body.status,'REPLAYED');
    const receipts=await admin`SELECT c.state,c.effect_refs,i.id FROM ops.command_receipt c
      JOIN ops.evidence_intent i ON i.tenant_id=c.tenant_id AND i.source_receipt_id=c.id
      WHERE c.tenant_id=${A.T} AND c.action_key='OpenEvidenceIntent'`;
    assert.equal(receipts.length,1);
    assert.equal(receipts[0].id,response.body.receipt.intent_id);
    assert.equal(receipts[0].state,'RECORDED');
    assert.deepEqual(receipts[0].effect_refs,[]);
    for(const who of ['maker','author']){
      const r=await call(who,read,{});
      assert.equal(r.status,200,JSON.stringify(r.body));
      assert.equal(r.body.complete,true);
      assert.equal(r.body.rows.length,1);
      const [row]=r.body.rows;
      assert.equal(row.intent_id,receipts[0].id);
      assert.equal(row.intent_key,input.intent_key);
      assert.equal(row.expired,false);
      assert.ok(Date.parse(row.recorded_at)<=Date.parse(r.body.as_of));
      assert.deepEqual(Object.keys(row).sort(),['expired','expires_at','intent_id','intent_key','intent_kind',
        'recorded_at','scope_id','target_key','version_key']);
    }
    assert.deepEqual((await call('peer',read,{})).body.rows,[]);
    for(const who of ['staff','outsider'])assert.equal((await call(who,read,{})).status,403);
    assert.equal((await call('maker',read,{},{tenant_id:B.T,scope_id:B.R})).status,403);
    await H.profileCatalog(A,'evidence');
    const [{scope}]=await admin`SELECT id AS scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='ENTITY'`;
    const {createHash,randomUUID}=await import('node:crypto');
    const digest=body=>createHash('sha256').update(body).digest('hex');
    const document=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'Synthetic',
      header:[{column:'code',kind:'KEY'}],rows:[['SYNTH'],['']]});
    const opening={...input,target_digest:digest(document),intent_kind:'OPENING_IMPORT',intent_key:key('opening'),target_key:'opening_batch'};
    const request={idempotency_key:key('import')};
    assert.notEqual((await call('author',write,opening,request)).status,200);
    assert.equal((await call('author',write,opening,{...request,scope_id:scope})).status,403);
    await A.grant('maker','GrantAuthority');
    const grant=await call('maker','grant_authority_below_root',{subject_id:H.P.author,place_id:scope,
      action_key:'OpenEvidenceIntent',effect:'ALLOW',delegable:false,
      valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
      {idempotency_key:key('grant')});
    assert.equal(grant.status,200,JSON.stringify(grant.body));
    const recorded=await call('author',write,opening,{...request,scope_id:scope});
    assert.equal(recorded.body.status,'COMMITTED',JSON.stringify(recorded.body));
    const ownerRows=(await call('maker',read,{})).body.rows;
    assert.equal(ownerRows.length,3); // The profile fixture also seeds a pack proof.
    assert.ok(ownerRows.some(r=>r.intent_id===recorded.body.receipt.intent_id&&r.scope_id===scope));
    assert.equal((await call('author',read,{})).body.rows.length,1);
    assert.equal((await call('author',read,{},{scope_id:scope})).body.rows[0].intent_id,recorded.body.receipt.intent_id);
    assert.equal((await call('maker',read,{},{scope_id:scope})).body.rows.length,1);
    await A.grant('author','RegisterRuleDefinitionEvidence');
    const allow=await call('maker','grant_authority_below_root',{subject_id:H.P.author,place_id:scope,
      action_key:'RegisterOpeningSourceEvidence',effect:'ALLOW',delegable:false,
      valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
      {idempotency_key:key('evidence-grant')});
    assert.equal(allow.status,200,JSON.stringify(allow.body));
    const ruleBody=JSON.stringify({fixture:'synthetic-rule'});
    const rule=await call('author',write,{...input,intent_key:key('rule'),target_key:'formula_ref',target_digest:digest(ruleBody)},
      {idempotency_key:key('open-rule')});
    assert.equal(rule.status,200,JSON.stringify(rule.body));
    for(const [operation,list,other,body,intent,selected] of [
      ['register_rule_definition_evidence','rule_evidence','opening_evidence',ruleBody,rule.body.receipt.intent_id,A.R],
      ['register_opening_source_evidence','opening_evidence','rule_evidence',document,recorded.body.receipt.intent_id,scope]
    ]){
      const place={scope_id:selected};
      const cat=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
        body:{tenant_id:A.T,...place}});
      assert.equal(cat.status,200,JSON.stringify(cat.body));
      assert.ok(cat.body.screens[list].ops.includes(operation));
      assert.equal(cat.body.screens[other],undefined);
      assert.equal(opState(cat.body,operation),'LIVE');
      const upload={intent_id:intent,quarantine_id:randomUUID(),expected_content_hash:digest(body),
        captured_at:new Date(Date.now()-1000).toISOString().replace(/\.\d+Z$/,'Z'),
        source_description:'স'.repeat(4000),content_base64:Buffer.from(body).toString('base64')};
      const request={...place,idempotency_key:key('upload')};
      assert.equal((await call('peer',operation,upload,request)).status,403);
      assert.equal((await call('author',operation,{...upload,kind:'OTHER'},request)).status,400);
      assert.equal((await call('author',operation,{...upload,expected_content_hash:'b'.repeat(64)},request)).status,422);
      assert.equal((await call('author',operation,{...upload,source_description:'x'.repeat(4001)},request)).status,400);
      const saved=await call('author',operation,upload,request);
      assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
      assert.equal(saved.body.receipt.state,'QUARANTINED');
      assert.equal((await call('author',operation,upload,request)).body.status,'REPLAYED');
      assert.equal((await call('author',operation,{...upload,quarantine_id:randomUUID()},
        {...place,idempotency_key:key('again')})).status,409);
      const rows=await admin`SELECT a.id,a.state,a.content_hash FROM ops.evidence_artifact a
        JOIN ops.artifact_provenance p ON p.tenant_id=a.tenant_id AND p.artifact_id=a.id
        WHERE p.tenant_id=${A.T} AND p.subject_ref=${intent}`;
      assert.equal(rows.length,1);
      assert.equal(rows[0].content_hash,digest(body));
      assert.equal(rows[0].id,saved.body.receipt.artifact_id);
      for(const who of ['author','maker']){
        const history=await call(who,list,{},who==='author'?place:{});
        const row=history.body.rows.find(r=>r.intent_id===intent);
        assert.equal(row.artifact_id,rows[0].id);
        assert.equal(row.state,'QUARANTINED');
        assert.deepEqual(Object.keys(row).sort(),['artifact_id','captured_at','intent_id','kind','registered_at','scope_id','state']);
      }
      assert.equal((await call('outsider',list,{},place)).status,403);
    }
    const stage='stage_opening_r1',staged='opening_staging';
    const allowed=await call('maker','grant_authority_below_root',{subject_id:H.P.author,place_id:scope,
      action_key:'StageOpeningR1',effect:'ALLOW',delegable:false,
      valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
      {idempotency_key:key('stage-grant')});
    assert.equal(allowed.status,200,JSON.stringify(allowed.body));
    const selected={scope_id:scope};
    const stageCatalog=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
      body:{tenant_id:A.T,...selected}});
    assert.equal(stageCatalog.status,200,JSON.stringify(stageCatalog.body));
    assert.ok(stageCatalog.body.screens.opening_staging.ops.includes(stage));
    assert.equal(opState(stageCatalog.body,stage),'LIVE');
    assert.equal(stageCatalog.body.ops.approve_opening,undefined);
    const pick=await call('author',staged,{},selected);
    const [{artifact_id}]=pick.body.sources;
    const mapping={source_column:'code',target_key:'item_ref',required:true};
    const form={artifact_id,source_hash:digest(document),as_of:new Date(Date.now()-10000).toISOString(),
      template_version_id:randomUUID(),source_timezone:'Asia/Dhaka',blank_policy:'UNKNOWN_NOT_ZERO',mappings:[mapping]};
    const attempt={...selected,idempotency_key:key('stage')};
    assert.equal((await call('author',stage,form,{...attempt,scope_id:A.R})).status,403);
    assert.equal((await call('author',stage,{...form,mappings:[mapping,mapping]},attempt)).status,400);
    assert.equal((await call('author',stage,{...form,source_hash:'a'.repeat(64)},attempt)).status,422);
    const saved=await call('author',stage,form,attempt);
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal(saved.body.receipt.state,'VALIDATED');
    assert.equal((await call('author',stage,form,attempt)).body.status,'REPLAYED');
    const second=await call('author',stage,{...form,blank_policy:'REJECT_REQUIRED_BLANK',
      as_of:new Date(Date.now()-20000).toISOString()},{...selected,idempotency_key:key('quarantine')});
    assert.equal(second.body.receipt.state,'QUARANTINED');
    const stageReceipts=await admin`SELECT state,effect_refs,committed_at FROM ops.command_receipt
      WHERE tenant_id=${A.T} AND action_key='StageOpening'`;
    assert.equal(stageReceipts.length,2);
    for(const receipt of stageReceipts){
      assert.equal(receipt.state,'RECORDED');
      assert.equal(receipt.committed_at,null);
      assert.deepEqual(receipt.effect_refs,[]);
    }
    for(const who of ['maker','author']){
      const batches=await call(who,staged,who==='maker'?{}:{artifact_id},who==='maker'?{}:selected);
      assert.equal(batches.body.rows.length,2);
      const good=batches.body.rows.find(r=>r.batch_id===saved.body.receipt.batch_id);
      assert.equal(good.row_count,2);
      assert.equal(good.quarantined_rows,0);
      assert.equal(batches.body.rows.find(r=>r.batch_id===second.body.receipt.batch_id).quarantined_rows,1);
    }
    const filtered=await call('maker',staged,{artifact_id});
    assert.equal(filtered.status,200);
    assert.equal(filtered.body.rows.length,2);
    assert.ok(filtered.body.rows.every(r=>r.artifact_id===artifact_id));
    assert.equal((await call('maker',stage,form,{idempotency_key:key('root')})).status,403);
    const blanks=await admin`SELECT coverage,typed_facts FROM mdm.import_row
      WHERE tenant_id=${A.T} AND batch_id=${saved.body.receipt.batch_id} AND row_key='row:2'`;
    assert.equal(blanks[0].coverage,'UNKNOWN');
    assert.deepEqual(blanks[0].typed_facts.values,[]);
    assert.equal((await call('peer',staged,{},selected)).status,403);
    assert.equal((await call('outsider',staged,{},selected)).status,403);
    // A second legal entity: it lists only its own sources, and a source of the first cannot be staged there.
    const other=randomUUID(),elsewhere={scope_id:randomUUID()};
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${other},${A.T},1,now(),now(),'Second legal name',NULL,'BDT','ACTIVE','legal-second','BD',${A.vf})`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${elsewhere.scope_id},${A.T},'ENTITY',${other},${A.vf})`;
    const grantStage=(who,place)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},'StageOpeningR1',${place},${A.vf},'ALLOW')`;
    await grantStage('author',elsewhere.scope_id);
    for(const who of ['author','maker']){
      const there=await call(who,staged,{},elsewhere);
      assert.equal(there.status,200,JSON.stringify(there.body));
      assert.deepEqual([there.body.sources,there.body.rows,there.body.complete],[[],[],true],who);
    }
    assert.equal((await call('author',stage,{...form,as_of:new Date(Date.now()-30000).toISOString()},{...elsewhere,idempotency_key:key('elsewhere')})).status,403);
    assert.equal((await admin`SELECT count(*)::int n FROM mdm.opening_batch WHERE tenant_id=${A.T}`)[0].n,2);
    // Another person who may stage here sees the source, not the batches of the first.
    await grantStage('peer',scope);
    const peers=await call('peer',staged,{},selected);
    assert.equal(peers.status,200,JSON.stringify(peers.body));
    assert.deepEqual(peers.body.sources.map(s=>s.artifact_id),[artifact_id]);
    assert.deepEqual(peers.body.rows,[]);
    await admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE tenant_id=${A.T} AND id=${scope}`;
    assert.equal((await call('author',read,{},{scope_id:scope})).status,403);
    const history=await call('maker',read,{});
    assert.ok(history.body.rows.some(r=>r.intent_id===recorded.body.receipt.intent_id));
    console.log(JSON.stringify({evidence:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
