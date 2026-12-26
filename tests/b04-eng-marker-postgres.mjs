// B04 engine, Center K-143 (b) (ruled 2026-12-24, migration 122 PROVISIONAL): the definer's row policy on fin.journal reads the live synthetic
// marker once per statement, receipt key b04_em_postgres. Center H-20.3 (synthetic never promoted, tenant isolation). Real PostgreSQL, SYNTHETIC
// data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, slice key em).
//   EM-01  structure: the select policy of fin.journal keeps its name, role and command; the marker stands in a scalar sub-select; the insert
//          policy and FORCE ROW LEVEL SECURITY are as 113 left them.
//   EM-02  the plan of a journal, line, movement and cost layer read under the definer: the marker function appears in an InitPlan (once per
//          statement) and in no filter that runs per row.
//   EM-03  the same rows as before: with the live marker the definer sees the tenant's journals, lines, movements and layers; in another
//          tenant's context none; with the marker dead, and in a copied database, none.
//   EM-04  the cost of one posting does not grow with a marker call per row: with 400 movements in one pool, the marker function is called a
//          number of times that does not depend on the number of movements (counted by pg_stat_xact_user_functions).
// Fixtures: the b04-eng-pool shape (direct synthetic rows for what no admitted writer produces yet; the item profile through C-311 after its
// in-test promotion).
// Usage: node tests/b04-eng-marker-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04em',['setter']);
const {admin,P,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});

const worlds=await setup({a:[...ROUTE_MEMBERS,'setter']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal')})});
const A=worlds.a,POLICY=worlds.extra.pa.policyVersionId;

// ---------------------------------------------------------------- fixtures (the b04-eng-stock shape)
if(!(await admin`SELECT foundation.live_synthetic_marker() AS m`)[0].m)await provisionIsolation(admin,database);
const EA=uuid();
await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
  VALUES (${EA},${A.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+EA.slice(0,8)},'XX',now()-interval '600 days')`;
await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${A.T},'ENTITY',${EA},now()-interval '600 days')`;
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04em-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04em-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await A.grant('owner','CreateLocation');
const business=async()=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${A.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04em-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${A.T},1,now(),now(),${Bz},${EA},${new Date('2025-01-01T00:00:00Z')},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${A.T},'BUSINESS',${EA},${Bz},${new Date('2025-01-01T00:00:00Z')},NULL)`;});
  return {id:Bz,scope:SC};};
const site=async Bz=>{const SI=uuid(),d=await decideFor(admin,A,P)('owner','CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${A.T},1,now(),now(),${Bz.id},${'em-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P.owner},${d},${'k-em-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const occ=async(tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;return id;};
const location=async SI=>{const L=uuid(),d=await decideFor(admin,A,P)('owner','CreateLocation'),O=await occ();
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${A.T},1,now(),now(),${SI},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now(),${P.owner},${d},${O})`;return L;};
const BA=await business(),S1=await site(BA),S2=await site(BA),L1=await location(S1),L1b=await location(S1),L2=await location(S2);
const period=(s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EA}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${EA}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const N0=new Date(),first=k=>new Date(Date.UTC(N0.getUTCFullYear(),N0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(N0.getUTCFullYear(),N0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
await period(first(-1),last(0));await period(first(1),last(1));
const INV=await account('1300'),INV9=await account('1399'),GRNI=await account('2100','LIABILITY'),COGS=await account('5000','EXPENSE');
await A.grant('setter','RegisterItem');
const KG=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`)[0].id;
const regItem=async name=>(await as('setter',tx=>tx`SELECT * FROM api.register_item(${S('setter')}, ${A.T}::uuid, ${tx.json({item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:KG})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','tea','rice','bean','oil','salt','soap','ghee','milk','nuts','jam','corn'])I[k]=await regItem(k);
const G=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'g','MASS',0) AS id`)[0].id;
await A.grant('setter','PublishConversion');
const conv=(tx,n,d,item)=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:G,to_uom_id:KG,numerator:n,denominator:d,rounding:'HALF_EVEN',
  effective_from:new Date(Date.now()-1000).toISOString(),...(item?{item_id:item}:{})})}, ${key('c')})`;
await as('setter',tx=>conv(tx,'1','1000'));
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m.setter},'SetBusinessItemProfile',${BA.scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
const body=(item,rev,over={})=>({business_id:BA.id,item_id:item,expected_revision:rev,effective_from:new Date(Date.now()+300).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,
  can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,
  stock_uom_id:KG,purchase_uom_id:KG,sales_uom_id:KG,...over});
const setProfile=(q,conn)=>as('setter',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json(q)}, ${key('p')})`.then(r=>r[0]),conn);
const stored=async item=>(await admin`SELECT revision::int r, state, stock_cost_per_site cps FROM mdm.business_item_profile WHERE business_id=${BA.id} AND item_id=${item} ORDER BY revision DESC LIMIT 1`)[0];
await setProfile(body(I.flour,0));await setProfile(body(I.sugar,0,{stock_cost_per_site:true}));await setProfile(body(I.oil,0,{stock_cost_per_site:true}));
await setProfile(body(I.salt,0,{stock_cost_per_site:true}));await setProfile(body(I.rice,0));await setProfile(body(I.bean,0));
for(const k of ['ghee','milk','nuts','jam','corn'])await setProfile(body(I[k],0));
const MREF=uuid();
await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${MREF},${A.T},'method_version_ref','moving-average/1',${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
// a version that has an end, moved by the fixture (replica mode: the definitions are append-only)
const MEND=uuid(),setEnd=t=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pol.registered_definition WHERE id=${MEND}`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${MEND},${A.T},'method_version_ref','moving-average/0',${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',${t})`;});
await sleep(1500);
// the engine, called as the owner (it runs as c10_definer)
const call=(req,original=null,tx=admin)=>occ(tx).then(o=>tx`SELECT api._post_stock_movement(${A.T}::uuid,${o}::uuid,'m1',${POLICY}::uuid,now(),${req===null?null:tx.json(req)}::jsonb,${original}::uuid) AS r`.then(r=>r[0].r));
const rq=(dir,item,loc,qty,value,over={})=>({direction:dir,entity_id:EA,business_id:BA.id,location_id:loc,item_id:item,qty:String(qty),uom_id:KG,inventory_account_id:over.inv??INV,
  offset_account_id:dir==='RECEIPT'?GRNI:COGS,method_version_ref:over.mref??MREF,...(dir==='RECEIPT'?{value:String(value)}:{})});
const receive=(item,loc,qty,value,over,tx)=>call(rq('RECEIPT',item,loc,qty,value,over),null,tx);
const issue=(item,loc,qty,over,tx)=>call(rq('ISSUE',item,loc,qty,null,over),null,tx);
// quantity and value held by an item: in the whole business, or at one site
const held=async(item,siteId=null)=>{const [r]=await admin`SELECT coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0)::float8 q,
    coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0)::float8 v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN fin.cost_layer c ON c.movement_id=m.id
  JOIN org.location l ON l.id=a.location_id WHERE a.item_id=${item} AND (${siteId}::uuid IS NULL OR l.site_id=${siteId}::uuid)`;return r;};
const jsites=async jid=>(await admin`SELECT DISTINCT site_id FROM fin.journal_line WHERE journal_id=${jid}`).map(r=>r.site_id);

// ======================================================================== structure
await test('EM-01',async(o,ok)=>{
  o.policies=await admin`SELECT policyname p, cmd, roles::text r, qual, with_check wc FROM pg_policies WHERE schemaname='fin' AND tablename='journal' ORDER BY cmd`;
  const ins=o.policies.find(p=>p.cmd==='INSERT'),sel=o.policies.find(p=>p.cmd==='SELECT');
  ok(o.policies.length===2&&sel?.p==='c10_definer_select'&&sel.r==='{c10_definer}'&&/tenant_id = aud\.rls_tenant\(\)/.test(sel.qual)&&/synthetic_marker_id = \( SELECT sas\.live_synthetic_marker\(\)/.test(sel.qual),'the select policy: same name and role, the tenant and the marker, the marker in a sub-select');
  ok(ins?.p==='c10_definer_insert'&&ins.wc==='((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = sas.live_synthetic_marker()))','the insert policy is the one of 113');
  o.rls=(await admin`SELECT relrowsecurity AND relforcerowsecurity f FROM pg_class WHERE oid='fin.journal'::regclass`)[0].f;ok(o.rls,'row security is enabled and forced');
});

const r0=await receive(I.flour,L1,'10','100');await issue(I.flour,L1,'2');await receive(I.sugar,L2,'5','60');
const asDefiner=(f,T=A.T)=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${T},true)`;return f(tx);});
const seen=T=>asDefiner(async tx=>(await tx`SELECT (SELECT count(*)::int FROM fin.journal) j,(SELECT count(*)::int FROM fin.journal_line) l,(SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.cost_layer) c`)[0],T);

await test('EM-02',async(o,ok)=>{
  for(const t of ['fin.journal','fin.journal_line','inv.movement','fin.cost_layer']){
    const plan=(await asDefiner(tx=>tx.unsafe(`EXPLAIN (VERBOSE, COSTS OFF) SELECT * FROM ${t}`))).map(r=>r['QUERY PLAN']);
    const filters=plan.filter(l=>/Filter|Cond/.test(l)&&/live_synthetic_marker/.test(l));o[t]={initplan:plan.some(l=>/InitPlan/.test(l)),in_filters:filters.length};
    ok(o[t].initplan&&filters.length===0,t+': the marker is an InitPlan, in no per-row filter');}
});

await test('EM-03',async(o,ok)=>{
  o.live=await seen(A.T);ok(o.live.j===3&&o.live.l===6&&o.live.m===3&&o.live.c===3,'live marker: the three movements with their journals, lines and layers');
  o.other=await seen(uuid());ok(Object.values(o.other).every(n=>n===0),'another tenant\'s context: nothing');
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{o.dead=await seen(A.T);}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  ok(Object.values(o.dead).every(n=>n===0),'marker dead: nothing');
  const ROLL=new Error('rollback');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    o.copied=(await tx`SELECT (SELECT count(*)::int FROM fin.journal) j,(SELECT count(*)::int FROM inv.movement) m`)[0];throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  ok(o.copied.j===0&&o.copied.m===0,'a copied database: nothing');
  o.again=await seen(A.T);ok(JSON.stringify(o.again)===JSON.stringify(o.live)&&r0.replayed===false,'marker live again: the same rows');
});

await test('EM-04',async(o,ok)=>{
  const calls=()=>admin.begin(async tx=>{await tx`SET LOCAL track_functions='all'`;
    const n=async()=>Number((await tx`SELECT coalesce(sum(calls),0) n FROM pg_stat_xact_user_functions WHERE funcname='live_synthetic_marker'`)[0].n);
    const a=await n();await receive(I.rice,L1,'1','10',undefined,tx);return await n()-a;});
  await receive(I.rice,L1,'1','10');o.small=await calls();
  for(let i=0;i<400;i++)await receive(I.rice,L1,'1','10');
  const t=Date.now();o.large=await calls();o.ms=Date.now()-t;
  ok(o.small>0&&o.large<=o.small+5,`one posting calls the marker function ${o.small} times with 2 movements in the pool and ${o.large} times with 402`);
});

await finish('b04_em_postgres');
