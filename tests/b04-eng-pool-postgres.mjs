// B04 engine, the stock engine's second revision (migration 118 PROVISIONAL), receipt key b04_ep_postgres: Center K-147 (ruled 2026-12-24: the
// cost scope of a stock item, a setting on the per-business item profile 115, OFF one moving-average cost for all sites of the business, ON
// one cost per site), K-148 (ruled 2026-12-24: ON is the default), K-143 (a) and (c), and the findings of C10-REVIEW on #407 due before the first command. Center H-20.3, H-21.2(a), H-21.5,
// K-141. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key ep).
//   EP-01  structure: the column (NOT NULL, no default: the writer states it; only with can_stock); the two helpers private (definer only); the engine and
//          C-311 keep their signature, owner, ACL and pinned search_path; C-311 opened once, by 211 and not by 118.
//   EP-02  OFF, set by the business: two sites of one business share one average: 100 at 50 at site 1, 100 at 70 at site 2, an issue of 50 at site 1
//          is valued 3000 (60 each); the pool is 150 worth 9000.
//   EP-03  ON, the default (the profile does not name it): the same movements of another item: the issue of 50 at site 1 is valued 2500 (site 1's own 50 each); site 1 keeps 50 worth
//          2500, site 2 keeps 100 worth 7000; two locations of one site share that site's cost; every journal line carries its own site;
//          the inventory account equals the sum of all pools.
//   EP-04  the member stock_cost_per_site of C-311: stored when given; absent or null keeps the previous value (at first ON for a
//          stock item, off for any other); a
//          suspension carries it and may not name it; not a boolean 23514; ON for an item that is not stock 23514; nothing written.
//   EP-05  changing the scope: free before the first movement (both ways); HELD 55000 COST_SCOPE_CHANGE_HELD once the item has a movement in
//          the business (both ways), nothing written; other settings can still change on a later revision.
//   EP-06  per-site rules: a site cannot issue what only another site holds; each site's pool has its own inventory account, and a second
//          account inside one site's pool is HELD; a reversal returns the units to its own site's pool at their value, also after the
//          profile was suspended.
//   EP-07  the change and the first movement can never both pass: while a first movement is uncommitted the change waits on the profile
//          lock (seen in pg_locks) and is then HELD; while a change is uncommitted the movement waits and then posts under the new scope.
//   EP-08  the request digest (K-143 a): a retry of the same request is the replay; every changed part (each member, the policy version, the
//          date, request against reversal, another original) is 23505 with nothing written; the same amount in another unit is another
//          request; a conversion published in a transaction that was still open when the movement was written changes nothing for the retry.
//   EP-09  a stock movement and its journal are one thing: a writer that calls the journal engine alone can neither reverse the journal of a
//          movement nor post in its slot (23514), also with the stock engine's own session setting set by hand, under another effect kind or
//          for another entity; the movement itself can still be reversed; other journals are posted and reversed as before.
//   EP-10  a movement dated by mistake into a later period holds the pool (HELD) until it is reversed inside that period; then today's
//          movements run again and the pool is exact; a later movement that stands still holds it; and an issue of this period reversed in
//          the next one still holds it, so this period can never issue the same units twice and end below zero.
//   EP-11  the end of a method version: a pool that holds units goes on with its own version; another version on it stays HELD; once empty it
//          starts only on a version in force (not ended, and begun); a reversal into a pool that now holds units under another version is
//          HELD; the reversal of an issue into an emptied pool brings the units back under their old version, and the pool goes on with it.
//   EP-12  the clock stepped back (K-143 c): the new movement is timed one microsecond after the latest movement of the pool, also when that
//          one is in another room, so the order of valuation never turns.
//   EP-13  the setting belongs to one business and one item: two businesses with the same item and opposite settings are each valued by
//          their own; a movement in one business does not hold the change in the other; a change of scope scheduled ahead counts from the
//          first movement on (disclosed in 118).
//   EP-14  ON, two issues of one site at the same time: the second waits on the site's pool lock, then finds the units gone (23514).
//   EP-15  nine single conditions of a movement (C10-REVIEW on #418), each with everything else in order, so that only the named rule can refuse:
//          the business linked to the entity on the movement's date; a definition of another family as the valuation method; an item that is not
//          stock in this business; an entity that is not active; an issue worth zero; a reversal that would empty the pool at another value; an
//          offset account that is not active; the item profile as of the movement's date, not of now; an infinite date.
// Fixture rows that no admitted writer can produce yet (legal entity, businesses, sites, locations, the method definition) are direct
// synthetic rows, disclosed here (the b04-eng-stock shape); the engine is private and is called as the owner; the item profile goes through
// C-311 after its in-test promotion (the 115 IP-15b precedent).
// Usage: node tests/b04-eng-pool-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04ep',['setter']);
const {admin,P,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const HELDCHANGE='55000:HELD: COST_SCOPE_CHANGE_HELD: the item already has stock movements in this business; changing between one cost for the business and one cost per site needs a revaluation; re-entry the revaluation card (K-141)';

const worlds=await setup({a:[...ROUTE_MEMBERS,'setter']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal')})});
const A=worlds.a,POLICY=worlds.extra.pa.policyVersionId;

// ======================================================================== structure (no marker needed)
await test('EP-01',async(o,ok)=>{
  const [c]=await admin`SELECT a.attnotnull nn, pg_get_expr(d.adbin,d.adrelid) def, format_type(a.atttypid,a.atttypmod) ty FROM pg_attribute a
    LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid='mdm.business_item_profile'::regclass AND a.attname='stock_cost_per_site'`;o.column=c;
  ok(c?.nn&&c.def===null&&c.ty==='boolean','the setting: boolean NOT NULL, no column default (the writer always states it)');
  const [k]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='mdm.business_item_profile'::regclass AND conname='bip_cost_per_site_needs_stock'`;o.check=k?.d;
  ok(k?.d==='CHECK (((NOT stock_cost_per_site) OR can_stock))','only a stock item can carry it');
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub
    FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const h of ['api._stock_pool_site(uuid,uuid,uuid,uuid)','api._business_item_has_movement(uuid,uuid,uuid)']){const f=await fn(h);o[h]=f;
    ok(f&&!f.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.reader&&!f.pub,h+': private, invoker, definer-owned, pinned search_path');}
  const e=await fn('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)');o.engine=e;
  ok(e?.def&&e.owner==='c10_definer'&&e.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!e.app&&!e.reader&&!e.pub,'the stock engine: still private, definer-owned, pinned search_path');
  const w=await fn('api.set_business_item_profile(text,uuid,jsonb,text)');o.command=w;
  ok(w?.def&&w.owner==='c10_definer'&&w.cfg==='{"search_path=pg_catalog, pg_temp"}'&&w.app&&!w.reader&&!w.pub,'C-311: same owner, ACL and pinned search_path');
  o.k1=(await admin`SELECT g.state||':'||g.handler||':'||(SELECT string_agg(h.from_migration||'->'||h.to_migration,',') FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) k FROM iam.grantable_action g WHERE g.action_key='SetBusinessItemProfile'`)[0].k;
  ok(o.k1==='SUPPORTED:set_business_item_profile:115->211','C-311: opened once, by 211 and not by 118');
  o.guards=(await admin`SELECT tgrelid::regclass::text t FROM pg_trigger WHERE tgname='guard_b04_producer' AND tgfoid='inv.guard_e2_stock_engine_insert'::regproc ORDER BY 1`).map(r=>r.t);
  ok(JSON.stringify(o.guards)===JSON.stringify(['fin.cost_layer','inv.movement','inv.stock_account']),'the producer guards of 116 are in place');
});

// ---------------------------------------------------------------- fixtures (the b04-eng-stock shape)
if(!(await admin`SELECT foundation.live_synthetic_marker() AS m`)[0].m)await provisionIsolation(admin,database);
const EA=uuid();
await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
  VALUES (${EA},${A.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+EA.slice(0,8)},'XX',now()-interval '600 days')`;
await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${A.T},'ENTITY',${EA},now()-interval '600 days')`;
// a second legal entity of the tenant, whose one period covers this month and the next: EP-09 names it, and EP-10 must not read its period
const EB=uuid();
await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
  VALUES (${EB},${A.T},1,now(),now(),'Synthetic legal entity B',NULL,'XTS','ACTIVE',${'le-'+EB.slice(0,8)},'XX',now()-interval '600 days')`;
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04ep-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04ep-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await A.grant('owner','CreateLocation');
const business=async()=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${A.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04ep-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${A.T},1,now(),now(),${Bz},${EA},${new Date('2025-01-01T00:00:00Z')},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${A.T},'BUSINESS',${EA},${Bz},${new Date('2025-01-01T00:00:00Z')},NULL)`;});
  return {id:Bz,scope:SC};};
const site=async Bz=>{const SI=uuid(),d=await decideFor(admin,A,P)('owner','CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${A.T},1,now(),now(),${Bz.id},${'ep-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P.owner},${d},${'k-ep-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const occ=async(tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;return id;};
const location=async SI=>{const L=uuid(),d=await decideFor(admin,A,P)('owner','CreateLocation'),O=await occ();
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${A.T},1,now(),now(),${SI},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now(),${P.owner},${d},${O})`;return L;};
const BA=await business(),BB=await business(),S3=await site(BB),S4=await site(BB),L3=await location(S3),L4=await location(S4),S1=await site(BA),S2=await site(BA),L1=await location(S1),L1b=await location(S1),L2=await location(S2);
const period=(s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EA}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${EA}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const N0=new Date(),first=k=>new Date(Date.UTC(N0.getUTCFullYear(),N0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(N0.getUTCFullYear(),N0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
await period(first(-1),last(0));await period(first(1),last(1));
await admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EB}::uuid,${first(0)}::date,${last(1)}::date)`;
const INV=await account('1300'),INV9=await account('1399'),GRNI=await account('2100','LIABILITY'),COGS=await account('5000','EXPENSE');
await A.grant('setter','RegisterItem');
const KG=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`)[0].id;
const regItem=async name=>(await as('setter',tx=>tx`SELECT * FROM api.register_item(${S('setter')}, ${A.T}::uuid, ${tx.json({item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:KG})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','tea','rice','bean','oil','salt','soap','ghee','milk','nuts','jam','corn','yam','pea','hay','wax','fig','oat','egg','dal','gum'])I[k]=await regItem(k);
const G=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'g','MASS',0) AS id`)[0].id;
await A.grant('setter','PublishConversion');
const conv=(tx,n,d,item)=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:G,to_uom_id:KG,numerator:n,denominator:d,rounding:'HALF_EVEN',
  effective_from:new Date(Date.now()-1000).toISOString(),...(item?{item_id:item}:{})})}, ${key('c')})`;
await as('setter',tx=>conv(tx,'1','1000'));
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  SELECT gen_random_uuid(),${A.T},1,${A.vf},${A.vf},${A.m.setter},'SetBusinessItemProfile',s,NULL,NULL,${A.vf},NULL,NULL,'ALLOW' FROM unnest(${[BA.scope,BB.scope]}::uuid[]) s`;
const body=(item,rev,over={})=>({business_id:BA.id,item_id:item,expected_revision:rev,effective_from:new Date(Date.now()+300).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,
  can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,
  stock_uom_id:KG,purchase_uom_id:KG,sales_uom_id:KG,...over});
const setProfile=(q,conn)=>as('setter',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json(q)}, ${key('p')})`.then(r=>r[0]),conn);
const stored=async item=>(await admin`SELECT revision::int r, state, stock_cost_per_site cps FROM mdm.business_item_profile WHERE business_id=${BA.id} AND item_id=${item} ORDER BY revision DESC LIMIT 1`)[0];
const OFF={stock_cost_per_site:false};   // one cost for the business has to be said (K-148); sugar says nothing and is per site
await setProfile(body(I.flour,0,OFF));await setProfile(body(I.sugar,0));await setProfile(body(I.oil,0,{stock_cost_per_site:true}));
await setProfile(body(I.salt,0,{stock_cost_per_site:true}));await setProfile(body(I.rice,0,OFF));await setProfile(body(I.bean,0,OFF));
for(const k of ['ghee','milk','nuts','jam','corn','yam','pea','hay','wax'])await setProfile(body(I[k],0,OFF));
// the second business: hay ON (the first business has it OFF, on a later revision), wax; fig: ON scheduled 200 days ahead; oat: ON
await setProfile(body(I.hay,1));await setProfile(body(I.hay,0,{business_id:BB.id,stock_cost_per_site:true}));await setProfile(body(I.wax,0,{business_id:BB.id,...OFF}));
await setProfile(body(I.fig,0,OFF));await setProfile(body(I.fig,1,{stock_cost_per_site:true,effective_from:new Date(Date.now()+200*86400000).toISOString()}));
await setProfile(body(I.oat,0,{stock_cost_per_site:true}));
// EP-15: egg and dal live, gum suspended from one hour ahead
for(const k of ['egg','dal','gum'])await setProfile(body(I[k],0));
await setProfile({business_id:BA.id,item_id:I.gum,expected_revision:1,effective_from:new Date(Date.now()+3600000).toISOString(),state:'SUSPENDED'});
const MREF=uuid();
await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${MREF},${A.T},'method_version_ref','moving-average/1',${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
// a version that has an end, moved by the fixture (replica mode: the definitions are append-only)
const MEND=uuid(),setEnd=t=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pol.registered_definition WHERE id=${MEND}`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${MEND},${A.T},'method_version_ref','moving-average/0',${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',${t})`;});
// a version that has not begun yet
const MNEXT=uuid();
await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${MNEXT},${A.T},'method_version_ref','moving-average/2',${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},${new Date(Date.now()+30*86400000).toISOString()},NULL)`;});
await sleep(1500);
// the engine, called as the owner (it runs as c10_definer)
const call=(req,original=null,tx=admin)=>occ(tx).then(o=>tx`SELECT api._post_stock_movement(${A.T}::uuid,${o}::uuid,'m1',${POLICY}::uuid,now(),${req===null?null:tx.json(req)}::jsonb,${original}::uuid) AS r`.then(r=>r[0].r));
const rq=(dir,item,loc,qty,value,over={})=>({direction:dir,entity_id:EA,business_id:over.biz??BA.id,location_id:loc,item_id:item,qty:String(qty),uom_id:KG,inventory_account_id:over.inv??INV,
  offset_account_id:dir==='RECEIPT'?GRNI:COGS,method_version_ref:over.mref??MREF,...(dir==='RECEIPT'?{value:String(value)}:{})});
const receive=(item,loc,qty,value,over,tx)=>call(rq('RECEIPT',item,loc,qty,value,over),null,tx);
const issue=(item,loc,qty,over,tx)=>call(rq('ISSUE',item,loc,qty,null,over),null,tx);
// quantity and value held by an item: in the whole business, or at one site
const held=async(item,siteId=null)=>{const [r]=await admin`SELECT coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0)::float8 q,
    coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0)::float8 v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN fin.cost_layer c ON c.movement_id=m.id
  JOIN org.location l ON l.id=a.location_id WHERE a.item_id=${item} AND (${siteId}::uuid IS NULL OR l.site_id=${siteId}::uuid)`;return r;};
const jsites=async jid=>(await admin`SELECT DISTINCT site_id FROM fin.journal_line WHERE journal_id=${jid}`).map(r=>r.site_id);

// ======================================================================== OFF: one cost for the business
await test('EP-02',async(o,ok)=>{
  o.setting=(await stored(I.flour)).cps;ok(o.setting===false,'flour: the setting is OFF, as the business said');
  await receive(I.flour,L1,'100','5000');await receive(I.flour,L2,'100','7000');
  const x=await issue(I.flour,L1,'50');o.issue=x.value;ok(Number(x.value)===3000,'an issue of 50 at site 1 is valued at the business average: 3000');
  o.pool=await held(I.flour);o.s1=await held(I.flour,S1);o.s2=await held(I.flour,S2);
  ok(o.pool.q===150&&o.pool.v===9000,'the business pool: 150 worth 9000');ok(o.s1.q===50&&o.s2.q===100,'each site keeps its own quantity: 50 and 100');
});

// ======================================================================== ON: one cost per site
await test('EP-03',async(o,ok)=>{
  o.setting=(await stored(I.sugar)).cps;ok(o.setting===true,'sugar: the setting is ON by default, its profile never named it');
  const r1=await receive(I.sugar,L1,'100','5000');const r2=await receive(I.sugar,L2,'100','7000');
  const x=await issue(I.sugar,L1,'50');o.issue=x.value;ok(Number(x.value)===2500,'an issue of 50 at site 1 is valued at site 1\'s own cost: 2500');
  o.s1=await held(I.sugar,S1);o.s2=await held(I.sugar,S2);
  ok(o.s1.q===50&&o.s1.v===2500&&o.s2.q===100&&o.s2.v===7000,'site 1 keeps 50 worth 2500, site 2 keeps 100 worth 7000');
  await receive(I.sugar,L1b,'100','9000');const y=await issue(I.sugar,L1,'30');o.second_location=y.value;
  ok(Number(y.value)===2300,'a second location of site 1 shares site 1\'s cost: 150 worth 11500, an issue of 30 is 2300');
  o.s1b=await held(I.sugar,S1);o.s2b=await held(I.sugar,S2);ok(o.s1b.q===120&&o.s1b.v===9200&&o.s2b.q===100&&o.s2b.v===7000,'site 2 is untouched by site 1\'s movements');
  o.line_sites=[await jsites(r1.journal_id),await jsites(r2.journal_id),await jsites(x.journal_id)];
  ok(o.line_sites[0].length===1&&o.line_sites[0][0]===S1&&o.line_sites[1][0]===S2&&o.line_sites[2][0]===S1,'every journal line carries the site of its movement');
  const [bal]=await admin`SELECT (sum(l.debit_base)-sum(l.credit_base))::float8 b FROM fin.journal_line l WHERE l.account_id=${INV}`;
  const [val]=await admin`SELECT sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END)::float8 v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id`;o.ledger={account:bal.b,stock:val.v};
  ok(bal.b===val.v&&val.v===9000+9200+7000,'the inventory account equals the value of all pools: 25200');
});

// ======================================================================== the member of C-311
await test('EP-04',async(o,ok)=>{
  const t1=await setProfile(body(I.tea,0));o.absent_first=(await stored(I.tea)).cps;ok(t1.revision==='1'&&o.absent_first===true,'absent on the first revision of a stock item: ON');
  await setProfile(body(I.tea,1,OFF));o.given_off=(await stored(I.tea)).cps;ok(o.given_off===false,'given false on a later revision (no movement yet): stored');
  await setProfile(body(I.tea,2));o.absent_after_off=(await stored(I.tea)).cps;ok(o.absent_after_off===false,'absent on a later revision: OFF is kept, the default does not come back');
  await setProfile(body(I.tea,3,{stock_cost_per_site:null}));o.null_after_off=(await stored(I.tea)).cps;ok(o.null_after_off===false,'null: OFF is kept too');
  await setProfile(body(I.tea,4,{stock_cost_per_site:true}));o.given=(await stored(I.tea)).cps;ok(o.given===true,'given true: stored');
  await setProfile(body(I.tea,5));o.absent_later=(await stored(I.tea)).cps;ok(o.absent_later===true,'absent on a later revision: the previous value is kept');
  await setProfile(body(I.tea,6,{stock_cost_per_site:null}));o.null_later=(await stored(I.tea)).cps;ok(o.null_later===true,'null: the previous value is kept');
  const bad=await nw(()=>setProfile(body(I.tea,7,{stock_cost_per_site:'yes'})));o.not_boolean=bad.out;ok(bad.out==='23514:item_profile_request_invalid'&&empty(bad.changed),'not a boolean: 23514, nothing written');
  const ns=await nw(()=>setProfile(body(I.soap,0,{can_stock:false,accounting_class:'EXPENSE',stock_cost_per_site:true})));o.not_stock=ns.out;
  ok(ns.out==='23514:item_profile_cost_per_site_needs_stock'&&empty(ns.changed),'ON for an item that is not stock: 23514, nothing written');
  await setProfile(body(I.soap,0,{can_stock:false,accounting_class:'EXPENSE'}));o.not_stock_absent=(await stored(I.soap)).cps;ok(o.not_stock_absent===false,'absent for an item that is not stock: off');
  const susp={business_id:BA.id,item_id:I.tea,expected_revision:7,effective_from:new Date(Date.now()+300).toISOString(),state:'SUSPENDED'};
  const sx=await nw(()=>setProfile({...susp,stock_cost_per_site:false}));o.suspension_names_it=sx.out;ok(sx.out==='23514:item_profile_request_invalid'&&empty(sx.changed),'a suspension may not name the setting');
  await setProfile(susp);const s5=await stored(I.tea);o.suspended=s5;ok(s5.r===8&&s5.state==='SUSPENDED'&&s5.cps===true,'a suspension carries the setting');
  await setProfile(body(I.tea,8));const s6=await stored(I.tea);ok(s6.r===9&&s6.state==='ACTIVE'&&s6.cps===true,'resumed without the member: still ON');
});

// ======================================================================== changing the scope
await test('EP-05',async(o,ok)=>{
  await setProfile(body(I.tea,9,{stock_cost_per_site:false}));o.before_any_movement=(await stored(I.tea)).cps;ok(o.before_any_movement===false,'before the first movement the scope can be changed back: OFF');
  await sleep(1200);await receive(I.tea,L1,'10','100');
  const a=await nw(()=>setProfile(body(I.tea,10,{stock_cost_per_site:true})));o.off_to_on=a.out;ok(a.out===HELDCHANGE&&empty(a.changed),'after a movement, OFF to ON: 55000 COST_SCOPE_CHANGE_HELD, nothing written');
  const b=await nw(()=>setProfile(body(I.sugar,1,{stock_cost_per_site:false})));o.on_to_off=b.out;ok(b.out===HELDCHANGE&&empty(b.changed),'after a movement, ON to OFF: HELD too');
  const c=await nw(()=>setProfile(body(I.flour,1,{stock_cost_per_site:true})));o.flour=c.out;ok(c.out===HELDCHANGE&&empty(c.changed),'flour, which has stock in two sites: HELD');
  const same=await setProfile(body(I.sugar,1,{stock_cost_per_site:true,roles:['RAW_MATERIAL','SELLABLE'],can_sell:true}));const s=await stored(I.sugar);o.other_settings={revision:same.revision,cps:s.cps};
  ok(same.revision==='2'&&s.cps===true,'another setting can still change on a later revision while the scope stays');
  const keep=await setProfile(body(I.flour,1));ok(keep.revision==='2'&&(await stored(I.flour)).cps===false,'a later revision that does not name the scope keeps it, with movements too');
});

// ======================================================================== per-site rules
await test('EP-06',async(o,ok)=>{
  await sleep(1200);
  await receive(I.oil,L1,'10','100');await receive(I.oil,L2,'10','200',{inv:INV9});
  o.accounts='site 1 on 1300, site 2 on 1399';ok((await held(I.oil,S1)).v===100&&(await held(I.oil,S2)).v===200,'ON: each site\'s pool starts on its own inventory account');
  const acc=await nw(()=>receive(I.oil,L1b,'1','10',{inv:INV9}));o.second_account=acc.out;
  ok(acc.out.startsWith('55000:HELD: STOCK_ACCOUNT_CHANGE_HELD')&&!acc.changed['inv.movement'],'a second inventory account inside site 1\'s pool is HELD');
  const neg=await nw(()=>issue(I.oil,L1,'11'));o.other_site_stock=neg.out;ok(neg.out==='23514:stock_negative_not_allowed'&&!neg.changed['inv.movement'],'site 1 cannot issue 11 while it holds 10, whatever site 2 holds');
  const i1=await issue(I.oil,L2,'4',{inv:INV9});ok(Number(i1.value)===80,'an issue of 4 at site 2 is valued at site 2\'s cost: 80');
  const rv=await call(null,i1.movement_id);o.reversal=rv.value;const s2=await held(I.oil,S2),s1=await held(I.oil,S1);
  ok(Number(rv.value)===80&&s2.q===10&&s2.v===200&&s1.q===10&&s1.v===100,'its reversal returns 4 worth 80 to site 2\'s pool; site 1 untouched');
  const r0=await receive(I.salt,L2,'5','50');
  await setProfile({business_id:BA.id,item_id:I.salt,expected_revision:1,effective_from:new Date(Date.now()+300).toISOString(),state:'SUSPENDED'});await sleep(600);
  const blocked=await nw(()=>receive(I.salt,L2,'1','10'));o.suspended_new=blocked.out;ok(blocked.out==='55000:ITEM_PROFILE_SUSPENDED','a suspended item takes no new movement');
  const back=await call(null,r0.movement_id);const z=await held(I.salt,S2);o.suspended_reversal=back.value;
  ok(Number(back.value)===50&&z.q===0&&z.v===0,'but its receipt can still be reversed, in the same site pool');
});

// ======================================================================== the change and the first movement never both pass
const waiters=async()=>(await admin`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND NOT l.granted AND a.datname=current_database()`)[0].n;
const until=async(f,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(50);}return false;};
await test('EP-07',async(o,ok)=>{
  await sleep(600);
  // (a) a first movement is uncommitted: the change of scope waits, then sees the movement and is HELD
  const s1=session();let change;
  try{
    await s1.begin(async tx=>{await receive(I.rice,L1,'10','100',undefined,tx);
      change=refusal(()=>setProfile(body(I.rice,1,{stock_cost_per_site:true})));
      o.change_waited=await until(async()=>await waiters()===1);});
    o.change=await change;
  }finally{await s1.end();}
  ok(o.change_waited,'while the first movement is uncommitted the change waits on the profile lock');
  ok(o.change===HELDCHANGE&&(await stored(I.rice)).cps===false,'after the movement commits the change is HELD; the scope stays OFF');
  // (b) a change of scope is uncommitted: the first movement waits, then posts under the new scope
  const w2=session();let moved,release;const gate=new Promise(r=>{release=r;});
  const hold=H.as('setter',async tx=>{await tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json(body(I.bean,1,{stock_cost_per_site:true}))}, ${key('p')})`;await gate;});
  try{
    o.change_holds_lock=await until(async()=>(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND granted AND mode='ExclusiveLock' AND objsubid=1
      AND ((classid::bigint<<32)|objid::bigint)=hashtextextended(${'mdm.business_item_profile:'+A.T+':'+BA.id+':'+I.bean},0)`)[0].n===1);
    moved=receive(I.bean,L1,'100','5000',undefined,w2).then(()=>'OK',e=>fmt(e));
    o.movement_waited=await until(async()=>await waiters()===1);
  }finally{release();}
  await hold;o.movement=await moved;await w2.end();
  ok(o.change_holds_lock&&o.movement_waited,'while the change is uncommitted the first movement waits on the profile lock');
  await sleep(600);await receive(I.bean,L2,'100','7000');const x=await issue(I.bean,L1,'50');o.issue_after=x.value;
  ok(o.movement==='OK'&&(await stored(I.bean)).cps===true&&Number(x.value)===2500,'then it posts under the new scope: per site (an issue of 50 at site 1 is 2500, not 3000)');
});

// ======================================================================== the request digest
const at=(o,slot,when,req,{policy=POLICY,original=null}={},tx=admin)=>tx`SELECT api._post_stock_movement(${A.T}::uuid,${o}::uuid,${slot},${policy}::uuid,${when}::timestamptz,${req===null?null:tx.json(req)}::jsonb,${original}::uuid) AS r`.then(r=>r[0].r);
await test('EP-08',async(o,ok)=>{
  const CONFLICT='23505:stock_effect_slot_conflict',O=await occ(),when=new Date().toISOString(),q=rq('RECEIPT',I.ghee,L1,'5','300');
  const first=await at(O,'r',when,q);
  const again=await nw(async()=>{const x=await at(O,'r',when,{...q,qty:'5.000',value:'300.00',item_id:q.item_id.toUpperCase()});return JSON.stringify({...x,replayed:first.replayed})===JSON.stringify(first)&&x.replayed?'REPLAY':'OTHER';});o.again=again.out;
  ok(first.replayed===false&&again.out==='REPLAY'&&empty(again.changed),'the same request (decimals and uuids written another way) is the replay: the same result, nothing written');
  const parts={direction:{direction:'ISSUE',value:undefined},entity_id:{entity_id:uuid()},business_id:{business_id:uuid()},location_id:{location_id:L2},item_id:{item_id:I.milk},qty:{qty:'5.000000000001'},
    uom_id:{uom_id:G},inventory_account_id:{inventory_account_id:INV9},offset_account_id:{offset_account_id:COGS},method_version_ref:{method_version_ref:uuid()},value:{value:'300.00000001'}};
  o.changed={};for(const [k,c] of Object.entries(parts)){const x=await nw(()=>at(O,'r',when,JSON.parse(JSON.stringify({...q,...c}))));o.changed[k]=x.out;ok(x.out===CONFLICT&&empty(x.changed),'changed '+k+': 23505, nothing written');}
  const ds=await nw(()=>at(O,'r',new Date(Date.parse(when)+1).toISOString(),q));ok(ds.out===CONFLICT,'a changed date: 23505');
  const po=await nw(()=>at(O,'r',when,q,{policy:uuid()}));ok(po.out===CONFLICT,'a changed policy version: 23505');
  const rv=await nw(()=>at(O,'r',when,null,{original:first.movement_id}));ok(rv.out===CONFLICT,'a reversal in the slot of a movement: 23505');
  const other=await receive(I.ghee,L1,'2','120'),OR=await occ(),wr=new Date().toISOString(),r1=await at(OR,'r',wr,null,{original:first.movement_id});
  const r2=await nw(async()=>{const x=await at(OR,'r',wr,null,{original:first.movement_id});return x.movement_id===r1.movement_id&&x.replayed?'REPLAY':'OTHER';});
  const ro=await nw(()=>at(OR,'r',wr,null,{original:other.movement_id}));o.reversal=[r2.out,ro.out];
  ok(r2.out==='REPLAY'&&empty(r2.changed)&&ro.out===CONFLICT&&empty(ro.changed),'a retried reversal is the replay; the same slot for another original is 23505');
  const OG=await occ(),wg=new Date().toISOString();await at(OG,'r',wg,{...q,qty:'1',value:'60'});const grams=await nw(()=>at(OG,'r',wg,{...q,qty:'1000',uom_id:G,value:'60'}));o.other_unit=grams.out;
  ok(grams.out===CONFLICT&&empty(grams.changed),'1000 g for 1 kg is another request: 23505');
  const [d]=await admin`SELECT count(*)::int n, count(DISTINCT request_digest)::int dd, bool_and(request_digest ~ '^[0-9a-f]{64}$') hex FROM inv.movement`;o.digests=d;
  ok(d.hex&&d.dd===d.n,'every movement stores the digest of its own request');
  // a conversion whose transaction is still open while the movement is written: the retry after its commit is the same movement
  let release;const gate=new Promise(r=>{release=r;});let opened;const isOpen=new Promise(r=>{opened=r;});
  const pub=refusal(()=>as('setter',async tx=>{await conv(tx,'2','1000',I.milk);opened();await gate;}));
  try{await Promise.race([isOpen,pub]);const OC=await occ(),wc=new Date().toISOString(),qc={...rq('RECEIPT',I.milk,L1,'1000','40'),uom_id:G};
    const m=await at(OC,'r',wc,qc);release();o.publish=await pub;
    const t=await nw(async()=>{const x=await at(OC,'r',wc,qc);return [x.movement_id===m.movement_id,x.qty,x.replayed].join();});const h=await nw(()=>at(OC,'r',wc,{...qc,qty:'500'}));o.open_conversion=[m.qty,t.out,h.out];
    ok(o.publish==='OK'&&m.qty==='1'&&t.out==='true,1,true'&&empty(t.changed),'the movement read 1 kg; after the open conversion commits its retry still returns it');
    ok(h.out===CONFLICT&&empty(h.changed),'half the quantity, which the new conversion turns into the same 1 kg, is 23505 and never the replay');
  }finally{release();}
});

// ======================================================================== the movement and its journal are one thing
await test('EP-09',async(o,ok)=>{
  const jr=(oc,slot,lines,original=null)=>admin`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${oc}::uuid,'FIN_JOURNAL',${slot},${POLICY}::uuid,now(),${lines===null?null:admin.json(lines)}::jsonb,${original}::uuid) AS id`.then(r=>r[0].id);
  const line=(a,side,x)=>({account_id:a,business_id:BA.id,site_id:S1,side,transaction_amount:x,currency:'XTS',fx_rate:'1'}),pair=[line(INV,'DEBIT','100'),line(GRNI,'CREDIT','100')];
  const m=await receive(I.nuts,L1,'10','100');
  const O1=await occ(),alone=await nw(()=>jr(O1,'books-only',null,m.journal_id));o.reverse_alone=alone.out;
  ok(alone.out==='23514:journal_reversal_of_stock_movement'&&empty(alone.changed),'the journal of a movement cannot be reversed alone: 23514, nothing written');
  const inSlot=await nw(()=>jr(O1,'inv.movement:m1',pair));o.post_in_slot=inSlot.out;ok(inSlot.out==='23514:journal_slot_of_stock_movement'&&empty(inSlot.changed),'nor can a writer post in the slot of a movement');
  const rvSlot=await nw(()=>jr(O1,'inv.movement:m1',null,m.journal_id));o.reverse_in_slot=rvSlot.out;ok(rvSlot.out==='23514:journal_slot_of_stock_movement'&&empty(rvSlot.changed),'nor reverse it from such a slot');
  const after=await refusal(()=>admin.begin(async tx=>{const oc=await occ(tx);const y=await receive(I.nuts,L1,'1','10',undefined,tx);const f=()=>tx`SELECT coalesce(current_setting('c10.e2_stock_engine',true),'') f`.then(r=>r[0].f);
    o.flag=[await f()];await call(null,y.movement_id,tx);o.flag.push(await f());await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${oc}::uuid,'FIN_JOURNAL','x',${POLICY}::uuid,now(),NULL::jsonb,${m.journal_id}::uuid)`;}));o.after_a_movement=after;
  ok(o.flag.join('|')==='|'&&after==='23514:journal_reversal_of_stock_movement','also right after a stock movement and a reversal in the same transaction: the engine\'s session setting does not stay on');
  // the engine's session setting, set by hand, opens nothing; nor does another effect kind or another entity on the movement's own occurrence
  const [mo]=await admin`SELECT occurrence_id oc FROM inv.movement WHERE id=${m.movement_id}`;
  const forged=(oc,kind,ent,slot,lines,original=null)=>nw(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.e2_stock_engine','1',true)`;
    await tx`SELECT api._post_native_journal(${A.T}::uuid,${ent}::uuid,${oc}::uuid,${kind},${slot},${POLICY}::uuid,now(),${lines===null?null:tx.json(lines)}::jsonb,${original}::uuid)`;}));
  const SLOT='23514:journal_slot_of_stock_movement',f={alone:await forged(O1,'FIN_JOURNAL',EA,'books-only',null,m.journal_id),free_slot:await forged(O1,'FIN_JOURNAL',EA,'inv.movement:m1',pair),
    reversal_free_slot:await forged(O1,'FIN_JOURNAL',EA,'inv.movement:m1',null,m.journal_id),other_kind:await forged(mo.oc,'OTHER',EA,'inv.movement:m1',pair),
    other_entity:await forged(mo.oc,'FIN_JOURNAL',EB,'inv.movement:m1',pair),own_slot:await forged(mo.oc,'FIN_JOURNAL',EA,'inv.movement:m1',null,m.journal_id),
    other_slot:await forged(mo.oc,'FIN_JOURNAL',EA,'inv.movement:m2',null,m.journal_id)};
  o.forged=Object.fromEntries(Object.entries(f).map(([k,v])=>[k,v.out]));
  ok(f.alone.out==='23514:journal_reversal_of_stock_movement'&&[f.free_slot,f.reversal_free_slot,f.other_kind,f.other_entity,f.other_slot].every(x=>x.out===SLOT)&&f.own_slot.out==='23505:journal_effect_slot_conflict'
    &&Object.values(f).every(x=>empty(x.changed)),'with the engine\'s session setting set by hand, all of it is still refused, nothing written');
  const back=await call(null,m.movement_id),z=await held(I.nuts);o.stock_reversal=back.value;ok(Number(back.value)===100&&z.q===0&&z.v===0,'the movement itself is reversed with its journal: 0 units worth 0');
  const O2=await occ(),j=await jr(O2,'plain',pair),O3=await occ(),rj=await nw(()=>jr(O3,'plain-back',null,j));o.plain=rj.changed;
  ok(rj.changed['fin.journal']===1&&rj.changed['fin.journal_line']===2,'a journal that is no stock movement is posted and reversed as before');
});

// ======================================================================== a movement dated by mistake into a later period
const next=new Date(Date.UTC(N0.getUTCFullYear(),N0.getUTCMonth()+1,10,10)).toISOString();
const dated=(item,dir,qty,value,when,tx=admin)=>occ(tx).then(oc=>at(oc,'m1',when,rq(dir,item,L1,qty,value),{},tx));
await test('EP-10',async(o,ok)=>{
  const BACK='55000:HELD: STOCK_BACKDATED_HELD: the pool already holds a movement in a later fiscal period; a movement dated into an earlier period would need its valuation recomputed (K-141)';
  await receive(I.jam,L1,'10','100');const wrong=await dated(I.jam,'RECEIPT','5','90',next);
  o.period_ids=(await admin`SELECT count(DISTINCT period_id)::int n FROM fin.journal WHERE id IN (${wrong.journal_id},(SELECT j.id FROM fin.journal j JOIN inv.movement m ON m.occurrence_id=j.occurrence_id JOIN inv.stock_account a ON a.id=m.to_account_id WHERE a.item_id=${I.jam} ORDER BY m.created_at LIMIT 1))`)[0].n;
  ok(o.period_ids===2,'the mistaken receipt is in a later period');
  const held1=await nw(()=>issue(I.jam,L1,'4'));o.held=held1.out;ok(held1.out===BACK&&!held1.changed['inv.movement'],'while it stands, today\'s issue is HELD');
  const rv=await at(await occ(),'m1',next,null,{original:wrong.movement_id});ok(Number(rv.value)===90,'the mistaken receipt is reversed, dated like it');
  const x=await issue(I.jam,L1,'4'),p=await held(I.jam);o.after=[x.value,p];ok(Number(x.value)===40&&p.q===6&&p.v===60,'after the reversal today\'s issue runs, at the true cost: 4 worth 40, 6 worth 60 left');
  // an issue of this period, reversed in the next one: this period ends without the units, so it may not issue them again
  await receive(I.yam,L1,'10','100');const i1=await issue(I.yam,L1,'10');await at(await occ(),'m1',next,null,{original:i1.movement_id});
  const twice=await nw(()=>issue(I.yam,L1,'10')),more=await nw(()=>receive(I.yam,L1,'1','10'));o.across=[twice.out,more.out];
  ok(twice.out===BACK&&more.out===BACK&&!twice.changed['inv.movement']&&!more.changed['inv.movement'],'an issue reversed in the next period still holds this one: a second issue of the same units is HELD');
  const [e]=await admin`SELECT sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END)::float8 q, sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END)::float8 v
    FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN fin.cost_layer c ON c.movement_id=m.id WHERE a.item_id=${I.yam} AND m.occurred_at<${first(1)+'T00:00:00Z'}::timestamptz`;o.period_end=e;
  ok(e.q===0&&e.v===0,'this period ends at 0 units worth 0');
  const n1=await dated(I.yam,'ISSUE','10',null,next);ok(Number(n1.value)===100,'the units are issued in the period that has them: 100');
  await dated(I.jam,'RECEIPT','1','10',next);const h2=await nw(()=>issue(I.jam,L1,'1'));o.standing=h2.out;ok(h2.out===BACK,'a later movement that stands still holds the earlier period');
});

// ======================================================================== the end of a method version
await test('EP-11',async(o,ok)=>{
  const CHANGE='55000:HELD: STOCK_METHOD_CHANGE_HELD: the pool holds movements valued under another method version; a change of valuation method needs its own revaluation card',OUT='23514:stock_method_not_in_force';
  const old={mref:MEND};await setEnd(null);const r0=await receive(I.corn,L1,'10','100',old);await setEnd(new Date(Date.now()-500).toISOString());
  const i1=await issue(I.corn,L1,'4',old);await receive(I.corn,L1,'4','80',old);const p=await held(I.corn);o.goes_on=[i1.value,p];
  ok(Number(i1.value)===40&&p.q===10&&p.v===140,'the version has ended: the pool that holds units still issues and receives under it');
  const ch=await nw(()=>issue(I.corn,L1,'1'));o.other_version=ch.out;ok(ch.out===CHANGE&&!ch.changed['inv.movement'],'another version on a pool that holds units: HELD');
  const nw1=await nw(()=>receive(I.bean,L1b,'1','10',old));o.other_pool=nw1.out;ok(nw1.out===OUT,'the ended version on a pool that is on another one: 23514');
  await issue(I.corn,L1,'10',old);const z=await held(I.corn);ok(z.q===0&&z.v===0,'emptied');
  const again=await nw(()=>receive(I.corn,L1,'1','10',old));o.restart_old=again.out;ok(again.out===OUT&&!again.changed['inv.movement'],'an empty pool cannot start again on an ended version: 23514');
  const s=await receive(I.corn,L1,'2','50');ok(Number(s.value)===50,'it starts again on the version in force');
  const x=await issue(I.corn,L1,'1');o.new_average=x.value;ok(Number(x.value)===25,'and values its units alone: 1 of 2 worth 50 is 25');
  const rv=await nw(()=>call(null,i1.movement_id));o.reversal_across=rv.out;ok(rv.out===CHANGE&&!rv.changed['inv.movement'],'a reversal of a movement of the old version into it: HELD');
  const early=await nw(()=>receive(I.pea,L1,'1','10',{mref:MNEXT}));o.not_begun=early.out;ok(early.out===OUT&&!early.changed['inv.movement'],'a version that has not begun: 23514');
  await setEnd(null);await receive(I.pea,L1,'10','100',old);const e1=await issue(I.pea,L1,'10',old);await setEnd(new Date(Date.now()-500).toISOString());
  await call(null,e1.movement_id);const g1=await receive(I.pea,L1,'1','10',old),g2=await nw(()=>receive(I.pea,L1,'1','10'));o.brought_back=[g1.value,g2.out];
  ok(Number(g1.value)===10&&g2.out===CHANGE,'a reversed issue brings the units back under their old version: the pool goes on with it, the version in force waits until it is empty');
  o.kept=(await admin`SELECT count(*)::int n FROM inv.movement WHERE id=${r0.movement_id}`)[0].n;ok(o.kept===1,'nothing of the old version is changed');
});

// ======================================================================== the clock stepped back
await test('EP-12',async(o,ok)=>{
  await receive(I.rice,L1b,'1','10');
  const ROLL=new Error('rollback');
  await admin.begin(async tx=>{
    await tx`SET LOCAL session_replication_role=replica`;
    // the latest movement of the pool, in another room of the site, was written when the clock was an hour ahead
    const [l]=await tx`UPDATE inv.movement SET created_at=created_at+interval '1 hour', updated_at=updated_at+interval '1 hour' WHERE id=(SELECT m.id FROM inv.movement m JOIN inv.stock_account a ON a.id=m.to_account_id
      WHERE a.item_id=${I.rice} AND a.location_id=${L1b} ORDER BY m.created_at DESC LIMIT 1) RETURNING id, created_at`;
    await tx`SET LOCAL session_replication_role=origin`;
    const x=await receive(I.rice,L1,'1','10',undefined,tx),y=await receive(I.rice,L1,'1','10',undefined,tx);
    o.steps=(await tx`SELECT array_agg((extract(epoch FROM m.created_at-l.created_at)*1000000)::int ORDER BY m.created_at) d FROM inv.movement m, inv.movement l WHERE l.id=${l.id} AND m.id IN (${x.movement_id},${y.movement_id})`)[0].d;
    throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  ok(JSON.stringify(o.steps)==='[1,2]','the next two movements, in another room, are timed 1 and 2 microseconds after it');
});

// ======================================================================== one business, one item
await test('EP-13',async(o,ok)=>{
  const b={biz:BB.id};
  await receive(I.hay,L1,'100','5000');await receive(I.hay,L2,'100','7000');await receive(I.hay,L3,'100','5000',b);await receive(I.hay,L4,'100','7000',b);
  const x=await issue(I.hay,L1,'50'),y=await issue(I.hay,L3,'50',b);o.issues=[x.value,y.value];
  ok(Number(x.value)===3000&&Number(y.value)===2500,'the same item, OFF in one business (3000) and ON in the other (2500)');
  await receive(I.wax,L3,'10','100',b);const c=await setProfile(body(I.wax,1,{stock_cost_per_site:true}));o.free=(await stored(I.wax)).cps;
  ok(c.revision==='2'&&o.free===true,'a movement in the other business does not hold the change here');
  const h=await nw(()=>setProfile(body(I.wax,1,{business_id:BB.id,stock_cost_per_site:true})));o.held=h.out;ok(h.out===HELDCHANGE&&empty(h.changed),'and holds it there');
  await receive(I.fig,L1,'100','5000');await receive(I.fig,L2,'100','7000');const z=await issue(I.fig,L1,'50');o.scheduled=z.value;
  ok(Number(z.value)===2500,'ON scheduled 200 days ahead before the first movement: per site from the first movement on');
});

// ======================================================================== two issues of one site at the same time
await test('EP-14',async(o,ok)=>{
  await receive(I.oat,L1,'10','100');const s1=session(),s2=session();let second;
  try{
    await s1.begin(async tx=>{await issue(I.oat,L1,'8',undefined,tx);
      second=issue(I.oat,L1,'8',undefined,s2).then(()=>'OK',e=>fmt(e));
      o.second_waited=await until(async()=>await waiters()===1);});
    o.second=await second;
  }finally{await s1.end();await s2.end();}
  const p=await held(I.oat,S1);o.pool=p;ok(o.second_waited&&o.second==='23514:stock_negative_not_allowed','ON: the second issue waits on the pool lock of the site, then finds 2 left');
  ok(p.q===2&&p.v===20,'2 worth 20 stay');
});

// ======================================================================== nine single conditions, each alone
const ROLL15=new Error('rollback');
const rolledBack=async f=>{try{await admin.begin(async tx=>{await f(tx);throw ROLL15;});}catch(e){if(e!==ROLL15)throw e;}};
await test('EP-15',async(o,ok)=>{
  // a world in which the same receipt is taken first, then one stored fact is changed (as the owner, rolled back) and it is refused
  const changed=async(label,want,change,go)=>{let before,after,n;await rolledBack(async tx=>{
      const count=async()=>(await tx`SELECT count(*)::int n FROM inv.movement`)[0].n;
      before=await refusal(()=>tx.savepoint(s=>receive(I.egg,L1,'1','10',undefined,s).then(()=>{throw ROLL15;})).catch(e=>{if(e!==ROLL15)throw e;}));
      const extra=await change(tx);n=await count();after=await refusal(()=>tx.savepoint(s=>go(s,extra)));n=await count()-n;});
    o[label]=after;ok(!/^(23|42|55|C1)/.test(String(before))&&after===want&&n===0,label+': '+want+'; the same receipt before the change is taken');};
  const replica=(tx,f)=>tx`SET LOCAL session_replication_role=replica`.then(f).then(()=>tx`SET LOCAL session_replication_role=origin`);
  await changed('the business left the entity an hour ago','23514:stock_business_not_of_entity',
    tx=>replica(tx,()=>tx`UPDATE org.business_entity SET valid_to=now()-interval '1 hour' WHERE business_id=${BA.id}`),s=>receive(I.egg,L1,'1','10',undefined,s));
  await changed('the legal entity is not active','23514:stock_business_not_of_entity',
    tx=>replica(tx,()=>tx`UPDATE org.legal_entity SET state='SUSPENDED' WHERE id=${EA}`),s=>receive(I.egg,L1,'1','10',undefined,s));
  await changed('the offset account is not active','23514:stock_account_invalid',
    tx=>replica(tx,()=>tx`UPDATE fin.account SET state='INACTIVE' WHERE id=${GRNI}`),s=>receive(I.egg,L1,'1','10',undefined,s));
  await changed('a definition of another family as the method','23514:stock_method_not_in_force',
    async tx=>{const id=uuid();await replica(tx,()=>tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (${id},${A.T},'method_ref','other/1',${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`);return id;},(s,id)=>receive(I.egg,L1,'1','10',{mref:id},s));
  // soap is ACTIVE in this business and not kept as stock (EP-04)
  const ns=await nw(()=>receive(I.soap,L1,'1','10'));o.not_stock=ns.out;ok(ns.out==='23514:stock_item_not_stockable'&&!ns.changed['inv.movement'],'an item that is not stock in this business: 23514, nothing written');
  // 1000 units worth 0.00000001 together: one of them rounds to nothing
  await receive(I.egg,L1,'1000','0.00000001');const zero=await nw(()=>issue(I.egg,L1,'1'));o.zero_value=zero.out;
  ok(zero.out==='55000:HELD: STOCK_ZERO_VALUE_HELD: an issue valued at zero needs the undecided rounding account (K-141)'&&!zero.changed['inv.movement'],'an issue worth zero: HELD, nothing written');
  // 10 at 100 and 10 at 200, 10 issued at 150: the 10 left are worth 150, and taking the first receipt back at 100 would leave 50 on no unit
  const r1=await receive(I.dal,L1,'10','100');await receive(I.dal,L1,'10','200');const i1=await issue(I.dal,L1,'10');
  const rv=await nw(()=>call(null,r1.movement_id)),p=await held(I.dal);o.reversal=[i1.value,rv.out,p];
  ok(Number(i1.value)===150&&rv.out==='55000:HELD: STOCK_REVERSAL_REVALUE_HELD: the pool can no longer absorb this receipt at its own value; a revaluation is K-141'&&!rv.changed['inv.movement']&&p.q===10&&p.v===150,
    'a reversal that would empty the pool at another value: HELD, 10 worth 150 stay');
  // gum: suspended from an hour ahead; today it moves, dated next month it does not
  const g0=await receive(I.gum,L1,'1','10'),g1=await nw(()=>dated(I.gum,'RECEIPT','1','10',next));o.profile_date=[g0.value,g1.out];
  ok(Number(g0.value)===10&&g1.out==='55000:ITEM_PROFILE_SUSPENDED'&&!g1.changed['inv.movement'],'the profile of the movement\'s date decides, not the one of now');
  o.infinite=[];for(const when of ['infinity','-infinity']){const x=await nw(()=>occ().then(oc=>admin`SELECT api._post_stock_movement(${A.T}::uuid,${oc}::uuid,'m1',${POLICY}::uuid,${when}::text::timestamptz,${admin.json(rq('RECEIPT',I.egg,L1,'1','10'))}::jsonb,NULL::uuid)`));
    o.infinite.push(x.out);ok(x.out==='23514:stock_request_invalid'&&!x.changed['inv.movement'],when+': 23514, nothing written');}
});

await finish('b04_ep_postgres');
