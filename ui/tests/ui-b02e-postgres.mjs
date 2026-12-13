// UI slice B02-E (business and sites): the UI-09 read and the console route over the REAL 050/051/038/042 writers.
// Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only. The profile catalog (one READY profile
// version) and the evidence records the lifecycle writers take by id are FIXTURE setup, exactly as tests/b02-site-writer-postgres.mjs and
// tests/b02-business-hierarchy-postgres.mjs do it (lib-pg-fixtures seedEvidence); every entity, business, site and location after that goes
// through the console route.
//   UH-01 hierarchy read: a holder of any hierarchy or site action reads entities, businesses, sites, locations, ready profiles and evidence
//         ids; a member without one and a non-member are refused 42501; nothing is written.
//   UH-02 ProvisionLegalEntity, ProvisionBusiness: an entity commits with a receipt, the same key replays it, the list shows it with its
//         currency; a business under it commits; a business in another currency and one with an unknown time zone are refused, rule named.
//   UH-03 CreateSite, ConfigureLocation, PauseSite, ResumeSite, CloseSite: a site under the new business commits (ACTIVE, version 0); a
//         location under it commits; pause (with a disposition plan record) gives PAUSED v1; a second pause and a stale-version resume are
//         refused, rule named; resume gives ACTIVE v2, close gives CLOSED v3; a site under an unknown business is refused, rule named.
//   UH-04 TransitionBusinessLifecycle and authority: a stale version is refused, rule named; PAUSE with the right version gives PAUSED; a
//         member without CreateSite is refused 42501 and nothing is written; a missing required field is refused before the database.
// Usage: node ui/tests/ui-b02e-postgres.mjs <unix-socket-dir> <database>
import {uiHarness,uuid} from './lib-ui.mjs';
import {makeFixtures} from '../../tests/lib-pg-fixtures.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uie',['owner','staff','outsider'],{socketDir,database});
const {w,admin,P,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ACTIONS=['ProvisionLegalEntity','ProvisionBusiness','TransitionBusinessLifecycle','ConfigureLocation','CreateSite','PauseSite','ResumeSite','CloseSite'];
let ok=false;
try{
  const {A}=await setup({A:['owner','staff'],B:['outsider']});
  await H.normalMode();
  for(const a of ACTIONS)await A.grant('owner',a);
  const base={tenant_id:A.T,scope_id:A.R};
  const {PROFILE}=await H.profileCatalog(A,'uie');
  const fx=makeFixtures(admin,P.maker),ev={};
  for(const t of ['plan','review','recon','breview','brecon'])ev[t]=(await fx.seedEvidence(A.T,A.R,new Date(Date.now()-3_600_000),{key:'uie-'+t+'-'+H.run,body:JSON.stringify({uie:t,run:H.run})})).artifact;
  const list=async()=>(await call('owner','hierarchy',base)).body.rows??[];
  const S={};

  await test('UH-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','hierarchy',base);o.status=r.status;
    const kinds=new Set((r.body.rows??[]).map(x=>x.kind));o.kinds=[...kinds].sort();
    ok(r.status===200&&['BUSINESS','ENTITY','EVIDENCE','PROFILE'].every(k=>kinds.has(k)),'holder reads entities, businesses, ready profiles and evidence ids');
    const prof=r.body.rows?.find(x=>x.kind==='PROFILE'&&x.id===PROFILE.basic);o.profile=prof;ok(prof?.label==='synthetic-basic-shop','ready profile listed');
    const evi=r.body.rows?.find(x=>x.kind==='EVIDENCE'&&x.id===ev.plan);o.evidence=evi;ok(evi?.label==='application/json'&&!('object_bytes' in (evi??{})),'evidence by id and media type only');
    o.staff=(await call('staff','hierarchy',base)).body;ok(o.staff?.code==='not_authorized','member without a hierarchy action refused');
    o.outsider=(await call('outsider','hierarchy',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });

  await test('UH-02',async(o,ok)=>{
    const k=key('entity');
    const input={legal_name:'Synthetic Traders Ltd',base_currency:'BDT',jurisdiction_key:'BD',effective_from:now(-1000)};
    const e=await call('owner','provision_legal_entity',{...base,input,idempotency_key:k});o.entity=e.body;
    ok(e.status===200&&e.body.status==='COMMITTED'&&typeof e.body.receipt?.entity_id==='string','entity stored with a receipt');
    S.entity=e.body.receipt?.entity_id;
    const again=await call('owner','provision_legal_entity',{...base,input,idempotency_key:k});o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.entity_id===S.entity,'same key replays');
    const row=(await list()).find(x=>x.kind==='ENTITY'&&x.id===S.entity);o.row=row;
    ok(row?.label==='Synthetic Traders Ltd'&&row.currency==='BDT'&&row.code==='BD'&&row.state==='ACTIVE','list shows the entity with its currency');
    await sleep(300);
    const bin={entity_id:S.entity,business_name:'Synthetic Corner Shop',profile_version_id:PROFILE.basic,locale:'BN',base_currency:'BDT',timezone:'Asia/Dhaka',effective_from:now(-100)};
    const b=await call('owner','provision_business',{...base,input:bin,idempotency_key:key('business')});o.business=b.body;
    ok(b.status===200&&b.body.status==='COMMITTED'&&typeof b.body.receipt?.business_id==='string','business stored with a receipt');
    S.business=b.body.receipt?.business_id;
    const brow=(await list()).find(x=>x.kind==='BUSINESS'&&x.id===S.business);o.brow=brow;
    ok(brow?.parent_id===S.entity&&brow.state==='ACTIVE'&&brow.subkind==='synthetic-basic-shop','list shows the business under its entity');
    o.currency=(await call('owner','provision_business',{...base,input:{...bin,base_currency:'USD'},idempotency_key:key('business')})).body;
    ok(o.currency.code==='refused_invalid'&&o.currency.reason==='business_currency_not_entity_currency','other currency refused, rule named');
    o.tz=(await call('owner','provision_business',{...base,input:{...bin,timezone:'Mars/Base'},idempotency_key:key('business')})).body;
    ok(o.tz.code==='refused_invalid'&&o.tz.reason==='timezone_unknown','unknown time zone refused, rule named');
  });

  await test('UH-03',async(o,ok)=>{
    await sleep(300);
    const c=await call('owner','create_site',{...base,input:{business_id:S.business,site_name:'Synthetic Main Branch',site_kind:'SHOP',site_code:'MAIN',effective_from:now(-50)},idempotency_key:key('site')});
    o.create=c.body;ok(c.status===200&&c.body.status==='COMMITTED'&&typeof c.body.receipt?.site_id==='string','site stored with a receipt');
    S.site=c.body.receipt?.site_id;
    const srow=()=>list().then(r=>r.find(x=>x.kind==='SITE'&&x.id===S.site));
    let s=await srow();o.site0=s;ok(s?.parent_id===S.business&&s.state==='ACTIVE'&&String(s.version)==='0'&&s.code==='MAIN'&&s.subkind==='SHOP','site ACTIVE, version 0');
    await sleep(300);
    const l=await call('owner','configure_location',{...base,input:{site_id:S.site,location_code:'SHELF-A',location_kind:'SHELF',effective_from:now(-50)},idempotency_key:key('loc')});
    o.location=l.body;ok(l.status===200&&l.body.status==='COMMITTED'&&typeof l.body.receipt?.location_id==='string','location stored with a receipt');
    const lrow=(await list()).find(x=>x.kind==='LOCATION'&&x.id===l.body.receipt?.location_id);o.lrow=lrow;
    ok(lrow?.parent_id===S.site&&lrow.label==='SHELF-A'&&lrow.subkind==='SHELF','list shows the location under its site');
    const p=await call('owner','pause_site',{...base,input:{site_id:S.site,reason:'Synthetic stock count',effective_from:now(),disposition_plan_id:ev.plan},idempotency_key:key('pause')});
    o.pause=p.body;ok(p.body.status==='COMMITTED'&&p.body.receipt?.state==='PAUSED'&&String(p.body.receipt?.version)==='1','pause gives PAUSED v1');
    o.pause2=(await call('owner','pause_site',{...base,input:{site_id:S.site,reason:'again',effective_from:now(),disposition_plan_id:ev.plan},idempotency_key:key('pause')})).body;
    ok(o.pause2.code==='refused_invalid'&&o.pause2.reason==='site_state_does_not_allow_pause','second pause refused, rule named');
    const rin={site_id:S.site,effective_at:now(),review_evidence_id:ev.review,reconciliation_ids:[ev.recon],expected_version:0};
    o.stale=(await call('owner','resume_site',{...base,input:rin,idempotency_key:key('resume')})).body;
    ok(o.stale.code==='refused_invalid'&&o.stale.reason==='site_version_conflict','stale version refused, rule named');
    const r=await call('owner','resume_site',{...base,input:{...rin,effective_at:now(),expected_version:1},idempotency_key:key('resume')});
    o.resume=r.body;ok(r.body.status==='COMMITTED'&&r.body.receipt?.state==='ACTIVE'&&String(r.body.receipt?.version)==='2','resume gives ACTIVE v2');
    const x=await call('owner','close_site',{...base,input:{site_id:S.site,effective_at:now(),reason:'Synthetic branch closed',review_evidence_id:ev.review,reconciliation_ids:[ev.recon],expected_version:2},idempotency_key:key('close')});
    o.close=x.body;ok(x.body.status==='COMMITTED'&&x.body.receipt?.state==='CLOSED'&&String(x.body.receipt?.version)==='3','close gives CLOSED v3');
    s=await srow();o.site3=s;ok(s?.state==='CLOSED'&&String(s.version)==='3','list shows CLOSED v3');
    o.orphan=(await call('owner','create_site',{...base,input:{business_id:uuid(),site_name:'Nowhere',site_kind:'SHOP',site_code:'NONE',effective_from:now()},idempotency_key:key('site')})).body;
    ok(o.orphan.code==='refused_invalid'&&o.orphan.reason==='site_business_not_active_in_tenant','site under an unknown business refused, rule named');
  });

  await test('UH-04',async(o,ok)=>{
    const brow=(await list()).find(x=>x.kind==='BUSINESS'&&x.id===S.business);o.before=brow;
    const tin={business_id:S.business,transition:'PAUSE',effective_at:now(),reason:'Synthetic pause',review_evidence_id:ev.breview,reconciliation_ids:[ev.brecon]};
    o.stale=(await call('owner','transition_business_lifecycle',{...base,input:{...tin,expected_version:Number(brow.version)+5},idempotency_key:key('biz')})).body;
    ok(o.stale.code==='refused_invalid'&&o.stale.reason==='business_version_conflict','stale business version refused, rule named');
    const t=await call('owner','transition_business_lifecycle',{...base,input:{...tin,effective_at:now(),expected_version:Number(brow.version)},idempotency_key:key('biz')});
    o.pause=t.body;ok(t.body.status==='COMMITTED'&&t.body.receipt?.state==='PAUSED','business PAUSED with a receipt');
    const after=(await list()).find(x=>x.kind==='BUSINESS'&&x.id===S.business);o.after=after;ok(after?.state==='PAUSED'&&Number(after.version)===Number(brow.version)+1,'list shows PAUSED, next version');
    const c0=await census();
    o.staff=(await call('staff','create_site',{...base,input:{business_id:S.business,site_name:'Not mine',site_kind:'SHOP',site_code:'STAFF',effective_from:now()},idempotency_key:key('site')})).body;
    ok(o.staff.code==='not_authorized','member without CreateSite refused');
    o.missing=(await call('owner','create_site',{...base,input:{business_id:S.business,site_name:'No code',site_kind:'SHOP',effective_from:now()},idempotency_key:key('site')})).body;
    ok(o.missing.code==='invalid_request','missing field refused before the database');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  ok=true;
}finally{
  const pass=await finish('ui_b02e_postgres');
  process.exit(ok&&pass?0:1);
}
