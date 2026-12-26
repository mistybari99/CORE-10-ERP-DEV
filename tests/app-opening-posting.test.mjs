// C-22 ApproveOpening on the Opening screen B12 (#171, #419; Center H-21.27, D-05). Throwaway synthetic database only; the restricted application
// login. End to end through the production route: a batch is staged (StageOpeningR1, 106), its plan is read, the approval is asked for the
// server's own amount and digest, two independent reviewers decide on the Reviews read, a holder posts it, and the stock and ledger show it.
// Checked here:
//   * the plan names every row as the command posts it; the rule and the row that refuse a batch; POSTED afterwards;
//   * the request carries no amount: the server computes it; an approval for one batch does not post another;
//   * maker-checker: the stager cannot post, the requester cannot review, one reviewer is not enough;
//   * a retry with the same key replays, a second posting is refused, a refusal writes nothing;
//   * the plan is read by the Owner, a holder of ApproveOpening and a reviewer; a member without either and an outsider are refused, and a
//     batch of another tenant is unknown; without the live synthetic marker the plan, the request and the posting are HELD.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2) {
  test('The opening commands are listed only when the plan read is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    const ops=['request_opening_approval','approve_opening'];
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const [deployed,live] of [[['status','openings',...ops],false],[['status','openings','opening_plan',...ops],true]]){
      const probe=async()=>new Set(deployed);
      const handle=createWorkspaceConsoleRoute({visibility,built:probe,released:probe});
      const {body}=await handle({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of ops)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.openings.ops,live?ops:[]);
    }
  });
  test('An opening batch is planned, approved by two reviewers and posted once, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-opening-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_opening')
        psql(run_pg.migration_sql(Path('migrations')),db='app_opening')
        subprocess.run(['node','tests/app-opening-posting.test.mjs',str(sock),'app_opening'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.opening,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff','stager','boss',...ROUTE_MEMBERS];
  const H=await uiHarness('op',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['ApproveOpening']);
    const entity=await fixture.entity();
    const now=()=>new Date().toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const send=(who,op,input,k=key(op))=>call(who,op,input,{idempotency_key:k});
    const done=async(who,op,input,k)=>{const r=await send(who,op,input,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};

    // ---- fixtures: one business of the entity, its site, location, item, profile, accounts, open period and valuation method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const business=randomUUID(),businessScope=randomUUID(),leaf=randomUUID(),profile=randomUUID();
    await admin.begin(async tx=>{
      await tx`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-opening',
        ${tx.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
          parameters:{profile_key:'synthetic-opening',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
        VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-opening')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${businessScope},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z',NULL)`;
    });
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem'])await A.grant('owner',action);
    const site=(await done('owner','create_site',{business_id:business,site_name:'Synthetic ONE',site_kind:'SHOP',site_code:'ONE',effective_from:now()})).site_id;
    await done('owner','configure_location',{site_id:site,location_code:'SHELF-1',location_kind:'STORE',effective_from:now()});
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const items={};
    for(const name of ['Synthetic flour','Synthetic sugar']){
      const {item_id}=await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:kg});
      items[name]={id:item_id,code:(await admin`SELECT item_code c FROM mdm.item WHERE id=${item_id}`)[0].c};
    }
    const [{n}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'129') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
    await grantAt('owner','SetBusinessItemProfile',businessScope);
    for(const {id} of Object.values(items))
      await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id:id,expected_revision:0,
        effective_from:new Date(Date.now()+300).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
        accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);
    await fixture.period(entity,'2020-01-01','2035-12-31');
    for(const [code,kind] of [['1300','ASSET'],['3900','EQUITY']])await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text)`;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    for(const action of ['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'])await grantAt('stager',action,leaf);
    for(const who of ['stager','boss'])await A.grant(who,'ApproveOpening');
    await A.grant('boss','ReviewAction');
    await grantAt('staff','ApproveOpening',leaf);  // below the root: not where a MONETARY action lives
    await B.grant('outsider','ApproveOpening');     // a holder in the other tenant
    await new Promise(resolve=>setTimeout(resolve,1200));     // the profiles are in force before the opening date

    // ---- one opening sheet, staged by its own commands (106)
    const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
      ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']];
    const line=(item,qty,value,place='SHELF-1')=>['ONE',place,items[item].code,'kg',qty,value,'1300','3900'];
    const stage=async rows=>{
      const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock (NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),rows});
      const hash=createHash('sha256').update(body).digest('hex'),as=fn=>H.as('stager',fn).then(r=>r[0]),past=()=>new Date(Date.now()-200).toISOString();
      const intent=await as(tx=>tx`SELECT * FROM api.open_evidence_intent(${S('stager')},${A.T}::uuid,${tx.json({scope_id:leaf,intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),
        target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:new Date(Date.now()+3600000).toISOString()})}::jsonb,${key('intent')})`);
      const art=await as(tx=>tx`SELECT * FROM api.register_evidence_artifact(${S('stager')},${A.T}::uuid,${tx.json({scope_id:leaf,kind:'OPENING_SOURCE_DOCUMENT',subject_kind:'OPENING_IMPORT_INTENT',
        subject_id:intent.intent_id,quarantined_object_ref:`${A.T}/${randomUUID()}`,expected_content_hash:hash,captured_at:past(),source_description:'SYNTHETIC opening stock document (NOT OPERATIONAL)',
        content_base64:Buffer.from(body).toString('base64')})}::jsonb,${key('art')})`);
      return (await as(tx=>tx`SELECT * FROM api.stage_opening(${S('stager')},${A.T}::uuid,${tx.json({as_of:past(),artifact_id:art.artifact_id,source_hash:hash,
        row_mapping:{template_version_id:randomUUID(),header_row:1,source_timezone:'Asia/Dhaka',mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true})),
          blank_policy:'REJECT_REQUIRED_BLANK'}})},${key('stage')})`)).batch_id;
    };
    const batch=await stage([line('Synthetic flour','100','5000'),line('Synthetic sugar','2.5','250.75')]);
    const wrong=await stage([line('Synthetic flour','1','50'),line('Synthetic sugar','1','50','NOWHERE')]);
    const twin=await stage([line('Synthetic flour','100','5000'),line('Synthetic sugar','2.5','250.75')]);
    const plan=async(who,batch_id,extra)=>{const r=await call(who,'opening_plan',{batch_id},extra);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
    const until=()=>new Date(Date.now()+3600000).toISOString();

    // ---- the plan
    const before=await H.census();
    // the list: every member sees the batches; the money only whoever may read a plan, and the person who staged it
    const listed=async(who,of=batch)=>{const r=await call(who,'openings',{});assert.equal(r.status,200,JSON.stringify(r.body));
      assert.deepEqual(r.body.rows.map(x=>x.id),[twin,wrong,batch],'newest first');const x=r.body.rows.find(x=>x.id===of);return [x.row_count,x.total,x.currency,x.posted_at];};
    const full=[2,'5250.75','XTS',null],bare=[2,null,null,null];
    for(const who of ['maker','boss','rev1','stager'])assert.deepEqual(await listed(who),full,who);
    assert.deepEqual(await listed('maker',wrong),[2,'100','XTS',null],'a list that cannot be posted yet still has a total');
    for(const who of ['staff','owner'])assert.deepEqual(await listed(who),bare,who);
    const aside=(sql,...v)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql,v);});
    const theirs="WHERE membership_id=$1 AND action_key='ApproveOpening'";
    await aside('UPDATE iam.authority_grant SET revoked_at=clock_timestamp() '+theirs,A.m.stager);
    assert.deepEqual(await listed('stager'),full,'who staged it knows what it is worth');
    await aside('UPDATE iam.authority_grant SET revoked_at=NULL '+theirs,A.m.stager);
    const gap=(from,to)=>aside('UPDATE mdm.import_row SET typed_facts=replace(typed_facts::text,$1,$2)::jsonb WHERE batch_id=$3 AND row_key=$4',from,to,twin,'row:1');
    await gap('stock.value','stock.worth');assert.deepEqual(await listed('maker',twin),bare,'a sum that leaves rows out is never shown');await gap('stock.worth','stock.value');
    assert.deepEqual(await listed('maker',twin),full);
    assert.equal((await call('outsider','openings',{})).status,403);
    for(const [who,scope] of [['outsider',A.R],['maker',leaf]])await assert.rejects(()=>H.as(who,tx=>tx`SELECT * FROM api.ui_openings(${S(who)},${A.T}::uuid,${scope}::uuid)`),{code:'42501'},who);
    const ready=await plan('maker',batch);
    assert.deepEqual([ready.state,ready.total,ready.currency,ready.staged_by_me,ready.approval,ready.entity_label],['READY','5250.75','XTS',false,null,'Synthetic Trading Ltd']);
    const row={business_label:'Synthetic bakery',site_label:'Synthetic ONE',location_code:'SHELF-1',unit:'kg',inventory_account:'1300',offset_account:'3900',inventory_account_names:null,offset_account_names:null};
    assert.deepEqual(ready.rows,[{...row,row_key:'row:1',item_label:'Synthetic flour',quantity:'100',value:'5000'},{...row,row_key:'row:2',item_label:'Synthetic sugar',quantity:'2.5',value:'250.75'}]);
    const bad=await plan('maker',wrong);
    assert.deepEqual([bad.state,bad.reason,bad.row_key,bad.rows],['NOT_READY','opening_location_unknown','row:2',[]]);
    assert.deepEqual((await plan('boss',batch)).rows,ready.rows);
    assert.deepEqual((await plan('rev1',batch)).rows,ready.rows);
    assert.equal((await plan('stager',batch)).staged_by_me,true);
    assert.deepEqual((await plan('maker',batch,{scope_id:businessScope})).rows,ready.rows);      // the Owner, at any place of the tenant
    for(const who of ['staff','owner','outsider'])assert.equal((await call(who,'opening_plan',{batch_id:batch})).status,403,who);
    for(const who of ['boss','staff'])assert.equal((await call(who,'opening_plan',{batch_id:batch},{scope_id:leaf})).status,403,who);   // only at the tenant root
    await refused(call('maker','opening_plan',{batch_id:randomUUID()}),422,'opening_batch_unknown');
    await refused(call('outsider','opening_plan',{batch_id:batch},{tenant_id:B.T,scope_id:B.R}),422,'opening_batch_unknown');
    assert.equal((await call('maker','opening_plan',{})).status,400);

    // ---- asking: the caller names the batch only; a batch that cannot be posted is not asked for
    for(const extra of [{amount:'1'},{effect_digest:'0'.repeat(64)}])assert.equal((await send('boss','request_opening_approval',{batch_id:batch,valid_until:until(),...extra})).status,400);
    await refused(send('boss','request_opening_approval',{batch_id:wrong,valid_until:until()}),422,'opening_location_unknown');
    for(const who of ['staff','rev1'])assert.equal((await send(who,'request_opening_approval',{batch_id:batch,valid_until:until()})).status,403,who);
    assert.deepEqual(H.delta(before,await H.census()),{});
    const ask=await done('boss','request_opening_approval',{batch_id:batch,valid_until:until()});
    assert.deepEqual([ask.amount,ask.currency,ask.action_key,ask.state],['5250.75','XTS','ApproveOpening','SUBMITTED']);
    const asked=await plan('boss',batch);
    assert.deepEqual([asked.approval.request_id,asked.approval.mine,asked.approval.review_id],[ask.approval_request_id,true,null]);
    assert.equal((await plan('maker',twin)).approval,null,'a batch with the same rows is another plan');

    // ---- two independent reviewers, on the Reviews read
    const fill=r=>({request_id:r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
    route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id});
    const review=async (who,seenBy=who)=>{const r=(await call(seenBy,'reviews',{})).body.rows.find(x=>x.id===ask.approval_request_id||x.request_id===ask.approval_request_id);assert.ok(r,who);
      return send(who,'review_approve',{...fill(r),reason:'Synthetic: checked and agreed'});};
    assert.ok(!(await call('boss','reviews',{})).body.rows.some(r=>r.id===ask.approval_request_id&&r.can_review!==false),'not offered to the requester');
    const own=await review('boss','rev1');
    assert.ok([403,409,422].includes(own.status),'the requester cannot review: '+JSON.stringify(own.body));
    assert.equal((await review('rev1')).status,200);
    const half=await plan('boss',batch);
    assert.equal(half.approval.review_id,null,'one of two is not an approval');
    const [{id:first}]=await admin`SELECT id FROM pol.review_decision WHERE request_id=${ask.approval_request_id} AND decision='APPROVE'`;
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement'])assert.equal(d[t],undefined,t);};
    await quiet(async()=>assert.notEqual((await send('boss','approve_opening',{batch_id:batch,review_receipt_id:first})).status,200));
    assert.equal((await review('rev2')).status,200);
    const {approval}=await plan('boss',batch);
    assert.equal(approval.state,'APPROVED');
    assert.match(approval.review_id,/^[0-9a-f-]{36}$/);

    // ---- posting
    const input={batch_id:batch,review_receipt_id:approval.review_id};
    await quiet(async()=>{
      await refused(send('stager','approve_opening',input),422,'opening_stager_cannot_approve');
      assert.equal((await send('staff','approve_opening',input)).status,403);
      assert.equal((await send('rev1','approve_opening',input)).status,403);
      await refused(send('boss','approve_opening',{...input,review_receipt_id:randomUUID()}),422,'opening_review_invalid');
      assert.notEqual((await send('boss','approve_opening',{...input,batch_id:twin})).status,200,'an approval is for one batch');
    });
    const k=key('post'),posted=await done('boss','approve_opening',input,k);
    assert.deepEqual([posted.state,posted.movement_ids.length,posted.journal_ids.length],['POSTED',2,2]);
    assert.ok(Math.abs(Date.now()-new Date((await listed('staff'))[3]))<60000);assert.deepEqual((await listed('maker')).slice(0,3),full.slice(0,3),'in the books: the same total');
    assert.deepEqual([await listed('maker',twin),(await listed('staff')).slice(0,3)],[full,bare.slice(0,3)],'only the one that was posted');
    const again=await send('boss','approve_opening',input,k);
    assert.deepEqual([again.status,again.body.status,again.body.receipt.movement_ids],[200,'REPLAYED',posted.movement_ids]);
    await refused(send('boss','approve_opening',input),409,'opening_batch_already_posted');
    await refused(send('boss','request_opening_approval',{batch_id:batch,valid_until:until()}),409,'opening_batch_already_posted');
    const after=await plan('maker',batch);
    assert.deepEqual([after.state,after.rows,Date.parse(after.posted_at)>0],['POSTED',[],true]);

    // ---- what the screens show then: the stock, its value and the ledger
    const value=(await call('maker','stock_valuation',{business_id:business})).body;
    assert.deepEqual(value.rows.map(r=>[r.site_label,r.item_label,r.quantity,r.value,r.currency]),[
      ['Synthetic ONE','Synthetic flour','100','5000.00000000','XTS'],['Synthetic ONE','Synthetic sugar','2.5','250.75000000','XTS']]);
    const [{d,c}]=await admin`SELECT sum(debit_base)::text d,sum(credit_base)::text c FROM fin.journal_line WHERE tenant_id=${A.T}`;
    assert.equal(d,c);
    assert.equal(Number(d),5250.75);

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{
      await refused(call('maker','opening_plan',{batch_id:twin}),409,'SYNTHETIC_CONTEXT_REQUIRED');
      assert.equal((await call('staff','opening_plan',{batch_id:twin})).status,403);
      for(const [op,x] of [['request_opening_approval',{batch_id:twin,valid_until:until()}],['approve_opening',{...input,batch_id:twin}]])
        assert.notEqual((await send('boss',op,x)).status,200,op);
      await assert.rejects(()=>H.as('boss',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('boss')},${A.T}::uuid,${A.R}::uuid,'ApproveOpening',${tx.json({batch_id:twin})})`),/OPENING_POSTING_HELD/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({opening:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
