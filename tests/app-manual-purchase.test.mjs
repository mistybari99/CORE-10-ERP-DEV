// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness,uuid} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute record_purchase_request_synthetic',async()=>{
    const writerOnly=async()=>new Set(['record_purchase_request_synthetic']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.record_purchase_request_synthetic,undefined);
      assert.equal((await post('record_purchase_request_synthetic')).body.reason,'NOT_RELEASED');
    }
  });
  test('A direct BUILT submission needs both reads, even when the picker alone is deployed',async()=>{
    const tenant_id='10000000-0000-4000-8000-000000000001',scope_id='10000000-0000-4000-8000-000000000002';
    const writer='record_purchase_request_synthetic';
    for(const read of ['purchase_requests','manual_purchase_options']){
      const route=createWorkspaceConsoleRoute({visibility:'BUILT',builtFor:async()=>new Set([writer]),
        built:async()=>new Set([writer,read])});
      const send=op=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:{tenant_id,scope_id}});
      assert.equal((await send('catalog')).body.ops[writer],undefined);
      assert.equal((await send(writer)).body.reason,'NOT_RELEASED');
    }
  });
  test('Manual request, replay, exact quantities and scoped purchase selector',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-purchase-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_purchase')
        psql(run_pg.migration_sql(Path('migrations')),db='app_purchase')
        subprocess.run(['node','tests/app-manual-purchase.test.mjs',str(sock),'app_purchase'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.purchase,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff','buyer'];
  const H=await uiHarness('purread',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();

    const {business,PROFILE}=await H.profileCatalog(A,'manual');
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    await A.grant('owner','CreateSite');
    async function site(code,business_id=business) {
      const r=await call('owner','create_site',{business_id,site_name:'Synthetic '+code,site_kind:'SHOP',
        site_code:code,effective_from:new Date().toISOString()},{idempotency_key:key(code)});
      assert.equal(r.status,200,JSON.stringify(r.body));
      return r.body.receipt.site_id;
    }
    const site_id=await site('ZZZ'),other=await site('TWO');
    await A.grant('owner','GrantAuthority');
    await A.grant('owner','RegisterItem');
    const [{id:place_id}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${site_id} AND scope_kind='SITE'`;
    const grant=await call('owner','grant_authority_below_root',{subject_id:H.P.buyer,place_id,
      action_key:'RecordPurchaseRequestSynthetic',effect:'ALLOW',delegable:false,
      valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
      {idempotency_key:key('grant')});
    assert.equal(grant.status,200,JSON.stringify(grant.body));
    const [{id:uom_id}]=await admin`SELECT api._publish_synthetic_unit(${A.T},'kg','WEIGHT',3) id`;
    const item=await call('owner','register_item',{item_name:'Synthetic flour',item_kind:'GOODS',base_uom_id:uom_id},
      {idempotency_key:key('item')});
    assert.equal(item.status,200,JSON.stringify(item.body));
    const catalog=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('buyer'),
      body:{tenant_id:A.T,scope_id:A.R}});
    assert.equal(catalog.status,200,JSON.stringify(catalog.body));
    assert.ok(catalog.body.screens.b04_purchase.ops.includes('record_purchase_request_synthetic'));
    assert.equal(opState(catalog.body,'record_purchase_request_synthetic'),'LIVE');
    assert.equal((await call('buyer','manual_purchase_options',{site_id})).status,400);
    const picker=await call('buyer','manual_purchase_options',{});
    assert.equal(picker.status,200,JSON.stringify(picker.body));
    const places=picker.body.rows.filter(r=>r.kind==='SITE');
    assert.equal(places.length,1);
    assert.equal(places[0].site_id,site_id);
    assert.equal(places[0].can_request,true);
    assert.equal(picker.body.page,0);
    assert.equal(picker.body.next_page,null);
    for(const page of [-1,0.1,'1',2147483648]){
      assert.equal((await call('buyer','manual_purchase_options',{page})).status,400);
    }
    const goods=picker.body.rows.find(r=>r.kind==='ITEM');
    assert.equal(goods.item_label,'Synthetic flour');
    const line={line_no:1,item_id:goods.item_id,uom_id:goods.uom_id,description:'Synthetic flour',qty:'12.125'};
    const input={site_id:places[0].site_id,entity_id:places[0].entity_id,needed_at:new Date(Date.now()+3600000).toISOString(),reason:'ক'.repeat(4000),lines:[line]};
    const write='record_purchase_request_synthetic',read='purchase_requests';
    const id={idempotency_key:key('request')};
    assert.equal((await call('staff','manual_purchase_options',{})).status,403);
    assert.equal((await call('buyer',write,{...input,needed_at:'2030-01-01T00:00Z'},id)).status,400);
    assert.equal((await call('staff',write,input,id)).status,403);
    assert.equal((await call('buyer',write,{...input,lines:[{...line,qty:12.125}]},id)).status,400);
    assert.equal((await call('buyer',write,{...input,demand_ref:site_id},id)).status,400);
    const built=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'BUILT'}));
    const submit=async(scope_id,request=input)=>built({method:'POST',path:'/api/v1/workspace/'+write,
      authorization:await bearer('buyer'),body:{tenant_id:A.T,scope_id,input:request,...id}});
    const [{id:sibling}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${other} AND scope_kind='SITE'`;
    assert.equal((await submit(A.R,{...input,reason:input.reason+'ক'})).status,400);
    assert.equal((await submit(A.R,{...input,reason:' '})).status,400);
    assert.equal((await submit(A.R,{...input,supplier_id:B.T})).status,400);
    assert.equal((await submit(A.R,{...input,lines:[{...line,item_id:B.T}]})).status,422);
    assert.equal((await submit(A.R,{...input,lines:[{...line,uom_id:B.T}]})).status,422);
    assert.equal((await submit(sibling)).status,403);
    assert.equal((await submit(A.R,{...input,site_id:other})).status,403);
    assert.equal((await submit(A.R,{...input,entity_id:B.T})).status,403);
    assert.equal((await submit(A.R,{...input,lines:[{...line,qty:'1.0001'}]})).status,422);
    const pair=await Promise.all([submit(A.R),submit(place_id)]);
    assert.deepEqual(pair.map(r=>r.body.status).sort(),['COMMITTED','REPLAYED'],JSON.stringify(pair));
    const response=pair.find(r=>r.body.status==='COMMITTED');
    assert.equal(pair[0].body.receipt.purchase_request_id,pair[1].body.receipt.purchase_request_id);
    for(const field of ['manual_demand_id','command_receipt_id','audit_seq']){
      assert.ok(pair[0].body.receipt[field]);
      assert.equal(pair[0].body.receipt[field],pair[1].body.receipt[field]);
    }
    assert.equal((await submit(A.R,{...input,reason:'different'})).status,409);
    assert.equal(response.body.status,'COMMITTED',JSON.stringify(response.body));
    assert.equal((await call('buyer',write,input,id)).body.status,'REPLAYED');
    const mixed={...input,entity_id:input.entity_id.toUpperCase(),site_id:site_id.toUpperCase(),
      lines:[{...line,item_id:line.item_id.toUpperCase(),uom_id:line.uom_id.toUpperCase()}]};
    assert.equal((await call('buyer',write,mixed,id)).body.status,'REPLAYED');
    const [{n}]=await admin`SELECT count(*)::int n FROM pur.purchase_request_line WHERE tenant_id=${A.T}`;
    assert.equal(n,1);
    for(const actor of ['maker','buyer']){
      const r=await call(actor,read,{site_id});
      assert.equal(r.status,200,JSON.stringify(r.body));
      assert.equal(r.body.complete,true);
      assert.ok(Number.isFinite(Date.parse(r.body.as_of)));
      assert.equal(r.body.rows.length,1);
      const [row]=r.body.rows;
      assert.equal(row.purchase_request_id,response.body.receipt.purchase_request_id);
      assert.equal(row.site_id,site_id);
      assert.equal(row.state,'REQUESTED');
      assert.equal(row.lines[0].quantity,'12.125000000000');
      assert.equal(row.lines[0].item_label,'Synthetic flour');
    }
    assert.equal((await call('buyer',read,{site_id:other})).status,403);
    assert.equal((await call('staff',read,{site_id})).status,403);
    assert.equal((await call('outsider',read,{site_id})).status,403);
    assert.equal((await call('maker',read,{site_id},{tenant_id:B.T,scope_id:B.R})).status,403);
    // The candidate list is not an access decision. A grant to a different
    // member, an ancestor-only ALLOW, or a historical row cannot open a site.
    await A.grant('staff','RecordPurchaseRequestSynthetic');
    await A.grant('owner','RevokeAuthority');
    const staffOptions=()=>call('staff','manual_purchase_options',{});
    assert.equal((await staffOptions()).status,403);
    const temporary=await call('owner','grant_authority_below_root',{subject_id:H.P.staff,place_id:sibling,
      action_key:'RecordPurchaseRequestSynthetic',effect:'ALLOW',delegable:false,
      valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
      {idempotency_key:key('temporary')});
    assert.equal(temporary.body.status,'COMMITTED',JSON.stringify(temporary.body));
    const staffList=await staffOptions();
    assert.equal(staffList.status,200);
    assert.deepEqual(staffList.body.rows.filter(x=>x.kind==='SITE').map(x=>x.site_id),[other]);
    assert.equal((await call('staff',read,{site_id})).status,403);
    const revoke=await call('owner','revoke_authority',{grant_id:temporary.body.receipt.grant_id,
      reason:'Synthetic assignment ended'},{idempotency_key:key('end')});
    assert.equal(revoke.body.status,'COMMITTED',JSON.stringify(revoke.body));
    assert.equal((await staffOptions()).status,403);
    assert.equal((await call('staff',read,{site_id:other})).status,403);
    assert.equal((await call('buyer','manual_purchase_options',{})).status,200);
    // Two businesses share the same tenant and legal entity. Reuse the
    // catalog fixture shape, and create every site via the native command.
    const paint=uuid(),paintScope=uuid(),entity=input.entity_id;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
        VALUES (${paint},${A.T},1,now(),now(),'Synthetic paint',${PROFILE.basic},'ACTIVE','setup-paint')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
        VALUES (${uuid()},${A.T},1,now(),now(),${paint},${entity},${A.vf},NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to)
        VALUES (${paintScope},${A.T},'BUSINESS',${entity},${paint},${A.vf},NULL)`;
    });
    const paintSite=await site('Z3',paint);
    const byBusiness=(who,business_id,extra={})=>call(who,'manual_purchase_options',{business_id},extra);
    assert.equal((await byBusiness('buyer',paint)).status,403);
    assert.equal((await byBusiness('maker',business,{scope_id:paintScope})).status,403);
    assert.equal((await byBusiness('maker',B.T)).status,403);
    assert.equal((await byBusiness('maker','invalid')).status,400);
    assert.equal((await submit(A.R,{...input,business_id:paint})).status,403);
    assert.equal((await submit(A.R,{...input,business_id:business.toUpperCase()})).body.status,'REPLAYED');
    assert.equal((await call('maker',read,{business_id:paint,site_id})).status,403);
    const scoped=await call('buyer',read,{business_id:business,site_id});
    assert.equal(scoped.status,200);
    assert.equal(scoped.body.rows[0].purchase_request_id,response.body.receipt.purchase_request_id);
    // The lookahead row signals truncation only. Site and item limits are independent.
    async function options(who,sites,items,complete){
      const r=await call(who,'manual_purchase_options',{});
      assert.equal(r.status,200);
      assert.equal(r.body.complete,complete);
      const places=r.body.rows.filter(row=>row.kind==='SITE');
      const goods=r.body.rows.filter(row=>row.kind==='ITEM');
      assert.equal(places.length,sites);
      assert.equal(goods.length,items);
      assert.equal(new Set(goods.map(row=>row.item_id)).size,items);
      assert.equal(new Set(places.map(row=>row.site_id)).size,sites);
      if(who==='buyer')assert.deepEqual(places.map(x=>x.site_id),[site_id]);
      return r.body.rows;
    }
    for(let count=2;count<=201;count++){
      if(count>3)await site('Z'+count);
      if(count===201)await options('buyer',1,200,true);
      const item=await call('owner','register_item',{item_name:'Z goods '+count,item_kind:'GOODS',base_uom_id:uom_id},
        {idempotency_key:key('goods')});
      assert.equal(item.status,200,JSON.stringify(item.body));
      if(count===199||count===200)await options('maker',count,count,true);
    }
    const first=await options('maker',200,200,false);
    assert.deepEqual(await options('maker',200,200,false),first);
    await options('buyer',1,200,false);
    // The selected SITE is the last of 201 at root. Filtering must precede
    // paging and must not turn a caller-supplied SITE into an authorization.
    const scopedOptions=(scope_id,page=0)=>call('buyer','manual_purchase_options',{page},{scope_id});
    const atSite=await scopedOptions(place_id);
    assert.equal(atSite.status,200);
    assert.deepEqual(atSite.body.rows.filter(x=>x.kind==='SITE'),places);
    assert.equal(atSite.body.next_page,1);
    assert.deepEqual((await scopedOptions(place_id,1)).body.rows.map(x=>x.kind),['ITEM']);
    assert.equal((await scopedOptions(sibling)).status,403);
    assert.equal((await scopedOptions(B.R)).status,403);
    // Narrow before the site cap. Tenant goods page separately.
    const paintOptions=await byBusiness('maker',paint);
    assert.equal(paintOptions.status,200);
    assert.deepEqual(paintOptions.body.rows.filter(x=>x.kind==='SITE').map(x=>x.site_id),[paintSite]);
    const shopOptions=await byBusiness('maker',business);
    assert.equal(shopOptions.status,200);
    const shops=shopOptions.body.rows.filter(x=>x.kind==='SITE');
    assert.equal(shops.length,200);
    assert.ok(shops.every(x=>x.business_id===business));
    assert.ok(shops.some(x=>x.site_id===site_id));
    assert.equal(shopOptions.body.next_page,1);
    const goodsTail=await call('maker','manual_purchase_options',{business_id:business,page:1});
    assert.deepEqual(goodsTail.body.rows.map(x=>x.kind),['ITEM']);
    const buyerTail=await call('buyer','manual_purchase_options',{page:1});
    assert.equal(buyerTail.status,200);
    assert.deepEqual(buyerTail.body.rows.map(r=>r.kind),['ITEM']);
    assert.equal(buyerTail.body.next_page,null);
    // Suspend real signed calls after their selector transactions have closed.
    // One would create demand and one would replay the buyer's existing receipt.
    // Neither may rely on the selector's earlier authorization after a new DENY.
    const resume=Promise.withResolvers();
    const arrivals=[];
    const attempts=[];
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const live=createWorkspaceConsole(w,verify,{visibility});
      const ready=Promise.withResolvers();
      const handle=createWorkspaceConsoleRoute({...live,command:async(...args)=>{
        ready.resolve(args[0]);
        await resume.promise;
        return live.command(...args);
      }});
      const attempt=handle({method:'POST',path:'/api/v1/workspace/'+write,
        authorization:await bearer('buyer'),body:{tenant_id:A.T,scope_id:place_id,
          input:{...input,business_id:business},
          idempotency_key:visibility==='BUILT'?key('fresh'):id.idempotency_key}});
      // If a preflight fails, fail the test rather than wait for a command
      // callback that will never be reached.
      arrivals.push(Promise.race([ready.promise,attempt]));
      attempts.push(attempt);
    }
    let beforeDispatch;
    try{
      assert.deepEqual(await Promise.all(arrivals),[write,write]);
      await A.grant('buyer','RecordPurchaseRequestSynthetic',{effect:'DENY',from:new Date(Date.now()-1000)});
      beforeDispatch=await H.census();
    }finally{
      resume.resolve();
    }
    for(const denied of await Promise.all(attempts)){
      assert.equal(denied.status,403);
      assert.equal(denied.body.code,'not_authorized');
      assert.equal(denied.body.receipt,undefined);
      assert.deepEqual(denied.body.effect_refs,[]);
    }
    assert.deepEqual(H.delta(beforeDispatch,await H.census()),{});
    assert.equal((await scopedOptions(place_id)).status,403);
    assert.equal((await submit(A.R)).status,403);
    assert.equal((await call('buyer',read,{site_id})).status,403);
    const [{requests,audit}]=await admin`SELECT (SELECT count(*)::int FROM pur.purchase_request WHERE tenant_id=${A.T}) requests,
      (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T} AND action_key='RecordPurchaseRequestSynthetic') audit`;
    assert.deepEqual([requests,audit],[1,1]);
    // Root Owner visibility includes every site. The write still needs a site grant.
    // Start at the exact leaf, then retry from root where the target is off-page.
    assert.ok(!first.some(row=>row.site_id===site_id));
    const next=async(who,page)=>{
      const res=await call(who,'manual_purchase_options',{page});
      assert.equal(res.status,200);
      assert.equal(res.body.page,page);
      return res.body;
    };
    const rootFirst=await next('maker',0);
    assert.equal(rootFirst.next_page,1);
    const second=await next('maker',rootFirst.next_page);
    assert.equal(second.next_page,null);
    assert.equal(second.complete,false);
    assert.deepEqual(second.rows.map(r=>r.kind),['SITE','ITEM']);
    assert.equal(second.rows[0].site_id,site_id);
    assert.equal(second.rows[0].can_request,false);
    assert.ok(!first.some(r=>r.item_id===second.rows[1].item_id));
    assert.equal((await call('maker',write,input,{idempotency_key:key('no-grant')})).status,403);
    assert.equal((await call('buyer','manual_purchase_options',{page:1})).status,403);
    const permission=await call('owner','grant_authority_below_root',{subject_id:H.P.maker,place_id,
      action_key:'RecordPurchaseRequestSynthetic',effect:'ALLOW',delegable:false,
      valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
      {idempotency_key:key('maker-grant')});
    assert.equal(permission.status,200,JSON.stringify(permission.body));
    assert.equal((await next('maker',1)).rows[0].can_request,true);
    const retryKey={idempotency_key:key('off-page')};
    const leafWrite=await call('maker',write,input,{...retryKey,scope_id:place_id});
    assert.equal(leafWrite.body.status,'COMMITTED',JSON.stringify(leafWrite.body));
    const replay=await call('maker',write,input,retryKey);
    assert.equal(replay.body.status,'REPLAYED',JSON.stringify(replay.body));
    assert.equal(replay.body.receipt.command_receipt_id,leafWrite.body.receipt.command_receipt_id);
    assert.equal((await call('maker',write,input,{...retryKey,scope_id:sibling})).status,403);
    // The oldest request has fallen outside the first page when replayed.
    // Use the native writer throughout, never manufacture request rows.
    const oldest=response.body.receipt.purchase_request_id;
    const exact={site_id,purchase_request_id:oldest};
    for(const bad of [{...exact,page:1},{site_id,page:-1},{site_id,page:0.1},
      {site_id,page:2147483648},{purchase_request_id:oldest},{site_id,purchase_request_id:'bad'}]){
      assert.equal((await call('maker',read,bad)).status,400);
    }
    const history=async(page)=>{
      const res=await call('maker',read,{site_id,page});
      assert.equal(res.status,200,JSON.stringify(res.body.code));
      assert.equal(res.body.page,page);
      return res.body;
    };
    for(let count=3;count<=201;count++){
      const saved=await call('maker',write,{...input,reason:'Synthetic history '+count},
        {idempotency_key:key('history')});
      assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
      if(count===199||count===200){
        const all=await history(0);
        assert.equal(all.rows.length,count);
        assert.equal(all.complete,true);
        assert.equal(all.next_page,null);
      }
    }
    const recent=await history(0);
    assert.equal(recent.rows.length,200);
    assert.equal(recent.complete,false);
    assert.equal(recent.next_page,1);
    assert.ok(!recent.rows.some(r=>r.purchase_request_id===oldest));
    const tail=await history(recent.next_page);
    assert.equal(tail.complete,false);
    assert.equal(tail.next_page,null);
    assert.deepEqual(tail.rows.map(row=>row.purchase_request_id),[oldest]);
    const found=await call('maker',read,exact);
    assert.equal(found.status,200);
    assert.equal(found.body.complete,true);
    assert.equal(found.body.next_page,null);
    assert.deepEqual(found.body.rows,tail.rows);
    assert.equal(found.body.rows[0].lines[0].quantity,'12.125000000000');
    const elsewhere=await call('maker',read,{...exact,site_id:other});
    assert.equal(elsewhere.status,200);
    assert.deepEqual(elsewhere.body.rows,[]);
    assert.equal((await call('buyer',read,exact)).status,403);
    assert.equal((await call('maker',read,exact,{scope_id:sibling})).status,403);
    assert.equal((await call('maker',read,exact,{tenant_id:B.T,scope_id:B.R})).status,403);
    // A new header between calls shifts OFFSET. Continue after the stored
    // (requested_at DESC, id ASC) boundary without repeating the last row.
    const after_request_id=recent.rows.at(-1).purchase_request_id;
    assert.equal(recent.next_after_request_id,after_request_id);
    const secondItem=second.rows.find(r=>r.kind==='ITEM');
    const twoLines={...input,reason:'Synthetic intervening order',lines:[line,
      {...line,line_no:2,description:secondItem.item_label,item_id:secondItem.item_id,qty:'0.001'}]};
    const multiKey={idempotency_key:key('multi')};
    const badSecond={...twoLines,lines:[line,{...twoLines.lines[1],uom_id:B.T}]};
    assert.equal((await call('maker',write,badSecond,multiKey)).status,422);
    const saved=await call('maker',write,twoLines,multiKey);
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal((await call('maker',write,twoLines,multiKey)).body.status,'REPLAYED');
    const persisted=await call('maker',read,{site_id,purchase_request_id:saved.body.receipt.purchase_request_id});
    assert.equal(persisted.body.rows.length,1);
    assert.deepEqual(persisted.body.rows[0].lines.map(l=>[l.line_no,l.item_id,l.quantity]),
      [[1,line.item_id,'12.125000000000'],[2,secondItem.item_id,'0.001000000000']]);
    const shifted=await history(1);
    assert.deepEqual(shifted.rows.map(r=>r.purchase_request_id),[after_request_id,oldest]);
    const after={site_id,after_request_id};
    const rest=await call('maker',read,after);
    assert.equal(rest.status,200);
    assert.equal(rest.body.complete,false);
    assert.equal(rest.body.page,null);
    assert.equal(rest.body.next_after_request_id,null);
    assert.deepEqual(rest.body.rows,tail.rows);
    for(const bad of [{...after,page:0},{...after,page:1},{...exact,after_request_id},{...after,after_request_id:'bad'}]){
      assert.equal((await call('maker',read,bad)).status,400);
    }
    for(const selector of [{...after,site_id:other},{...after,after_request_id:B.T}]){
      const hidden=await call('maker',read,selector);
      assert.equal(hidden.status,200);
      assert.equal(hidden.body.complete,false);
      assert.deepEqual(hidden.body.rows,[]);
    }
    assert.equal((await call('buyer',read,after)).status,403);
    assert.equal((await call('maker',read,after,{scope_id:sibling})).status,403);
    assert.equal((await call('maker',read,after,{tenant_id:B.T,scope_id:B.R})).status,403);
    console.log(JSON.stringify({purchase:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
