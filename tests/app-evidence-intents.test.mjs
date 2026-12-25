// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute open_evidence_intent',async()=>{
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
  test('Evidence intent, replay and scoped history',()=>{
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
        subprocess.run(['node','tests/app-evidence-intents.test.mjs',str(sock),'app_evidence'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.evidence,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','author','staff','peer','entityAuthor','registrar'];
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
      header:[{column:'code',kind:'KEY'}],rows:[['SYNTH']]});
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
    // #350: neither of these users has SwitchContext, GrantAuthority or root action grants.
    const places='evidence_places';
    const here={scope_id:scope};
    assert.equal((await call('staff',places,{})).status,403);
    // H-21.12: the root Owner holds none of the three evidence actions here. He is not refused; he has no place to act in.
    const ownerPlaces=await call('maker',places,{});
    assert.equal(ownerPlaces.status,200,JSON.stringify(ownerPlaces.body));
    assert.deepEqual(ownerPlaces.body.rows,[]);
    assert.deepEqual(ownerPlaces.body.opening_intents,[]);
    assert.equal(ownerPlaces.body.complete,true);
    for(const [who,action] of [['entityAuthor','OpenEvidenceIntent'],['registrar','RegisterOpeningSourceEvidence']]){
      const grant=await call('maker','grant_authority_below_root',{subject_id:H.P[who],place_id:scope,
        action_key:action,effect:'ALLOW',delegable:false,
        valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
        {idempotency_key:key('grant')});
      assert.equal(grant.status,200,JSON.stringify(grant.body));
      const atRoot=await call(who,places,{});
      assert.equal(atRoot.status,200,JSON.stringify(atRoot.body));
      assert.deepEqual(atRoot.body.opening_intents,[]);
      assert.equal(atRoot.body.rows.length,1);
      const [choice]=atRoot.body.rows;
      assert.equal(choice.scope_id,scope);
      assert.ok(choice.label);
      assert.deepEqual(choice.ops,[who==='registrar'?'register_opening_source_evidence':write]);
      assert.equal((await call(who,places,{},{tenant_id:B.T,scope_id:B.R})).status,403);
      assert.equal((await call(who,places,{},{scope_id:B.R})).status,403);
    }
    const fresh=await call('entityAuthor',write,{...opening,intent_key:key('handoff')},
      {...here,idempotency_key:key('handoff')});
    assert.equal(fresh.status,200,JSON.stringify(fresh.body));
    const ref=fresh.body.receipt.intent_id;
    assert.deepEqual((await call('entityAuthor',places,{},here)).body.opening_intents,[]);
    const picks=async()=> (await call('registrar',places,{},here)).body.opening_intents;
    const selectedIntent=(await picks()).find(row=>row.intent_id===ref);
    assert.deepEqual(Object.keys(selectedIntent).sort(),['expires_at','intent_id','intent_key','version_key']);
    const transfer={intent_id:ref,quarantine_id:randomUUID(),expected_content_hash:digest(document),
      captured_at:new Date(Date.now()-1000).toISOString().replace(/\.\d+Z$/,'Z'),
      source_description:'Synthetic handoff',content_base64:Buffer.from(document).toString('base64')};
    const received=await call('registrar','register_opening_source_evidence',transfer,
      {...here,idempotency_key:key('register')});
    assert.equal(received.status,200,JSON.stringify(received.body));
    assert.equal(received.body.receipt.state,'QUARANTINED');
    assert.ok(!(await picks()).some(row=>row.intent_id===ref));
    // Staff see only what they registered themselves; the Owner sees both.
    const registered=async(who,place)=>(await call(who,'opening_evidence',{},place)).body.rows.map(row=>row.intent_id);
    assert.deepEqual(await registered('registrar',here),[ref]);
    assert.deepEqual(await registered('author',here),[recorded.body.receipt.intent_id]);
    assert.deepEqual(await registered('maker',here),[ref,recorded.body.receipt.intent_id]);
    await admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE tenant_id=${A.T} AND id=${scope}`;
    assert.equal((await call('registrar',places,{},here)).status,403);
    assert.equal((await call('author',read,{},{scope_id:scope})).status,403);
    const history=await call('maker',read,{});
    assert.ok(history.body.rows.some(r=>r.intent_id===recorded.body.receipt.intent_id));
    console.log(JSON.stringify({evidence:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
