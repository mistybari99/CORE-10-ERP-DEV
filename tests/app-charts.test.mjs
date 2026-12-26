// A chart of accounts through the console (migrations 222 and 223, Center K-189 (2) and K-196). Throwaway synthetic database only, the restricted application login, the production
// route: paper -> request -> another person's review -> registration -> publication for a legal entity -> the next version with one account more. The workspace never adopted an approval
// setting. Every value a command takes comes from a read, as a screen would fill it; nothing is written past the commands but the legal entity and the grants.
// Checked here:
//   * the commands are listed only when their read is deployed too;
//   * whoever votes sees every account of the paper first; whoever asks does not vote; a member without the right gets no read and no command; a refusal writes nothing;
//   * an approval whose time is over is shown as ASK_AGAIN with no review to register with, and the command refuses it (242).
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['request_chart_definition','register_chart_definition'];
if (process.argv.length===2) {
  test('The chart commands are listed only when their read is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const [deployed,live] of [[['status',...OPS],false],[['status','charts',...OPS],true]]){
      const probe=async()=>new Set(deployed);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
    }
  });
  test('A chart of accounts goes from its paper to the accounts of a legal entity, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-charts-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_charts')
        psql(run_pg.migration_sql(Path('migrations')),db='app_charts')
        subprocess.run(['node','tests/app-charts.test.mjs',str(sock),'app_charts'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.charts,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','keeper','reviewer','plain'];
  const H=await uiHarness('ch',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H,sha=b=>createHash('sha256').update(b).digest('hex');
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    for(const a of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RegisterRuleDefinition','PublishChartOfAccounts','ReviewAction'])await A.grant('keeper',a);
    await A.grant('reviewer','ReviewAction');
    const entity=randomUUID(),leaf=randomUUID();
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${entity},${A.T},1,now(),now(),'Synthetic bakery',NULL,'XTS','ACTIVE','le-ch','XX',now()-interval '600 days')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '600 days')`;

    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const send=(who,op,input,k=key(op))=>call(who,op,input,{idempotency_key:k});
    const done=async(who,op,input,k)=>{const r=await send(who,op,input,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op='charts',input={})=>{const r=await call(who,op,input);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.rows;};
    const row=async(who,kind,version,input={})=>{const rows=(await read(who,'charts',input)).filter(r=>r.kind===kind&&r.version_key===version);assert.equal(rows.length,1,kind+' '+JSON.stringify(rows));return rows[0];};
    const refused=async(who,op,input)=>{const before=await H.census(),r=await send(who,op,input);assert.notEqual(r.status,200,op);assert.deepEqual(H.delta(before,await H.census()),{},op+' wrote something');return r;};
    const at=ms=>new Date(Date.now()+ms).toISOString(),until=()=>at(3600000);

    const said=new Map();
    const paper=async(version,accounts,purpose='SYNTHETIC chart of accounts (NOT OPERATIONAL)')=>{
      const bytes=Buffer.from(JSON.stringify({schema_version:'b04.chart_of_accounts.r1',chart_key:version.replace(/\/\d+$/,''),scope_id:A.R,accounts})),hash=sha(bytes);
      const {intent_id}=await done('keeper','open_evidence_intent',{intent_kind:'RULE_DEFINITION',intent_key:key('chart'),target_key:'account_definition_ref',version_key:version,target_digest:hash,expires_at:until()});
      await done('keeper','register_rule_definition_evidence',{intent_id,quarantine_id:randomUUID(),expected_content_hash:hash,captured_at:at(-1000),
        source_description:purpose,content_base64:bytes.toString('base64')});
      const p=await row('keeper','PAPER',version);said.set(p.artifact_id,purpose);assert.deepEqual([p.state,p.digest,p.intent_id,p.mine],['READY',hash,intent_id,true]);return p;};
    const asks=(p,valid_until=until())=>({chart_key:p.chart_key,version_key:p.version_key,artifact_id:p.artifact_id,artifact_hash:p.digest,intent_id:p.intent_id,valid_until});
    // what the approver reads before the vote: which accounts are new here, and what each is for
    const adds=async(id,who='reviewer')=>{const r=await call(who,'review_subject',{request_id:id});assert.equal(r.status,200,JSON.stringify(r.body));return r.body.new_accounts?.map(n=>[n.account_code,n.account_kind,n.purpose])??null;};
    const card=async(who,id)=>(await read(who,'reviews')).find(r=>r.id===id);
    const decision=c=>({request_id:c.id,reason:'synthetic independent review',expected_request_version:Number(c.request_version),review_stage_key:c.stage_key,request_payload_hash:c.request_payload_hash,
      route_version_id:c.route_version_id,stage_assignment_id:c.stage_assignment_id});
    const registered=async(p,codes,fresh)=>{
      const ask=asks(p),k=key('ask');
      await refused('plain','request_chart_definition',ask);
      assert.notEqual((await refused('keeper','request_chart_definition',{...ask,artifact_hash:sha('another')})).status,200);
      const asked=await done('keeper','request_chart_definition',ask,k);assert.deepEqual(await done('keeper','request_chart_definition',ask,k),asked);
      const pending=await row('reviewer','REQUEST',p.version_key,{artifact_id:p.artifact_id});
      assert.deepEqual([pending.state,pending.mine,pending.approval_id,pending.accounts.map(a=>a.account_code)],['SUBMITTED',false,null,codes],'the reviewer sees each account before the vote');
      assert.equal((await row('reviewer','REQUEST',p.version_key)).accounts,null,'and only of the paper asked for');
      assert.deepEqual(await adds(pending.id),fresh);assert.deepEqual(await adds(pending.id,'keeper'),fresh);assert.equal((await call('plain','review_subject',{request_id:pending.id})).status,403);
      const c=await card('reviewer',pending.id);assert.ok(c,'it is in the queue of the reviewer');
      await refused('keeper','review_approve',decision(c));
      await done('reviewer','review_approve',decision(c));
      const approved=await row('keeper','REQUEST',p.version_key);assert.equal(approved.state,'APPROVED');assert.ok(approved.approval_id);
      const put={approval_id:approved.approval_id,effective_from:at(1200)};
      await refused('plain','register_chart_definition',put);await refused('reviewer','register_chart_definition',put);
      await done('keeper','register_chart_definition',put);await new Promise(r=>setTimeout(r,1400));
      const chart=await row('keeper','CHART',p.version_key,{artifact_id:p.artifact_id});assert.deepEqual([chart.state,chart.account_count],['CURRENT',codes.length]);
      // the words of the paper stand beside it exactly as they were written, in every row that has one
      assert.deepEqual([chart,pending,approved,p].map(r=>r.source_description),Array(4).fill(said.get(p.artifact_id)));
      assert.equal((await row('keeper','REQUEST',p.version_key)).approval_id,null,'its review is used');return chart;};
    const published=async(chart,codes,fresh)=>{
      const books=await read('keeper','b04_books'),e=books.find(r=>r.kind==='ENTITY'&&r.id===entity),offered=books.find(r=>r.kind==='CHART'&&r.id===chart.id);assert.ok(e&&offered,'the books offer the chart that was registered');
      const plan={entity_id:entity,revision:Number(e.revision),account_definition_ref:offered.id,effective_from:'2026-01-0'+(Number(e.revision)+1)};
      const {request_id}=await done('keeper','b04_request_chart_approval',{...plan,reason:'Synthetic: the accounts of the bakery',valid_until:until()});
      assert.deepEqual(await adds(request_id),fresh,'what the books of this company do not have yet');
      await done('reviewer','review_approve',decision(await card('reviewer',request_id)));
      const {review_id}=(await read('keeper','b04_books')).find(r=>r.kind==='APPROVAL'&&r.id===request_id);
      await done('keeper','b04_publish_chart_of_accounts',{...plan,review_id});
      assert.deepEqual((await admin`SELECT account_code c FROM fin.account WHERE tenant_id=${A.T} AND entity_id=${entity} ORDER BY 1`).map(r=>r.c),codes);};

    // 1. a workspace with nothing: no chart, and no next version of one
    assert.equal((await read('keeper')).length,0);
    const a=(account_code,account_kind,parent_code=null)=>({account_code,account_kind,currency:null,parent_code});
    const first=await registered(await paper('bakery/1',[a('1000','ASSET'),a('4000','INCOME')],'কাল্পনিক: টাকা আর বিক্রি'),['1000','4000'],[['1000','ASSET','কাল্পনিক: টাকা আর বিক্রি'],['4000','INCOME','কাল্পনিক: টাকা আর বিক্রি']]);
    await published(first,['1000','4000'],[['1000','ASSET','কাল্পনিক: টাকা আর বিক্রি'],['4000','INCOME','কাল্পনিক: টাকা আর বিক্রি']]);

    // 2. the next version starts from what the read says: its number, and the accounts of the last one
    const next=(await read('keeper')).find(r=>r.kind==='NEXT');assert.deepEqual([next.chart_key,next.version_key,next.source_description],['bakery','bakery/2',null]);
    const second=await registered(await paper(next.version_key,[...first.accounts,a('5500','EXPENSE')],'  কাল্পনিক: দোকানের ভাড়া  '),['1000','4000','5500'],[['5500','EXPENSE','কাল্পনিক: দোকানের ভাড়া']]);
    await published(second,['1000','4000','5500'],[['5500','EXPENSE','কাল্পনিক: দোকানের ভাড়া']]);

    // 3. an approval that stood too long: said by the read, refused by the command. FIXTURE: the vote is moved into the past, by as long as an approval on the default route stands
    const third=await paper('bakery/3',[...second.accounts,a('5600','EXPENSE')]);
    await done('keeper','request_chart_definition',asks(third));
    const late=await row('keeper','REQUEST','bakery/3');await done('reviewer','review_approve',decision(await card('reviewer',late.id)));
    const {approval_id}=await row('keeper','REQUEST','bakery/3');assert.ok(approval_id);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`UPDATE pol.review_decision d SET reviewed_at=d.reviewed_at-(o.parameters->>'expiry_minutes')::int*interval '1 minute' FROM pol.default_approval_route o WHERE o.tenant_id=d.tenant_id AND d.tenant_id=${A.T} AND d.request_id=${late.id}`;});
    const over=await row('keeper','REQUEST','bakery/3');assert.deepEqual([over.state,over.approval_id],['ASK_AGAIN',null]);
    await refused('keeper','register_chart_definition',{approval_id,effective_from:at(1200)});
    // asked again for the same paper, and it goes on
    await done('keeper','request_chart_definition',asks(third));
    assert.deepEqual((await read('keeper')).filter(r=>r.kind==='REQUEST'&&r.version_key==='bakery/3').map(r=>r.state).sort(),['ASK_AGAIN','SUBMITTED']);

    // a company that takes several versions at once reads of every account what its own paper said; another request says nothing about accounts
    {
      const again=(await read('keeper')).find(r=>r.kind==='REQUEST'&&r.version_key==='bakery/3'&&r.state==='SUBMITTED');await done('reviewer','review_approve',decision(await card('reviewer',again.id)));
      await done('keeper','register_chart_definition',{approval_id:(await read('keeper')).find(r=>r.id===again.id).approval_id,effective_from:at(1200)});await new Promise(r=>setTimeout(r,1400));
      const more=[...second.accounts,a('5600','EXPENSE'),a('5700','EXPENSE'),a('1100','ASSET')],fourth=await registered(await paper('bakery/4',more,'কাল্পনিক: বিদ্যুৎ, আর নতুন ড্রয়ার'),more.map(x=>x.account_code),
        [['5700','EXPENSE','কাল্পনিক: বিদ্যুৎ, আর নতুন ড্রয়ার'],['1100','ASSET','কাল্পনিক: বিদ্যুৎ, আর নতুন ড্রয়ার']]);
      await published(fourth,more.map(x=>x.account_code).sort(),[['5600','EXPENSE','SYNTHETIC chart of accounts (NOT OPERATIONAL)'],['5700','EXPENSE','কাল্পনিক: বিদ্যুৎ, আর নতুন ড্রয়ার'],['1100','ASSET','কাল্পনিক: বিদ্যুৎ, আর নতুন ড্রয়ার']]);
      const other=await admin`SELECT id FROM pol.action_request WHERE tenant_id=${A.T} AND (action_key NOT IN ('RegisterRuleDefinition','PublishChartOfAccounts') OR (action_key='RegisterRuleDefinition' AND payload->>'family_key'<>'account_definition_ref')) LIMIT 1`;
      if(other.length)assert.equal(await adds(other[0].id),null);
    }

    // 4. who does not see it, and what is no question
    for(const who of ['plain','outsider'])for(const input of [{},{artifact_id:third.artifact_id}])assert.equal((await call(who,'charts',input)).status,403,who);
    assert.equal((await call('keeper','charts',{artifact_id:'bakery'})).status,400);
    process.stdout.write(JSON.stringify({charts:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
