// UI slice B02-H (where I work, passing authority on): the UI-12 read and the console route over the REAL 051 SwitchContext, ResolveScope and
// GrantAuthority (delegation branch) writers. Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only.
// Bootstrap (tenants, memberships, starting grants, evidence) is FIXTURE setup as every merged suite does it; the one grant at a site scope is
// FIXTURE setup too (independent of the staff screen's place picker, tested in ui-b02a UA-05); the company, business, site, selections, checks and delegations
// go through the console route.
//   UW-01 the read: any current member reads their own place (none yet), the places their SwitchContext grant reaches (none without one) and
//         the other members; a non-member is refused 42501; nothing is written.
//   UW-02 SwitchContext: the root holder sees the workspace as a place; with a grant at the site they see the site too; switching to it
//         commits version 1 (receipt), the same key replays, the read shows it as the current place; switching to a place without a grant
//         is refused 42501; a site under the wrong business is refused (rule named).
//   UW-03 ResolveScope: "may I do this here?" answers allowed at the root, not allowed at the site (a root grant does not carry down) with
//         the resolver's own fact; an unknown place is refused (rule named); an amount is never sent.
//   UW-04 delegation: the owner gives staff a passable SwitchContext grant; staff sees it as theirs and passes it to the clerk (receipt);
//         the clerk now sees the workspace as a place; passing it on for longer than the parent is refused (rule named); a member who does
//         not hold the grant cannot pass it on (42501); nothing is written by the refusals.
// Usage: node ui/tests/ui-b02h-postgres.mjs <unix-socket-dir> <database>
import {randomUUID as uuid} from 'node:crypto';
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uiw',['owner','staff','clerk','outsider'],{socketDir,database});
const {P,census,delta,test,setup,finish,bearer,verify,key,w,admin}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ok=false;
try{
  const {A}=await setup({A:['owner','staff','clerk'],B:['outsider']});
  await H.normalMode();
  for(const a of ['ProvisionLegalEntity','ProvisionBusiness','CreateSite','GrantAuthority','SwitchContext'])await A.grant('owner',a);
  const base={tenant_id:A.T,scope_id:A.R};
  const {PROFILE}=await H.profileCatalog(A,'uiw');
  const read=async who=>(await call(who,'work_context',base)).body.rows??[];
  // the place hierarchy through the console route (as UH-02/03)
  const ent=(await call('owner','provision_legal_entity',{...base,input:{legal_name:'Synthetic Traders Ltd',base_currency:'BDT',jurisdiction_key:'BD',effective_from:now(-1000)},idempotency_key:key('e')})).body.receipt;
  await sleep(300);
  const biz=(await call('owner','provision_business',{...base,input:{entity_id:ent.entity_id,business_name:'Synthetic Corner Shop',profile_version_id:PROFILE.basic,locale:'BN',
    base_currency:'BDT',timezone:'Asia/Dhaka',effective_from:now(-100)},idempotency_key:key('b')})).body.receipt;
  await sleep(300);
  const site=(await call('owner','create_site',{...base,input:{business_id:biz.business_id,site_name:'Synthetic Main Branch',site_kind:'SHOP',site_code:'MAIN',effective_from:now(-50)},idempotency_key:key('s')})).body.receipt;
  const [siteScope]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site.site_id}`;
  const [bizScope]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='BUSINESS' AND business_id=${biz.business_id}`;

  await test('UW-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('staff','work_context',base);o.status=r.status;o.rows=r.body.rows;
    const rows=r.body.rows??[];
    ok(r.status===200&&!rows.some(x=>x.kind==='CURRENT')&&!rows.some(x=>x.kind==='PLACE'),'a member without SwitchContext: no place, no current place');
    const members=rows.filter(x=>x.kind==='MEMBER').map(x=>x.principal_id);
    ok(members.includes(P.owner)&&members.includes(P.clerk)&&!members.includes(P.staff),'the other members, not oneself');
    o.outsider=(await call('outsider','work_context',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });

  await test('UW-02',async(o,ok)=>{
    let rows=await read('owner');o.before=rows.filter(x=>x.kind==='PLACE').map(x=>x.scope_kind);
    ok(o.before.length===1&&o.before[0]==='TENANT','root holder: the workspace only (a root grant does not carry down)');
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${uuid()},${A.T},1,now(),now(),${A.m.owner},'SwitchContext',${siteScope.id},NULL,NULL,now()-interval '1 minute',NULL,NULL,'ALLOW')`;
    rows=await read('owner');const place=rows.find(x=>x.kind==='PLACE'&&x.scope_kind==='SITE');o.place=place;
    ok(place?.site_id===site.site_id&&place.business_id===biz.business_id&&place.label==='Synthetic Main Branch · MAIN','the site is a place now, with its name');
    const input={entity_id:place.entity_id??undefined,business_id:place.business_id,site_id:place.site_id};
    for(const k of Object.keys(input))if(input[k]==null)delete input[k];
    const k=key('switch');
    const r=await call('owner','switch_context',{...base,input,idempotency_key:k});o.switch=r.body;
    ok(r.body.status==='COMMITTED'&&r.body.receipt?.scope_id===siteScope.id&&Number(r.body.receipt?.scope_version)===1,'switched to the site: version 1');
    const again=await call('owner','switch_context',{...base,input,idempotency_key:k});o.replay=again.body.status;ok(again.body.status==='REPLAYED','same key replays');
    const cur=(await read('owner')).find(x=>x.kind==='CURRENT');o.current=cur;
    ok(cur?.scope_id===siteScope.id&&cur.scope_kind==='SITE'&&cur.label==='Synthetic Main Branch · MAIN','the read shows the site as the current place');
    o.business=(await call('owner','switch_context',{...base,input:{business_id:biz.business_id},idempotency_key:key('switch')})).body;
    ok(o.business.code==='not_authorized','a place without a grant refused');
    o.mismatch=(await call('owner','switch_context',{...base,input:{business_id:uuid(),site_id:site.site_id},idempotency_key:key('switch')})).body;
    ok(o.mismatch.code==='refused_invalid'&&o.mismatch.reason==='context_hierarchy_mismatch','site under the wrong business refused, rule named');
    o.bizScope=bizScope.id;
  });

  await test('UW-03',async(o,ok)=>{
    const root=await call('owner','check_scope',{...base,input:{place_id:A.R,action_key:'CreateSite'},idempotency_key:key('check')});o.root=root.body;
    ok(root.body.status==='COMMITTED'&&root.body.receipt?.allowed===true&&root.body.receipt?.reason_code==='ROOT_ALLOW_FACT','allowed at the root');
    const at=await call('owner','check_scope',{...base,input:{place_id:siteScope.id,action_key:'CreateSite'},idempotency_key:key('check')});o.site=at.body;
    ok(at.body.receipt?.allowed===false&&at.body.receipt?.reason_code==='ANCESTOR_GRANT_NOT_INHERITED','not at the site: the root grant does not carry down');
    o.unknown=(await call('owner','check_scope',{...base,input:{place_id:uuid(),action_key:'CreateSite'},idempotency_key:key('check')})).body;
    ok(o.unknown.code==='refused_invalid'&&o.unknown.reason==='resolve_scope_scope_not_in_tenant','unknown place refused, rule named');
    o.amount=(await call('owner','check_scope',{...base,input:{place_id:A.R,action_key:'CreateSite',amount:'5'},idempotency_key:key('check')})).body;
    ok(o.amount.code==='invalid_request','an amount is not a field: refused before the database');
  });

  await test('UW-04',async(o,ok)=>{
    const until=now(30*86_400_000);
    const g=await call('owner','grant_authority',{...base,input:{subject_id:P.staff,action_key:'SwitchContext',valid_from:now(-1000),valid_to:until,effect:'ALLOW',delegable:true},idempotency_key:key('grant')});
    o.grant=g.body;ok(g.body.status==='COMMITTED','owner gives staff a passable grant');
    const mine=(await read('staff')).find(x=>x.kind==='MYGRANT'&&x.action_key==='SwitchContext');o.mine=mine;
    ok(mine?.scope_id===A.R&&mine.scope_kind==='TENANT','staff sees it as theirs to pass on');
    const fill={parent_grant_id:mine.id,action_key:mine.action_key,place_id:mine.scope_id};
    const c0=await census();
    o.longer=(await call('staff','delegate_authority',{...base,input:{...fill,subject_id:P.clerk,valid_from:now(-1000),valid_to:now(60*86_400_000),delegable:false},idempotency_key:key('del')})).body;
    ok(o.longer.code==='refused_invalid'&&o.longer.reason==='delegation_exceeds_parent','longer than the parent refused, rule named');
    o.notHolder=(await call('clerk','delegate_authority',{...base,input:{...fill,subject_id:P.owner,valid_from:now(-1000),valid_to:now(86_400_000),delegable:false},idempotency_key:key('del')})).body;
    ok(o.notHolder.code==='not_authorized','a member who does not hold the grant cannot pass it on');
    o.changed=delta(c0,await census());ok(empty(o.changed),'refusals wrote nothing');
    const d=await call('staff','delegate_authority',{...base,input:{...fill,subject_id:P.clerk,valid_from:now(-1000),valid_to:now(86_400_000),delegable:false},idempotency_key:key('del')});
    o.delegate=d.body;ok(d.body.status==='COMMITTED'&&typeof d.body.receipt?.grant_id==='string','passed on to the clerk with a receipt');
    const places=(await read('clerk')).filter(x=>x.kind==='PLACE').map(x=>x.scope_kind);o.clerk=places;
    ok(places.includes('TENANT'),'the clerk now may work in the workspace');
  });
  ok=true;
}finally{
  const pass=await finish('ui_b02h_postgres');
  process.exit(ok&&pass?0:1);
}
