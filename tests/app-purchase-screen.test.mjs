import {createInterface} from 'node:readline';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {actionResult,sendAttempt} from '../web/app-actions.js';
import {purchasePayload,purchaseScope,historyCursor,nextPurchaseDraft,invalidatePurchaseResults,purchaseOptions,currentPurchaseSelection} from '../web/app-buying.js';
import {opState,screenOps,MENU} from '../web/app-main.js';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

const op='record_purchase_request_synthetic';
if (process.argv.length===2) test('B15 requires a released site picker, request and stored results',()=>{
  const read={kind:'read',outcome:'SUPPORTED'};
  const write={kind:'command',outcome:'SUPPORTED',action:'RecordPurchaseRequestSynthetic'};
  const catalog={ops:{[op]:write,manual_purchase_options:read,purchase_requests:read},screens:{b04_purchase:{ops:[op]}}};
  assert.equal(opState(catalog,op),'LIVE');
  assert.ok(screenOps(catalog,MENU.find(r=>r.id==='B15')).includes(op));
  for (const k of ['manual_purchase_options','purchase_requests'])
    assert.equal(opState({...catalog,ops:{...catalog.ops,[k]:{...read,outcome:'HELD'}}},op),'BUILT');
  assert.equal(opState({...catalog,ops:{purchase_requests:read}},'purchase_requests'),'BUILT');
  assert.equal(opState({...catalog,screens:{}},op),'BUILT');
  assert.equal(opState({explore:{ops:{[op]:write}}},op),'BUILT');
});
if (process.argv.length===2) test('Late purchase completion keeps drafts opened during navigation',async()=>{
  const cache=new Map([['old list',{tenant:'one',list:true,site:'A'}]]);
  const completion=Promise.resolve().then(()=>invalidatePurchaseResults(cache,'one','A'));
  cache.set('next draft',{tenant:'one',site:'B',lines:[{qty:'3.25'}]});
  cache.set('same site draft',{tenant:'one',site:'A',lines:[{qty:'1'}]});
  cache.set('other tenant',{tenant:'two',site:'A',list:true});
  await completion;
  assert.deepEqual([...cache.keys()],['next draft','same site draft','other tenant']);
  assert.equal(cache.get('next draft').lines[0].qty,'3.25');
});
if (process.argv.length===2) test('New request at B preserves unsent A while discarding B, permission and receipt',()=>{
  const a={reason:'A',when:'2026-12-21',lines:[{qty:'3.5'}]};
  const fresh=nextPurchaseDraft({tenant:'T',site:'B',done:true,receipt:{},places:[{}],goods:[{}],
    drafts:new Map([['A',a],['B',{reason:'B'}]])});
  assert.deepEqual(fresh,{tenant:'T',lines:[{}],drafts:new Map([['A',a]])});
});
if (process.argv.length===2) test('B15 follows independent item and site pages and rejects stale or missing grants',async()=>{
  const as_of='2026-12-23T00:00:00Z';
  const site={kind:'SITE',site_id:'one',business_id:'business',entity_id:'entity',site_label:'A',can_request:true};
  const item={kind:'ITEM',item_id:'flour',uom_id:'unit',unit:'kg',item_label:'Flour',precision:3};
  const first={as_of,page:0,next_page:1,complete:false,rows:[item]};
  const last={as_of,page:1,next_page:null,complete:false,rows:[site]};
  const calls=[];
  const response=await purchaseOptions(async input=>{calls.push(input); return input.page ? last : first;});
  assert.deepEqual(calls,[{},{page:1}]);
  const valid=(rows,complete=true)=>currentPurchaseSelection({...response,rows,complete},site,[item],[{item_id:'flour',uom_id:'unit'}]);
  assert.ok(valid(response.rows));
  for (const change of [{can_request:false},{can_request:undefined},{can_request:'true'},{site_id:'other'},{entity_id:'two'},{business_id:'two'}])
    assert.equal(valid([item,{...site,...change}]),false);
  for (const change of [{precision:2},{uom_id:'other'},{unit:'g'},{item_label:'Other'}])
    assert.equal(valid([site,{...item,...change}]),false);
  for (const rows of [[site],[item],[site,site,item],[site,item,item]]) assert.equal(valid(rows),false);
  assert.equal(valid(response.rows,false),false);
  for (const next_page of [0,2,null,undefined,'1']) await assert.rejects(purchaseOptions(async()=>({...first,next_page})));
  const signal=new AbortController();
  await assert.rejects(purchaseOptions(async()=>{signal.abort();return first;},signal.signal));
});
if (process.argv.length===2) test('B15 needs both receipt IDs and the stored request state',()=>{
  const id='11111111-1111-4111-8111-111111111111';
  const result=extra=>actionResult(op,{status:200,body:{status:'COMMITTED',receipt:{
    state:'REQUESTED',purchase_request_id:id,command_receipt_id:id,...extra}}});
  assert.equal(result({}),'ap.saved');
  for (const extra of [{state:null},{command_receipt_id:'bad'},{purchase_request_id:undefined}])
    assert.equal(result(extra),null);
});
if (process.argv.length===2) test('Business filter never rewrites workspace, site or receipt identity',()=>{
  const input={site_id:'site',purchase_request_id:'receipt'};
  assert.deepEqual(purchaseScope({business:'A',site:'site'},input),{...input,business_id:'A'});
  assert.deepEqual(purchaseScope({},input),input);
  assert.deepEqual(purchaseScope({business:'B'},{page:3}),{business_id:'B',page:3});
});
if (process.argv.length===2) test('Lost receipt retry from Owner and business shares one key for a verified site',async()=>{
  const target={business_id:'A',entity_id:'entity',site_id:'site',can_request:true};
  const ws={tenant_id:'t',scope_id:'s'},attempts=new Map(),sent=[];
  const submit=async(_op,body)=>{sent.push(body);throw Error('connection lost');};
  for (const route of [{business:'A'},{},{business:'A',site:'site'}]) {
    const input=purchasePayload(route,target,{reason:'same demand'});
    await sendAttempt({},submit,op,ws,input,attempts);
  }
  assert.equal(sent.length,3);
  assert.equal(sent[0].input.business_id,'A');
  assert.ok(sent[0].idempotency_key);
  assert.deepEqual(sent,[sent[0],sent[0],sent[0]]);
  assert.equal(purchasePayload({business:'B'},target,{}),null);
  assert.equal(purchasePayload({site:'elsewhere'},target,{}),null);
  assert.equal(purchasePayload({},{...target,can_request:false},{}),null);
});
if (process.argv.length===2) test('History follows only a server-issued boundary and verifies exact readback',()=>{
  const page=(ids,next=null)=>({rows:ids.map(purchase_request_id=>({purchase_request_id})),next_after_request_id:next,complete:!next});
  assert.equal(historyCursor(page(['a','b'],'b')),'b');
  assert.equal(historyCursor(page(['c']),'b'),null);
  assert.equal(historyCursor(page(['a']),null,'a'),null);
  assert.throws(()=>historyCursor({...page(['a']),complete:false}));
  assert.throws(()=>historyCursor(page(['a','c'],'c'),'b',null,['a','b']));
  assert.throws(()=>historyCursor({...page(['a']),page:1}));
  assert.throws(()=>historyCursor({...page(['c']),page:0},'b'));
  assert.equal(historyCursor({...page(['c']),page:null,complete:false},'b'),null);
  for (const bad of [page(['a','b'],'a'),page(['a','a']),page([],'x'),page([]),page(['b','c']),page(Array(201).fill('c'))])
    assert.throws(()=>historyCursor(bad,'b'));
  for (const bad of [page(['x']),page(['a','x']),page(['a'],'a'),{...page(['a']),complete:false}])
    assert.throws(()=>historyCursor(bad,null,'a'));
});
if (process.argv.length===2 && CONSOLE_OPS[op]) {
  test('Site-only buyer submits once and sees the stored quantities on the signed screen', () => {
    execFileSync('python3',['ui/tests/app_purchase.py'],{stdio:['ignore','pipe','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(process.argv[2],process.argv[3]);
}

// Only the disposable, socket-only database created above.
async function serve(socketDir,database) {
  let server;
  const members=['maker','owner','staff','buyer','dual'];
  const H=await uiHarness('purread',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();

    const {business}=await H.profileCatalog(A,'manual');
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    await A.grant('owner','CreateSite');
    async function site(code) {
      const r=await call('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',
        site_code:code,effective_from:new Date().toISOString()},{idempotency_key:key(code)});
      assert.equal(r.status,200,JSON.stringify(r.body));
      return r.body.receipt.site_id;
    }
    const site_id=await site('ONE'),other=await site('TWO');
    await A.grant('owner','GrantAuthority');
    await A.grant('owner','RegisterItem');
    async function grantSite(actor,target) {
      const [{id:place_id}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${target} AND scope_kind='SITE'`;
      const grant=await call('owner','grant_authority_below_root',{subject_id:H.P[actor],place_id,
        action_key:'RecordPurchaseRequestSynthetic',effect:'ALLOW',delegable:false,
        valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
        {idempotency_key:key('grant-'+actor+'-'+target)});
      assert.equal(grant.status,200,JSON.stringify(grant.body));
    }
    await grantSite('buyer',site_id);
    await grantSite('dual',site_id);
    await grantSite('dual',other);
    const [{id:uom_id}]=await admin`SELECT api._publish_synthetic_unit(${A.T},'kg','WEIGHT',3) id`;
    const item=await call('owner','register_item',{item_name:'Synthetic flour',item_kind:'GOODS',base_uom_id:uom_id},
      {idempotency_key:key('item')});
    assert.equal(item.status,200,JSON.stringify(item.body));
    // Optional slow history exercise. All 200 rows use the scoped writer in the disposable DB.
    let oldest=null;
    if (process.env.CORE10_BUY_HISTORY==='1') {
      const picker=await call('buyer','manual_purchase_options',{business_id:business});
      const place=picker.body.rows.find(row=>row.site_id===site_id);
      const good=picker.body.rows.find(row=>row.kind==='ITEM');
      const input={business_id:business,site_id,entity_id:place.entity_id,
        needed_at:new Date(Date.now()+3600000).toISOString(),reason:'Synthetic history',
        lines:[{item_id:good.item_id,uom_id,line_no:1,description:'Synthetic flour',qty:'1'}]};
      for (let index=0;index<200;index++) {
        const saved=await call('buyer',op,input,{idempotency_key:key('history')});
        assert.equal(saved.body.status,'COMMITTED');
        oldest ??=saved.body.receipt.purchase_request_id;
      }
    }
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    let armed=false,denied=false;
    // Like the route-level race test, revoke after preflight but before the
    // real command. Do not stub either the command or the refusal.
    function withRace(config,services) {
      const live=services.workspaceConsole;
      return createApp(config,{...services,workspaceConsole:{...live,command:async(...args)=>{
        if (!armed || args[0]!==op) return live.command(...args);
        armed=false;
        await A.grant('buyer','RecordPurchaseRequestSynthetic',{effect:'DENY',from:new Date(Date.now()-1000)});
        const before=await H.census();
        try {
          return await live.command(...args);
        } finally {
          assert.deepEqual(H.delta(before,await H.census()),{});
          denied=true;
        }
      }}});
    }
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp:withRace,sql:w,auth});
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for(const k of ['buyer','staff','maker','dual']) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,site:site_id,other,users,business,oldest}));
    for await (const message of createInterface({input:process.stdin})) {
      if (message==='supplier') {
        // Preserve the preceding site-only purchase tests. Only the separate
        // supplier journey also needs the party register grant (read 070).
        assert.equal((await call('buyer','parties',{})).status,403);
        await A.grant('owner','RegisterParty');
        await A.grant('buyer','RegisterParty');
        const supplier=await call('owner','register_party',{party_name:'Synthetic Wholesale Ltd',role_key:'supplier'},
          {idempotency_key:key('supplier')});
        assert.equal(supplier.status,200);
        console.log(JSON.stringify('ready'));
        continue;
      }
      if (message==='arm') {
        armed=true;
        console.log(JSON.stringify('armed'));
        continue;
      }
      assert.ok(message==='counts' || (message==='denied' && denied));
      const [counts]=await admin`SELECT (SELECT count(*)::int FROM pur.purchase_request WHERE tenant_id=${A.T}) requests,
        (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T} AND action_key='RecordPurchaseRequestSynthetic') audit`;
      console.log(JSON.stringify(counts));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
