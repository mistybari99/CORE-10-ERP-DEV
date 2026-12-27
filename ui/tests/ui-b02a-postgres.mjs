// UI slice B02-A (workspace status, own authority, staff and authority): UI-01 reads and the console route over the REAL writers.
// Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only. The route and adapter run in-process
// exactly as the server composes them (createWorkspaceConsoleRoute(createWorkspaceConsole(sql, verify))).
//   UA-01 status: a current root member reads its workspace (name, state, version, scope kind, synthetic marker); a non-member, another
//         tenant's scope and an unbound call are refused 42501; nothing is written.
//   UA-02 my_authority: the caller's OWN facts (ROOT_ALLOW_FACT with the grant's end, NO_CURRENT_GRANT, DENY_FACT); a non-member is refused;
//         an invalid action list is 23514; nothing is written.
//   UA-03 staff: GrantAuthority or RevokeAuthority at the scope reads members, grants and the grantable-action registry; neither is refused;
//         no row carries a provider subject; nothing is written.
//   UA-04 route end-to-end: grant_authority commits (receipt), the same key replays (REPLAYED, nothing new), the grantee's fact becomes
//         ROOT_ALLOW_FACT; revoke_authority commits and the fact ends; an unauthorized caller gets not_authorized and nothing is written;
//         a HELD op (suspend_tenant) is refused before the database.
//   UA-05 below the workspace root (C-001 GrantAuthority, 051 scope_id below TENANT): grant_places lists the current places below the root
//         (entity, business, site, location) with plain labels to a GrantAuthority holder at the root, and to nobody else; grant_authority_below_root
//         commits a grant at one site (receipt, replay), the grantee holds a SCOPED_ALLOW_FACT at that site and nothing at the root (R-08
//         inheritance OFF); another tenant's place, a same-tenant member without GrantAuthority and a holder of a DELEGATED GrantAuthority
//         (the writer's 040 _prove wants a root fact) are refused, and the refusals write nothing. #200: a second tenant with an owner and a shop
//         of its own: neither side reads or uses a place, a root or a person of the other, and a HELD action is not given at a place.
// Usage: node ui/tests/ui-b02a-postgres.mjs <unix-socket-dir> <database>
import {uiHarness,one,refusal} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uia',['owner','staff','other','outsider'],{socketDir,database});
const {admin,w,S,as,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
let ok=false;
try{
  const {A,B}=await setup({A:['owner','staff','other'],B:['outsider']});
  await H.demoMarker();   // UI-00: commands need the DEMO environment marker (refusal without it: ui/tests/ui-00-postgres.mjs)
  for(const a of ['GrantAuthority','RevokeAuthority'])await A.grant('owner',a);
  await A.grant('other','ReviewAction',{effect:'DENY'});
  await A.grant('staff','RevokeAuthority');
  await test('UA-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','status',{tenant_id:A.T,scope_id:A.R});
    o.status=r.status;o.row=r.body?.rows?.[0];
    if(r.status!==200)o.direct=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.ui_workspace_status(${S('owner')},${A.T}::uuid,${A.R}::uuid)`));
    ok(r.status===200&&r.body.rows.length===1&&r.body.rows[0].tenant_state==='ACTIVE'&&r.body.rows[0].scope_kind==='TENANT'&&typeof r.body.rows[0].synthetic==='boolean','member reads');
    o.outsider=(await call('outsider','status',{tenant_id:A.T,scope_id:A.R})).body;
    ok(o.outsider?.code==='not_authorized','non-member refused');
    o.crossScope=(await call('owner','status',{tenant_id:A.T,scope_id:B.R})).body;
    ok(o.crossScope?.code==='not_authorized','another tenant scope refused');
    o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.ui_workspace_status(${S('owner')},${A.T}::uuid,${A.R}::uuid)`));
    ok(o.unbound.startsWith('42501:')||o.unbound.startsWith('55000:'),'unbound refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UA-02',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['GrantAuthority','ReviewAction','RevokeAuthority']}});
    const f=Object.fromEntries((r.body.rows??[]).map(x=>[x.action_key,x]));o.facts=Object.fromEntries(Object.entries(f).map(([k,v])=>[k,v.fact]));
    ok(f.GrantAuthority?.fact==='ROOT_ALLOW_FACT'&&f.GrantAuthority.allowed===true,'own allow fact');
    ok(f.ReviewAction?.allowed===false,'no grant, not allowed');
    const d=await call('other','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}});
    o.deny=d.body.rows?.[0]?.fact;ok(o.deny==='DENY_FACT','deny fact reported');
    o.outsider=(await call('outsider','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}})).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.invalid=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.ui_my_authority(${S('owner')},${A.T}::uuid,${A.R}::uuid,${['bad key']}::text[])`));
    ok(o.invalid.startsWith('23514:'),'invalid list refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UA-03',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','staff',{tenant_id:A.T,scope_id:A.R});
    const rows=r.body.rows??[];o.kinds=[...new Set(rows.map(x=>x.kind))].sort();
    ok(r.status===200&&rows.filter(x=>x.kind==='MEMBER').length===3&&rows.some(x=>x.kind==='GRANT'&&x.action_key==='GrantAuthority'&&x.state==='CURRENT'),'members and grants');
    ok(rows.some(x=>x.kind==='ACTION'&&x.action_key==='SuspendTenant'&&x.state==='HELD'),'grantable registry with HELD rows');
    ok(!JSON.stringify(rows).includes('synthetic-'),'no provider subject in rows');
    o.revokeOnly=(await call('staff','staff',{tenant_id:A.T,scope_id:A.R})).status;ok(o.revokeOnly===200,'RevokeAuthority holder reads');
    o.neither=(await call('other','staff',{tenant_id:A.T,scope_id:A.R})).body;ok(o.neither?.code==='not_authorized','neither refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UA-04',async(o,ok)=>{
    const staffPrincipal=H.P.staff,from=new Date(Date.now()+1000).toISOString(),to=new Date(Date.now()+7*86_400_000).toISOString();
    const input={subject_id:staffPrincipal,action_key:'ReviewAction',valid_from:from,valid_to:to,effect:'ALLOW',delegable:false};
    const k=key('grant');
    const g=await call('owner','grant_authority',{tenant_id:A.T,scope_id:A.R,input,idempotency_key:k});
    o.grant=g.body;ok(g.status===200&&g.body.status==='COMMITTED'&&g.body.receipt.state==='COMMITTED'&&typeof g.body.receipt.grant_id==='string','grant committed with receipt');
    const c1=await census();
    const again=await call('owner','grant_authority',{tenant_id:A.T,scope_id:A.R,input,idempotency_key:k});
    o.replay=again.body.status;ok(again.body.status==='REPLAYED'&&again.body.receipt.grant_id===g.body.receipt.grant_id,'replay returns the original');
    o.replayChanged=delta(c1,await census());ok(empty(o.replayChanged),'replay writes nothing');
    await new Promise(r=>setTimeout(r,1200));
    const f=await call('staff','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}});
    o.after=f.body.rows?.[0];ok(f.body.rows?.[0]?.fact==='ROOT_ALLOW_FACT'&&f.body.rows[0].valid_to,'grantee now holds it, with its end');
    const c2=await census();
    const denied=await call('other','revoke_authority',{tenant_id:A.T,scope_id:A.R,input:{grant_id:g.body.receipt.grant_id,reason:'synthetic test'},idempotency_key:key('rv')});
    o.denied=denied.body;ok(denied.body.code==='not_authorized','unauthorized revoke refused');
    o.deniedChanged=delta(c2,await census());ok(Object.keys(o.deniedChanged).every(t=>t==='iam.scope_decision'),'refusal writes no grant, receipt or audit');
    const rv=await call('owner','revoke_authority',{tenant_id:A.T,scope_id:A.R,input:{grant_id:g.body.receipt.grant_id,reason:'synthetic test: access ended'},idempotency_key:key('rv')});
    o.revoke=rv.body;ok(rv.status===200&&rv.body.status==='COMMITTED','revoke committed');
    const f2=await call('staff','my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions:['ReviewAction']}});
    o.afterRevoke=f2.body.rows?.[0]?.fact;ok(f2.body.rows?.[0]?.allowed===false,'fact ended');
    const c3=await census();
    const held=await call('owner','suspend_tenant',{tenant_id:A.T,scope_id:A.R,input:{},idempotency_key:key('h')});
    o.held=held.body;ok(held.status===403&&held.body.code==='held'&&held.body.reason==='TENANT_SUSPEND_ACTION_HELD','held op refused before the database');
    o.heldChanged=delta(c3,await census());ok(empty(o.heldChanged),'held op writes nothing');
  });
  await test('UA-05',async(o,ok)=>{
    await H.normalMode();
    for(const a of ['ProvisionLegalEntity','ProvisionBusiness','CreateSite','ConfigureLocation'])await A.grant('owner',a);
    const base={tenant_id:A.T,scope_id:A.R},now=(ms=0)=>new Date(Date.now()+ms).toISOString(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const {PROFILE}=await H.profileCatalog(A,'uia');
    const ent=(await call('owner','provision_legal_entity',{...base,input:{legal_name:'Synthetic Traders Ltd',base_currency:'BDT',jurisdiction_key:'BD',effective_from:now(-1000)},idempotency_key:key('e')})).body.receipt;
    await sleep(300);
    const biz=(await call('owner','provision_business',{...base,input:{entity_id:ent.entity_id,business_name:'Synthetic Corner Shop',profile_version_id:PROFILE.basic,locale:'BN',
      base_currency:'BDT',timezone:'Asia/Dhaka',effective_from:now(-100)},idempotency_key:key('b')})).body.receipt;
    await sleep(300);
    const site=(await call('owner','create_site',{...base,input:{business_id:biz.business_id,site_name:'Synthetic Main Branch',site_kind:'SHOP',site_code:'MAIN',effective_from:now(-50)},idempotency_key:key('s')})).body.receipt;
    const [siteScope]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site.site_id}`;
    o.siteScope=siteScope?.id;ok(!!siteScope,'a site exists below the root');
    await sleep(300);
    const loc=(await call('owner','configure_location',{...base,input:{site_id:site.site_id,location_code:'SHELF-A',location_kind:'SHELF',effective_from:now(-20)},idempotency_key:key('l')})).body.receipt;
    const [locScope]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='LOCATION' AND location_id=${loc?.location_id??null}`;
    o.locScope=locScope?.id;ok(!!locScope,'a location exists below the site');
    const c0=await census();
    const r=await call('owner','grant_places',base);o.status=r.status;
    const rows=r.body.rows??[];o.places=rows.map(x=>[x.scope_kind,x.label]);
    ok(r.status===200&&rows.every(x=>x.kind==='PLACE'),'GrantAuthority holder reads the places');
    ok(['ENTITY','BUSINESS','SITE','LOCATION'].every(k=>rows.some(x=>x.scope_kind===k))&&!rows.some(x=>x.scope_kind==='TENANT'),'every place below the root, not the root itself');
    ok(rows.some(x=>x.scope_id===siteScope.id&&x.label==='Synthetic Main Branch · MAIN'&&x.site_id===site.site_id),'the site with its plain label');
    ok(rows.some(x=>x.scope_id===locScope.id&&x.label==='Synthetic Main Branch › SHELF-A'&&x.site_id===site.site_id&&x.location_id===loc.location_id),'the location with its site name');
    o.revokeOnly=(await call('staff','grant_places',base)).body;ok(o.revokeOnly?.code==='not_authorized','RevokeAuthority alone is refused');
    o.outsider=(await call('outsider','grant_places',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.readChanged=delta(c0,await census());ok(empty(o.readChanged),'the read writes nothing');
    const from=now(1000),to=now(7*86_400_000);
    const input={subject_id:H.P.staff,action_key:'ReviewAction',place_id:siteScope.id,valid_from:from,valid_to:to,effect:'ALLOW',delegable:false};
    const k=key('below');
    const g=await call('owner','grant_authority_below_root',{...base,input,idempotency_key:k});
    o.grant=g.body;ok(g.status===200&&g.body.status==='COMMITTED'&&typeof g.body.receipt?.grant_id==='string','grant at the site committed with receipt');
    const [row]=await admin`SELECT scope_id FROM iam.authority_grant WHERE id=${g.body.receipt?.grant_id??null}`;
    ok(row?.scope_id===siteScope.id,'the grant is at the site');
    const c1=await census();
    const again=await call('owner','grant_authority_below_root',{...base,input,idempotency_key:k});
    o.replay=again.body.status;ok(again.body.status==='REPLAYED'&&again.body.receipt.grant_id===g.body.receipt.grant_id,'replay returns the original');
    o.replayChanged=delta(c1,await census());ok(empty(o.replayChanged),'replay writes nothing');
    await sleep(1200);
    const atSite=one(await as('staff',tx=>tx`SELECT * FROM api.ui_my_authority(${S('staff')},${A.T}::uuid,${siteScope.id}::uuid,${['ReviewAction']}::text[])`));
    o.atSite=atSite.fact;ok(atSite.fact==='SCOPED_ALLOW_FACT'&&atSite.allowed===true,'grantee holds it at the site');
    const atRoot=await call('staff','my_authority',{...base,input:{actions:['ReviewAction']}});
    o.atRoot=atRoot.body.rows?.[0]?.fact;ok(atRoot.body.rows?.[0]?.allowed===false,'and not at the whole workspace');
    const c2=await census();
    const cross=await call('owner','grant_authority_below_root',{...base,input:{...input,place_id:B.R},idempotency_key:key('x')});
    o.cross=cross.body;ok(cross.status===422&&cross.body.code==='refused_invalid','another tenant place refused');
    const denied=await call('staff','grant_authority_below_root',{...base,input:{...input,subject_id:H.P.other},idempotency_key:key('d')});
    o.denied=denied.body;ok(denied.body.code==='not_authorized','same-tenant member without GrantAuthority refused');
    o.refusedChanged=delta(c2,await census());ok(empty(o.refusedChanged),'refusals write nothing');
    // a DELEGATED GrantAuthority at the root: neither the place list nor the writer admits it (040 _prove: root fact only)
    const dg=await call('owner','grant_authority',{...base,input:{subject_id:H.P.other,action_key:'GrantAuthority',valid_from:now(1000),valid_to:now(86_400_000),effect:'ALLOW',delegable:true},idempotency_key:key('dg')});
    ok(dg.body.status==='COMMITTED','owner gives other a delegable GrantAuthority');
    await sleep(1200);
    const pass=await call('other','delegate_authority',{...base,input:{parent_grant_id:dg.body.receipt.grant_id,subject_id:H.P.staff,action_key:'GrantAuthority',place_id:A.R,valid_from:now(1000),valid_to:now(3_600_000),delegable:false},idempotency_key:key('dl')});
    o.delegated=pass.body.status;ok(pass.body.status==='COMMITTED','other passes it on to staff');
    await sleep(1200);
    const c3=await census();
    o.delegatedRead=(await call('staff','grant_places',base)).body;ok(o.delegatedRead?.code==='not_authorized','a delegated holder is not shown the places');
    const dw=await call('staff','grant_authority_below_root',{...base,input:{...input,subject_id:H.P.other},idempotency_key:key('dw')});
    o.delegatedWrite=dw.body;ok(dw.body.code==='not_authorized','and the writer refuses it too');
    o.delegatedChanged=delta(c3,await census());ok(empty(o.delegatedChanged),'nothing written');
    // #200: the other tenant is a full one, with an owner who may give authority and a company, business and shop of its own. Each side sees and uses only its own.
    for(const a of ['GrantAuthority','ProvisionLegalEntity','ProvisionBusiness','CreateSite'])await B.grant('outsider',a);
    const bb={tenant_id:B.T,scope_id:B.R};
    const e2=(await call('outsider','provision_legal_entity',{...bb,input:{legal_name:'Synthetic Neighbours Ltd',base_currency:'BDT',jurisdiction_key:'BD',effective_from:now(-1000)},idempotency_key:key('e2')})).body.receipt;
    await sleep(300);
    const z2=(await call('outsider','provision_business',{...bb,input:{entity_id:e2.entity_id,business_name:'Synthetic Neighbour Shop',profile_version_id:PROFILE.basic,locale:'BN',
      base_currency:'BDT',timezone:'Asia/Dhaka',effective_from:now(-100)},idempotency_key:key('b2')})).body.receipt;
    await sleep(300);
    const s2=(await call('outsider','create_site',{...bb,input:{business_id:z2.business_id,site_name:'Synthetic Neighbour Branch',site_kind:'SHOP',site_code:'MAIN',effective_from:now(-50)},idempotency_key:key('s2')})).body.receipt;
    const [s2Scope]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${B.T} AND scope_kind='SITE' AND site_id=${s2.site_id}`;
    ok(!!s2Scope,'the other tenant has a shop of its own');
    const c4=await census();
    const mine=(await call('owner','grant_places',base)).body.rows??[],theirs=(await call('outsider','grant_places',bb)).body.rows??[];
    o.sides={mine:mine.map(x=>x.label),theirs:theirs.map(x=>x.label)};
    ok(mine.length===rows.length&&!mine.some(x=>x.scope_id===s2Scope.id)&&!JSON.stringify(mine).includes('Neighbour'),'the places of the first tenant are the same as before the other had any');
    ok(theirs.length===3&&theirs.some(x=>x.scope_id===s2Scope.id)&&!theirs.some(x=>mine.some(y=>y.scope_id===x.scope_id)),'the other owner sees only the three places of the other tenant');
    o.crossRead=[];
    for(const [who,b] of [['outsider',base],['owner',bb],['owner',{tenant_id:A.T,scope_id:B.R}],['owner',{tenant_id:B.T,scope_id:A.R}],['owner',{tenant_id:A.T,scope_id:siteScope.id}]])
      o.crossRead.push((await call(who,'grant_places',b)).body?.code);
    ok(o.crossRead.every(x=>x==='not_authorized'),'no tenant, root or place of the other side opens the list, and a place is not a root');
    const give=(who,b,x)=>call(who,'grant_authority_below_root',{...b,input:{...input,valid_from:now(1000),...x},idempotency_key:key('c')});
    o.crossWrite=[];
    for(const [who,b,x,want] of [
      ['owner',base,{place_id:s2Scope.id},'refused_invalid'],                                       // a shop of the other tenant
      ['outsider',bb,{subject_id:H.P.outsider,place_id:siteScope.id},'refused_invalid'],            // and the other way round
      ['owner',base,{subject_id:H.P.outsider},null],                                                // a person of the other tenant, at an own shop
      ['outsider',base,{},'not_authorized'],['owner',bb,{place_id:s2Scope.id},'not_authorized'],    // in the other tenant's name
      ['owner',{tenant_id:B.T,scope_id:A.R},{place_id:s2Scope.id},'not_authorized'],
    ]){const g2=await give(who,b,x);o.crossWrite.push([g2.status,g2.body?.code]);
      ok(g2.status!==200&&g2.body?.status!=='COMMITTED'&&(want===null||g2.body?.code===want),'refused across tenants: '+JSON.stringify(o.crossWrite.at(-1)));}
    // the held example: an action that is HELD cannot be given at a place either
    const [heldKey]=await admin`SELECT action_key FROM iam.grantable_action WHERE state='HELD' ORDER BY action_key LIMIT 1`;
    const hg=await give('owner',base,{action_key:heldKey.action_key});
    o.heldAtPlace=[heldKey.action_key,hg.status,hg.body?.code];ok(hg.status!==200&&hg.body?.status!=='COMMITTED','a HELD action is not given at a place');
    o.crossChanged=delta(c4,await census());ok(empty(o.crossChanged),'reads and refusals across tenants write nothing');
  });
}catch(e){H.OUT.setup={status:'FAIL',failed:['setup: '+(e?.code?e.code+':':'')+(e?.message??e)]};}
finally{ok=await finish('ui_b02a_postgres');}
process.exit(ok?0:1);
