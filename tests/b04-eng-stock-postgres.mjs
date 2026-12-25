// B04 engine E2 (card #170, migration 116 PROVISIONAL): the native stock engine api._post_stock_movement, receipt key b04_es_postgres.
// The H-21.5 engine integrity suite for the stock part (C10-OWNER-MASTER H-20.3, H-21.2(a), H-21.4 E2, H-21.5; MC07 Directive 05 item 3). Real
// PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, slice key es).
//   ES-01  structure and authority: the engine is a private SECURITY DEFINER function owned by c10_definer with a pinned search_path, no app,
//          reader or PUBLIC EXECUTE, no K-1 / K-5 row; the producer guard is SECURITY INVOKER; exactly stock_account, movement and cost_layer
//          lost their hold, and movement_reversal by 123 (stock_lot, custody_record, reservation, reservation_event and the other costing tables
//          keep theirs); ReverseStockMovement is admitted by 123, the other stock commands keep their HELD K-1 rows and no K-5 row.
//   ES-02  unarmed database: an invalid request is 23514 first; a valid one is 55000 STOCK_NOT_ADMITTED; nothing written.
//   ES-03  the moving-average worked example in one pool: receive 100 at 50 and 100 at 70, issue 50: 3000 issued, 150 units worth 9000 left;
//          each call writes exactly one movement, one cost layer and one two-line balanced journal (and the stock account once); the journal is
//          Dr inventory / Cr offset for a receipt and Dr offset / Cr inventory for an issue; every line carries the location's business and site.
//   ES-04  exact conversion into the stock unit: grams to kilograms through the generic conversion, an item's own conversion before the generic
//          one, a result with more than 12 places refused (never rounded), a missing conversion refused, nothing written.
//   ES-05  no negative stock: an issue above on-hand is refused (23514), with the profile's negative_stock_allowed it stays HELD (K-141); an issue
//          of exactly the remaining quantity takes exactly the remaining value (no residue), half-up at 8 places otherwise; a partial issue that would take the whole
//          pool value (units left worth zero) is HELD; valued in commit
//          order, a movement dated into an earlier fiscal period than the pool's latest movement is HELD.
//   ES-06  concurrent last-stock contention: while one transaction holds the last units, a second issue waits on the pool lock and is refused
//          when the first commits; five concurrent issues of 3 against 10 on hand: exactly three commit; the pool never goes below zero.
//   ES-07  single effect on retry: the same request returns the same movement, layer and journal and writes nothing (also two concurrent
//          callers); a changed basis for the same slot is 23505; one journal per movement slot.
//   ES-08  business, site and tenant isolation: a location of another business, a business not linked to the entity, an unprofiled or unknown
//          item, another tenant's location: refused; each business is its own pool; a location can never issue more than it holds, whatever
//          its business pool holds, and issues at the business moving average; the definer in another tenant's context sees nothing.
//   ES-09  period and accounts: no period, a CLOSED period, an inactive account, an account of another entity, an inventory account that is not
//          an ASSET: refused, nothing written (the movement written before the journal's refusal does not survive).
//   ES-10  reversal by link only: an issue reversed returns its units at their issued value; a receipt reversed; one reversal per movement; a
//          reversal of a reversal, an unknown original refused; the journal reversal mirrors every line; a receipt the pool can no longer absorb
//          at its own value, or that would leave units worth zero (MC07 review 8002762981), stays HELD; replay of a reversal.
//          ES-10 also runs invariants over a seeded sequence of 60 receipts, issues and linked reversals at two sites: after every step the pool and each
//          location are never negative, quantity is zero exactly when value is zero, a refusal writes nothing, the inventory account's
//          journal lines equal the pool value, and every journal stays balanced.
//   ES-11  rollback after each side fails, checked by an independent observer session: the journal side refused after the stock rows were
//          written; the stock side refused after the caller's own journal in the same transaction; a later caller failure after both; while the
//          transaction is open the observer sees nothing, after it nothing; REPEATABLE READ refused before any write.
//   ES-12  one writer per effect: the owner, the definer without the engine flag and the app role cannot insert a stock account, movement or
//          cost layer; rows cannot be updated or deleted.
//   ES-13  synthetic never promoted: with the marker dead or in a copied database the engine refuses 55000 and no stock account, movement or
//          cost layer is visible to the definer; a tenant not ACTIVE is refused.
//   ES-14  request shape: malformed direction, uuid, quantity (zero, more than 12 places), value (missing on a receipt, present on an issue,
//          more than 8 places), unknown key, slot, both or neither of request and original: 23514, nothing written.
//   ES-15  tracked items and FEFO stay held: no stock account carries a lot; a LOT / expiry profile cannot be stored (115); the engine refuses any
//          tracking other than BULK with STOCK_TRACKING_HELD before any write.
//   ES-16  NOT_RUN with re-entry: the H-21.5 items that need the public stock command (authorization before field refusal, one audit row per
//          command, FEFO allocation over lots).
// Fixture rows that no admitted writer can produce yet (legal entities, businesses, sites, locations, the method_version_ref definition) are
// direct synthetic rows, disclosed here; units, items and conversions go through their own writers, the item profile through C-311 after its
// in-test promotion (the 115 IP-15b precedent).
// Usage: node tests/b04-eng-stock-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database] = process.argv;
const H=await harness('b04es',['clerk','setter','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const same=(c,want)=>JSON.stringify(Object.entries(c).sort())===JSON.stringify(Object.entries(want).sort());
const ROLL=new Error('rollback');
const rolledBack=async f=>{try{await admin.begin(async tx=>{await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};
const rolledBackValue=async f=>{let v;await rolledBack(async tx=>{v=await f(tx);});return v;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const num=v=>Number(v);

const worlds=await setup({a:[...ROUTE_MEMBERS,'clerk','setter'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal'),pb:await H.routePolicy(o.b,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId,POLICY_B=worlds.extra.pb.policyVersionId;
const R={
  unarmed:'55000:HELD: STOCK_NOT_ADMITTED: the native stock engine moves stock only inside a live synthetic isolation context (H-21.2, H-20.3)',
  invalid:'23514:stock_request_invalid',negative:'23514:stock_negative_not_allowed',conflict:'23505:stock_effect_slot_conflict',
  negheld:'55000:HELD: NEGATIVE_STOCK_HELD: negative stock with its pending cost stays held even where the profile allows it (K-141 undecided)',
  guard:t=>`55000:HELD: ${t} is produced only by its B04 ${t==='fin.cost_layer'?'S10':'S4'} writer (D-30)`,
  early:'23514:stock_reversal_before_original',
  account:'55000:HELD: STOCK_ACCOUNT_CHANGE_HELD: the pool is carried on another inventory account; moving it needs its own reclassification card',
  revalue:'55000:HELD: STOCK_REVERSAL_REVALUE_HELD: the pool can no longer absorb this receipt at its own value; a revaluation is K-141',
};
const STOCK=['inv.stock_account','inv.movement','fin.cost_layer'];

// ======================================================================== structure (no marker needed)
await test('ES-01',async(o,ok)=>{
  const [f]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.oid='api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)'::regprocedure`;
  o.engine=f;ok(f?.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.vol==='v','engine: definer-owned SECURITY DEFINER, pinned search_path');
  ok(f&&!f.app&&!f.reader&&!f.pub&&f.definer,'engine: no app, reader or PUBLIC EXECUTE');
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler IN ('_post_stock_movement','post_stock_movement')`)[0].n;ok(o.k1===0,'no K-1 row: the engine is not a command');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE handler_migration='116'`)[0].n;ok(o.k5===0,'no K-5 row from 116');
  const [g]=await admin`SELECT p.prosecdef def, p.proconfig::text cfg FROM pg_proc p WHERE p.oid='inv.guard_e2_stock_engine_insert()'::regprocedure`;
  ok(g&&!g.def&&g.cfg==='{"search_path=pg_catalog, pg_temp"}','the producer guard is SECURITY INVOKER with a pinned search_path');
  o.holds=Object.fromEntries((await admin`SELECT c.conrelid::regclass::text t, count(*)::int n FROM pg_constraint c WHERE c.conname LIKE '%\_unadmitted'
      AND c.conrelid::regclass::text IN ('inv.stock_lot','inv.stock_account','inv.custody_record','inv.movement','inv.movement_reversal','inv.reservation','inv.reservation_event',
        'fin.cost_layer','fin.actual_cost_pool','fin.cost_allocation_line','fin.cost_allocation_source_line','fin.landed_cost_basis','fin.period_allocation_schedule','fin.period_allocation_line')
      GROUP BY 1 ORDER BY 1`).map(r=>[r.t,r.n]));
  ok(JSON.stringify(Object.keys(o.holds))===JSON.stringify(['fin.actual_cost_pool','fin.cost_allocation_line','fin.cost_allocation_source_line','fin.landed_cost_basis',
    'fin.period_allocation_line','fin.period_allocation_schedule','inv.custody_record','inv.reservation','inv.reservation_event','inv.stock_lot']),
    'exactly stock_account, movement and cost_layer (116) and movement_reversal (123) lost their hold; every other stock and costing table keeps it');
  o.guards=(await admin`SELECT tgrelid::regclass::text t FROM pg_trigger WHERE tgname='guard_b04_producer' AND tgfoid='inv.guard_e2_stock_engine_insert'::regproc ORDER BY 1`).map(r=>r.t);
  ok(JSON.stringify(o.guards)===JSON.stringify(['fin.cost_layer','inv.movement','inv.stock_account']),'the producer guard sits on the three opened tables');
  o.cmds=(await admin`SELECT action_key k, state, (SELECT count(*)::int FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g
      WHERE action_key IN ('IssueStock','ConfirmReceipt','ReverseStockMovement','ReserveStock','DispatchStock','MoveStockWithinSite') ORDER BY 1`);
  ok(o.cmds.length===6&&o.cmds.every(c=>['ReverseStockMovement','IssueStock'].includes(c.k)?c.state==='SUPPORTED'&&c.k5===1:c.state==='HELD'&&c.k5===0),'ReverseStockMovement (121) and IssueStock (127) are admitted; the other stock commands stay HELD with no K-5 row');
  o.rows=(await admin`SELECT (SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.cost_layer) c,(SELECT count(*)::int FROM inv.stock_account) a`)[0];
  ok(o.rows.m===0&&o.rows.c===0&&o.rows.a===0,'no stock row yet');
});

// fixtures that need no marker: legal entities, businesses (linked to an entity from a date), sites, locations, occurrences
const entity=async(T)=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${T},'ENTITY',${E},now()-interval '600 days')`;return E;};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04es-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04es-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const business=async(X,E,since='2025-01-01T00:00:00Z')=>{const Bz=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04es-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date(since)},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${X.T},'BUSINESS',${E},${Bz},${new Date(since)},NULL)`;});
  return Bz;};
const site=async(X,who,Bz)=>{const SI=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now(),now(),${Bz},${'es-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P[who]},${d},${'k-es-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const occ=async(T=A.T,tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.clerk},now(),now(),'RECORDED')`;return id;};
const location=async(X,who,SI)=>{const L=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation'),O=await occ(X.T);
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now(),now(),${SI},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now(),${P[who]},${d},${O})`;return L;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);
const BA=await business(A,EA),SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA),LA=await location(A,'owner',SA),LA2=await location(A,'owner',SA2);
const BA2=await business(A,EA),SB2=await site(A,'owner',BA2),LB2=await location(A,'owner',SB2);       // a second business of the same entity
const BX=await business(A,EA2),SX=await site(A,'owner',BX),LX=await location(A,'owner',SX);           // a business of another entity
const BB=await business(B,EB),SB=await site(B,'other',BB),LB=await location(B,'other',SB);

// the engine, called as the owner (it runs as c10_definer)
let AT0=new Date();let tick=0;const at=()=>new Date(AT0.getTime()+(++tick)*60_000).toISOString();
let ctx={};
const call=({T=A.T,o,slot='m1',policy=POLICY,when,req,original=null},tx=admin)=>
  tx`SELECT api._post_stock_movement(${T}::uuid,${o}::uuid,${slot}::text,${policy}::uuid,${when??at()}::timestamptz,${req===null?null:tx.json(req)}::jsonb,${original}::uuid) AS r`.then(r=>r[0].r);
const rq=(dir,qty,over={})=>({direction:dir,entity_id:over.E??EA,business_id:over.B??BA,location_id:over.L??LA,item_id:over.item??ctx.flour,qty:String(qty),uom_id:over.uom??ctx.U.kg,
  inventory_account_id:over.inv??ctx.INV,offset_account_id:over.off??(dir==='RECEIPT'?ctx.GRNI:ctx.COGS),method_version_ref:over.mref??ctx.MREF,
  ...(dir==='RECEIPT'?{value:String(over.value)}:{}),...(over.extra??{})});
const receive=(qty,value,o2={},tx=admin)=>occ(o2.T??A.T,tx).then(o=>call({o,slot:o2.slot??'m1',when:o2.when,T:o2.T,policy:o2.policy,req:rq('RECEIPT',qty,{...o2,value})},tx));
const issue=(qty,o2={},tx=admin)=>occ(o2.T??A.T,tx).then(o=>call({o,slot:o2.slot??'m1',when:o2.when,T:o2.T,policy:o2.policy,req:rq('ISSUE',qty,o2)},tx));
const pool=async({E=EA,Bz=BA,item})=>(await admin`SELECT coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0)::text q,
    coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0)::text v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN fin.cost_layer c ON c.movement_id=m.id
  JOIN org.location l ON l.id=a.location_id JOIN org.site s ON s.id=l.site_id WHERE a.title_entity_id=${E} AND s.business_id=${Bz} AND a.item_id=${item??ctx.flour}`)[0];
const seen=async T=>admin.begin(async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${T},true)`;
  return (await t`SELECT (SELECT count(*)::int FROM inv.stock_account) a,(SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.cost_layer) c`)[0];});

// ======================================================================== unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('ES-02',async(o,ok)=>{
  o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const o1=uuid(),valid={direction:'ISSUE',entity_id:EA,business_id:BA,location_id:LA,item_id:uuid(),qty:'1',uom_id:uuid(),inventory_account_id:uuid(),offset_account_id:uuid(),method_version_ref:uuid()};
  const a=await nw(()=>call({o:o1,req:null}));o.neither=a.out;ok(a.out===R.invalid&&empty(a.changed),'neither request nor original: 23514 first, nothing written');
  const b=await nw(()=>call({o:o1,req:{...valid,qty:'0'}}));o.zero=b.out;ok(b.out===R.invalid&&empty(b.changed),'zero quantity: 23514 before the marker check');
  const c=await nw(()=>call({o:o1,req:valid}));o.unarmed=c.out;ok(c.out===R.unarmed&&empty(c.changed),'no live marker: 55000 STOCK_NOT_ADMITTED, nothing written');
});

const MK=pre??await provisionIsolation(admin,database);
await A.grant('setter','RegisterItem');await A.grant('setter','PublishConversion');await B.grant('other','RegisterItem');
const period=(T,E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
// the periods: this month and the next (the conversions are published live, so every movement is dated from now on)
const ym=(d,k)=>{const x=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k,1));return x.toISOString().slice(0,10);};
const endOf=(d,k)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
const NOW0=new Date();
await period(A.T,EA,ym(NOW0,0),endOf(NOW0,0));await period(A.T,EA,ym(NOW0,1),endOf(NOW0,1));await period(A.T,EA2,ym(NOW0,0),endOf(NOW0,1));await period(B.T,EB,ym(NOW0,0),endOf(NOW0,1));
ctx.INV=await account(A.T,EA,'1300');ctx.GRNI=await account(A.T,EA,'2100','LIABILITY');ctx.COGS=await account(A.T,EA,'5000','EXPENSE');
ctx.NOTASSET=await account(A.T,EA,'1301','EXPENSE');ctx.INV9=await account(A.T,EA,'1399A');ctx.INV2=await account(A.T,EA2,'1300');ctx.INVB=await account(B.T,EB,'1300');ctx.GRNIB=await account(B.T,EB,'2100','LIABILITY');
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
ctx.U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),pc:await unit(A.T,'pc','COUNT',0),third:await unit(A.T,'third','COUNT',0),box:await unit(A.T,'box','COUNT',0),crate:await unit(A.T,'crate','COUNT',0)};
const UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
ctx.flour=await regItem('setter',A.T,'Synthetic flour',ctx.U.kg);ctx.sugar=await regItem('setter',A.T,'Synthetic sugar',ctx.U.kg);
ctx.bolt=await regItem('setter',A.T,'Synthetic bolt',ctx.U.pc);ctx.neg=await regItem('setter',A.T,'Synthetic negative-allowed salt',ctx.U.kg);
ctx.bare=await regItem('setter',A.T,'Synthetic unprofiled item',ctx.U.kg);
ctx.oil=await regItem('setter',A.T,'Synthetic oil',ctx.U.kg);ctx.dust=await regItem('setter',A.T,'Synthetic dust',ctx.U.kg);ctx.rice=await regItem('setter',A.T,'Synthetic rice',ctx.U.kg);
ctx.bulk=await regItem('setter',A.T,'Synthetic bulk grain',ctx.U.kg);ctx.pack=await regItem('setter',A.T,'Synthetic packed goods',ctx.U.pc);ctx.tin=await regItem('setter',A.T,'Synthetic tins',ctx.U.pc);ctx.jar=await regItem('setter',A.T,'Synthetic jars',ctx.U.pc);ctx.itemB=await regItem('other',B.T,'Synthetic other tenant item',UB);
const conv=(from,to,n,d,item=null,from_at=new Date(Date.now()-1000))=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,
  rounding:'HALF_EVEN',effective_from:from_at.toISOString(),...(item?{item_id:item}:{})})}, ${key('c')})`);
await conv(ctx.U.g,ctx.U.kg,'1','1000');                     // generic: 1 g = 0.001 kg
await conv(ctx.U.third,ctx.U.pc,'1','3');                    // generic: 1 third = 1/3 pc (inexact for most quantities)
await conv(ctx.U.box,ctx.U.pc,'10','1');                     // generic: 1 box = 10 pc
await conv(ctx.U.box,ctx.U.pc,'12','1',ctx.bolt);            // the bolt's own: 1 box = 12 pc
// C-311 SetBusinessItemProfile, promoted in this throwaway database only (the 115 IP-15b precedent), granted at each business scope
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'116')`;
const scopeOf=async(T,b)=>(await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${T} AND scope_kind='BUSINESS' AND business_id=${b}`)[0].id;
for(const b of [BA,BA2,BX])await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m.setter},'SetBusinessItemProfile',${await scopeOf(A.T,b)},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
// this suite tests one pool for the business (116): since K-148 a business has to say so; one pool per site is b04-eng-pool-postgres
const profile=(b,item,uom,over={},who='setter',T=A.T)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json({business_id:b,item_id:item,expected_revision:0,
  effective_from:new Date(Date.now()+500).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_cost_per_site:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over})}, ${key('p')})`);
for(const b of [BA,BA2])for(const [it,u] of [[ctx.flour,ctx.U.kg],[ctx.sugar,ctx.U.kg],[ctx.bolt,ctx.U.pc]])await profile(b,it,u);
await profile(BA2,ctx.oil,ctx.U.kg);await profile(BA2,ctx.dust,ctx.U.kg);await profile(BA,ctx.rice,ctx.U.kg);await profile(BA,ctx.bulk,ctx.U.kg);await profile(BA,ctx.pack,ctx.U.pc);await profile(BA,ctx.tin,ctx.U.pc);await profile(BA,ctx.jar,ctx.U.pc);
await profile(BA,ctx.neg,ctx.U.kg,{negative_stock_allowed:true});await profile(BX,ctx.flour,ctx.U.kg);
await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${B.T},1,${B.vf},${B.vf},${B.m.other},'SetBusinessItemProfile',${await scopeOf(B.T,BB)},NULL,NULL,${B.vf},NULL,NULL,'ALLOW')`;
await profile(BB,ctx.itemB,UB,{},'other',B.T);
await sleep(1500);AT0=new Date();
const monthsAhead=k=>{const d=new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,10,10));return d;};
// the moving-average method definition: a direct synthetic pol.registered_definition row (no admitted producer of the family yet; disclosed)
ctx.MREF=uuid();ctx.MREF_OLD=uuid();
await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  for(const [id,vk,f,t] of [[ctx.MREF,'moving-average/1','2025-01-01T00:00:00Z',null],[ctx.MREF_OLD,'moving-average/0','2024-01-01T00:00:00Z','2025-01-01T00:00:00Z']])
    await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (${id},${A.T},'method_version_ref',${vk},${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},${f},${t})`;});
ctx.MREFB=uuid();
await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${ctx.MREFB},${B.T},'method_version_ref','moving-average/1',${B.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
const lines=jid=>admin`SELECT line_no,account_id,debit_base::text dr,credit_base::text cr,business_id,site_id,currency,fx_rate::text fx FROM fin.journal_line WHERE journal_id=${jid} ORDER BY line_no`;

// ======================================================================== the worked example
let R1,R2,I1;
await test('ES-03',async(o,ok)=>{
  const a=await nw(()=>receive('100','5000'));
  o.first_changed=a.changed;
  ok(same(a.changed,{'inv.stock_account':1,'inv.movement':1,'fin.cost_layer':1,'fin.journal':1,'fin.journal_line':2,'ops.occurrence':1}),'first receipt: one account, movement, layer and two-line journal (and its occurrence)');
  R1=(await admin`SELECT m.id,c.base_value::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id ORDER BY m.created_at LIMIT 1`)[0];
  const b=await nw(()=>receive('100','7000'));o.second_changed=b.changed;
  ok(same(b.changed,{'inv.movement':1,'fin.cost_layer':1,'fin.journal':1,'fin.journal_line':2,'ops.occurrence':1}),'second receipt: the same stock account, one movement, layer and journal');
  o.after_receipts=await pool({});ok(num(o.after_receipts.q)===200&&num(o.after_receipts.v)===12000,'200 units worth 12000 after the two receipts');
  let res;const c=await nw(async()=>{res=await issue('50');});I1=res;o.issue=res;
  ok(res&&res.value==='3000'&&res.qty==='50'&&res.replayed===false,'the issue of 50 is valued 3000 (12000 / 200 * 50)');
  ok(same(c.changed,{'inv.movement':1,'fin.cost_layer':1,'fin.journal':1,'fin.journal_line':2,'ops.occurrence':1}),'the issue: one movement, layer and journal');
  o.after_issue=await pool({});ok(num(o.after_issue.q)===150&&num(o.after_issue.v)===9000,'150 units worth 9000 remain (moving average 60)');
  const jl=await lines(res.journal_id);o.issue_lines=jl.map(l=>({...l,account_id:l.account_id===ctx.COGS?'COGS':l.account_id===ctx.INV?'INV':l.account_id}));
  ok(jl.length===2&&jl[0].account_id===ctx.COGS&&num(jl[0].dr)===3000&&jl[1].account_id===ctx.INV&&num(jl[1].cr)===3000,'issue journal: Dr cost of goods 3000 / Cr inventory 3000');
  const all=await admin`SELECT j.id,(SELECT count(*)::int FROM fin.journal_line l WHERE l.journal_id=j.id) n,(SELECT sum(debit_base)-sum(credit_base) FROM fin.journal_line l WHERE l.journal_id=j.id)::text bal,
      (SELECT bool_and(l.business_id=${BA} AND l.site_id=${SA}) FROM fin.journal_line l WHERE l.journal_id=j.id) dim, j.effect_kind, j.effect_slot, j.posting_route FROM fin.journal j`;
  o.journals=all.map(j=>({n:j.n,bal:j.bal,dim:j.dim,slot:j.effect_slot}));
  ok(all.length===3&&all.every(j=>j.n===2&&num(j.bal)===0&&j.dim&&j.effect_kind==='FIN_JOURNAL'&&j.effect_slot==='inv.movement:m1'&&j.posting_route==='SUBLEDGER'),
    'three balanced two-line SUBLEDGER journals, every line with the location business and site');
  const rl=await admin`SELECT l.account_id=${ctx.INV} inv, l.debit_base::text dr FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id JOIN inv.movement m ON m.occurrence_id=j.occurrence_id
      WHERE m.id=${R1.id} ORDER BY l.line_no`;
  ok(rl[0]?.inv&&num(rl[0].dr)===5000,'receipt journal: Dr inventory 5000 / Cr goods received not invoiced');
  o.accounts=(await admin`SELECT lot_id, variant_id, status, custodian_ref_kind, location_id=${LA} loc, title_entity_id=${EA} ent FROM inv.stock_account`);
  ok(o.accounts.length===1&&o.accounts[0].lot_id===null&&o.accounts[0].status==='AVAILABLE'&&o.accounts[0].loc&&o.accounts[0].ent,'one stock account: the location, the title entity, no lot');
  o.layers=(await admin`SELECT qty::text q, base_value::text v, method_version_ref=${ctx.MREF} m, entity_id=${EA} e FROM fin.cost_layer ORDER BY created_at`);
  ok(o.layers.length===3&&o.layers.every(l=>l.m&&l.e)&&num(o.layers[2].v)===3000,'each movement has its cost layer under the method version, the issue layer holds the issued value');
});

// ======================================================================== exact conversion
await test('ES-04',async(o,ok)=>{
  const g=await nw(()=>receive('2500','150',{item:ctx.sugar,uom:ctx.U.g}));o.grams=g.out;
  const [m]=await admin`SELECT qty::text q, uom_id=${ctx.U.kg} kg FROM inv.movement ORDER BY created_at DESC LIMIT 1`;
  ok(m&&num(m.q)===2.5&&m.kg,'2500 g received as exactly 2.5 kg (the generic conversion), the movement in the stock unit');
  const tiny=await receive('1','0.06',{item:ctx.sugar,uom:ctx.U.g});ok(tiny.qty==='0.001','1 g is exactly 0.001 kg');
  const own=await receive('2','24',{item:ctx.bolt,uom:ctx.U.box});o.own=own.qty;ok(own.qty==='24','the bolt\'s own conversion (1 box = 12 pc) wins over the generic one (10 pc)');
  const thirds=await receive('3','30',{item:ctx.bolt,uom:ctx.U.third});ok(thirds.qty==='1','3 thirds are exactly 1 pc');
  const inexact=await nw(()=>receive('1','10',{item:ctx.bolt,uom:ctx.U.third}));o.inexact=inexact.out;
  ok(inexact.out==='23514:stock_conversion_inexact'&&same(inexact.changed,{'ops.occurrence':1}),'1 third = 0.333... pc: refused, never rounded; no stock row written');
  const missing=await nw(()=>receive('1','10',{item:ctx.flour,uom:ctx.U.pc}));o.missing=missing.out;
  ok(missing.out==='23514:stock_conversion_missing'&&same(missing.changed,{'ops.occurrence':1}),'no conversion from the entered unit: refused');
  // a long quantity keeps every digit: compared as text, because a JS number (and numeric division above 16 significant digits) would round it
  for(const [entered,uom,want] of [['200000000123.456789012',ctx.U.g,'200000000.123456789012'],['1234567.000000000001',ctx.U.box,'12345670.00000000001']]){
    const big=await refusal(()=>rolledBackValue(tx=>receive(entered,'1',{item:uom===ctx.U.g?ctx.bulk:ctx.pack,uom},tx).then(async r=>{
      const [s]=await tx`SELECT trim_scale(m.qty)::text q, trim_scale(c.qty)::text l FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.id=${r.movement_id}`;return [r.qty,s.q,s.l].join();})));
    o['long_'+entered]=big;ok(big===[want,want,want].join(),entered+' converts to exactly '+want+' in the result, the movement and the layer');}
  // two versions of one conversion: each movement uses the one in force at its own date, not the oldest and not the newest
  await conv(ctx.U.crate,ctx.U.pc,'20','1');const change=new Date(Date.parse(at())+60_000);tick+=2;await conv(ctx.U.crate,ctx.U.pc,'24','1',null,change);
  const v1=await receive('1','20',{item:ctx.tin,uom:ctx.U.crate,when:new Date(change.getTime()-1000).toISOString()}),v2=await receive('1','24',{item:ctx.tin,uom:ctx.U.crate,when:change.toISOString()});
  o.versions=[v1.qty,v2.qty];ok(v1.qty==='20'&&v2.qty==='24','a crate received one second before the change is 20 pc, at the change 24 pc');
  o.sugar=await pool({item:ctx.sugar});ok(num(o.sugar.q)===2.501&&num(o.sugar.v)===150.06,'the sugar pool: 2.501 kg worth 150.06');
});

// ======================================================================== no negative stock, exact remainder
await test('ES-05',async(o,ok)=>{
  const over=await nw(()=>issue('150.000000000001'));o.over=over.out;ok(over.out===R.negative&&same(over.changed,{'ops.occurrence':1}),'an issue above on-hand (150) is refused, no stock row written');
  await receive('10','1',{item:ctx.neg});
  const held=await nw(()=>issue('11',{item:ctx.neg}));o.held=held.out;ok(held.out===R.negheld&&same(held.changed,{'ops.occurrence':1}),'with negative_stock_allowed the overdraft stays HELD (K-141)');
  // three receipts that make the average non-terminating: 3 units worth 10, issue 1: 3.33333333 (half-up at 8), then the last 2 take 6.66666667
  await receive('3','10',{item:ctx.sugar,B:BA2,L:LB2});
  const one=await issue('1',{item:ctx.sugar,B:BA2,L:LB2});o.one=one.value;ok(one.value==='3.33333333','one of three units worth 10: 3.33333333 (half-up at 8 places)');
  const rest=await issue('2',{item:ctx.sugar,B:BA2,L:LB2});o.rest=rest.value;ok(rest.value==='6.66666667','the last two take exactly the remaining 6.66666667');
  o.empty=await pool({Bz:BA2,item:ctx.sugar});ok(num(o.empty.q)===0&&num(o.empty.v)===0,'the pool is exactly 0 units and 0 value: no residue');
  const after=await nw(()=>issue('0.000000000001',{item:ctx.sugar,B:BA2,L:LB2}));ok(after.out===R.negative,'nothing more can be issued from an empty pool');
  // the precision boundary of a partial issue: 2 units worth 0.00000001; one unit would be valued 0.000000005, half-up 0.00000001, which is the
  // whole pool value and would leave 1 unit worth zero: HELD before any write; the whole pool can still be issued at its value
  await receive('2','0.00000001',{item:ctx.dust,B:BA2,L:LB2});
  const tinyCounts=async()=>(await admin`SELECT (SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.cost_layer) c,(SELECT count(*)::int FROM fin.journal) j,
      (SELECT count(*)::int FROM fin.journal_line) l,(SELECT count(*)::int FROM inv.stock_account) a,(SELECT count(*)::int FROM ops.committed_effect_slot) e`)[0];
  const t0=await tinyCounts();
  const part=await nw(()=>issue('1',{item:ctx.dust,B:BA2,L:LB2}));o.partial_boundary=part.out;
  ok(part.out==='55000:HELD: STOCK_ZERO_VALUE_HELD: an issue that would leave units worth zero needs the undecided rounding account (K-141)'&&same(part.changed,{'ops.occurrence':1}),
    'a partial issue that would take the whole pool value and leave units worth zero: HELD, nothing written');
  ok(JSON.stringify(await tinyCounts())===JSON.stringify(t0),'independent readback: no movement, layer, journal, line, account or effect slot changed');
  const whole=await issue('2',{item:ctx.dust,B:BA2,L:LB2});ok(whole.value==='0.00000001','the whole pool (2 units) can still be issued at its exact value');
  // a large pool: the issue value keeps all 8 places, and the units left keep the exact rest (compared as text)
  const large=await rolledBackValue(async tx=>{await receive('3','99990000000000.12345678',{item:ctx.bulk},tx);const x=await issue('1',{item:ctx.bulk},tx),y=await issue('2',{item:ctx.bulk},tx);
    return [x.value,y.value,(await tx`SELECT trim_scale(debit_base)::text v FROM fin.journal_line WHERE journal_id=${x.journal_id} AND debit_base>0`)[0].v];});
  o.large=large;ok(large.join()==='33330000000000.04115226,66660000000000.08230452,33330000000000.04115226','one of three units worth 99990000000000.12345678: exactly 33330000000000.04115226, the last two take exactly the rest');
  // movements are valued in commit order; within one fiscal period a slightly earlier date is accepted (concurrent callers), but once the pool
  // holds a movement of a later period, a movement dated into an earlier period is held (salt: received next month, then one dated this month)
  const early=await receive('1','1',{item:ctx.neg,when:new Date(AT0.getTime()+30_000).toISOString()});o.same_period_earlier=early.value;
  ok(early.value==='1','a movement dated slightly before the pool\'s latest one in the same period: accepted, valued in commit order');
  await receive('1','2',{item:ctx.neg,when:monthsAhead(1).toISOString()});
  const back=await nw(()=>receive('1','1',{item:ctx.neg,when:at()}));o.backdated=back.out;
  ok(back.out==='55000:HELD: STOCK_BACKDATED_HELD: the pool already holds a movement in a later fiscal period; a movement dated into an earlier period would need its valuation recomputed (K-141)'
    &&same(back.changed,{'ops.occurrence':1}),'a movement dated into an earlier period than the pool\'s latest: HELD, nothing written');
});

// ======================================================================== concurrent contention
await test('ES-06',async(o,ok)=>{
  await receive('10','100',{item:ctx.flour,B:BA2,L:LB2});
  const c1=session(),c2=session();
  try{
    let release,started;const gate=new Promise(r=>release=r),go=new Promise(r=>started=r);
    const o1=await occ(),o2=await occ();
    const t1=c1.begin(async tx=>{const r=await call({o:o1,slot:'last',req:rq('ISSUE','10',{item:ctx.flour,B:BA2,L:LB2})},tx);started();await gate;return r;});
    await go;
    const t2=refusal(()=>c2.begin(tx=>call({o:o2,slot:'last',req:rq('ISSUE','10',{item:ctx.flour,B:BA2,L:LB2})},tx)));
    let waiting=0;for(let i=0;i<100&&!waiting;i++){waiting=(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n;if(!waiting)await sleep(50);}
    o.second_waited=waiting>0;ok(o.second_waited,'the second issue waits on the pool lock while the first holds the last units');
    release();const [r1,r2]=await Promise.all([t1,t2]);
    o.first=r1?.value;o.second=r2;ok(r1?.value==='100'&&r2===R.negative,'the first takes the last 10 units (100), the second is refused when it may look');
  }finally{await c1.end();await c2.end();}
  await receive('10','30',{item:ctx.bolt,B:BA2,L:LB2,uom:ctx.U.pc});
  const cs=[0,1,2,3,4].map(()=>session());
  try{
    const outs=await Promise.all(cs.map(async(c,i)=>{const o1=await occ();return refusal(async()=>{const r=await c.begin(tx=>call({o:o1,slot:'race'+i,req:rq('ISSUE','3',{item:ctx.bolt,B:BA2,L:LB2,uom:ctx.U.pc})},tx));return r.value;});}));
    o.race=outs;ok(outs.filter(x=>x==='9').length===3&&outs.filter(x=>x===R.negative).length===2,'five concurrent issues of 3 against 10: exactly three commit at 9 each, two are refused');
  }finally{for(const c of cs)await c.end();}
  // a transaction that posts to the pool and then reverses a receipt of it, against another that reverses the same receipt: one lock (the pool)
  // decides, so the second waits and is refused; before, the two locks were taken in opposite order and one side was a deadlock victim (40P01)
  const D1=await receive('5','50',{item:ctx.tin,uom:ctx.U.pc});const d1=session(),d2=session();
  try{
    const oa=await occ(),ob=await occ(),oc=await occ();let held,go;const ready=new Promise(r=>held=r),next=new Promise(r=>go=r);
    const ta=refusal(()=>d1.begin(async tx=>{await call({o:oa,slot:'i',req:rq('ISSUE','1',{item:ctx.tin,uom:ctx.U.pc})},tx);held();await next;
      const r=await call({o:ob,slot:'rv',req:null,original:D1.movement_id},tx);return 'reversed '+r.qty;}));
    await Promise.race([ready,ta]);const tb=refusal(()=>d2.begin(tx=>call({o:oc,slot:'rv',req:null,original:D1.movement_id},tx)));
    let w=0;for(let i=0;i<100&&!w;i++){w=(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n;if(!w)await sleep(50);}
    go();const [a,b]=await Promise.all([ta,tb]);o.issue_then_reverse=[w>0,a,b];
    ok(w>0&&a==='reversed 5'&&b==='23505:stock_movement_already_reversed','issue then reverse against the same reversal: the second waits and is refused, no deadlock');
  }finally{await d1.end();await d2.end();}
  o.left=await pool({Bz:BA2,item:ctx.bolt});ok(num(o.left.q)===1&&num(o.left.v)===3,'1 unit worth 3 is left; the pool never went below zero');
});

// ======================================================================== single effect on retry
await test('ES-07',async(o,ok)=>{
  const O=await occ(),when=at(),req=rq('RECEIPT','5',{value:'300'});
  const first=await call({o:O,slot:'r1',when,req});
  const again=await nw(()=>call({o:O,slot:'r1',when,req}));o.again=again.out;
  ok(again.out==='OK'&&empty(again.changed),'a replay writes nothing');
  const r=await call({o:O,slot:'r1',when,req});
  ok(r.movement_id===first.movement_id&&r.journal_id===first.journal_id&&r.cost_layer_id===first.cost_layer_id&&r.replayed===true&&first.replayed===false,'a replay returns the same movement, journal and layer, marked replayed');
  const c1=session(),c2=session();
  try{const O2=await occ(),w2=at(),q2=rq('ISSUE','5');
    const [x,y]=await Promise.all([c1.begin(tx=>call({o:O2,slot:'i1',when:w2,req:q2},tx)),c2.begin(tx=>call({o:O2,slot:'i1',when:w2,req:q2},tx))]);
    o.concurrent=[x.replayed,y.replayed].sort();ok(x.movement_id===y.movement_id&&x.journal_id===y.journal_id&&o.concurrent.join()==='false,true','two concurrent callers of one slot: one effect, the other a replay');
    o.issue_slot_rows=(await admin`SELECT count(*)::int n FROM inv.movement WHERE occurrence_id=${O2}`)[0].n;ok(o.issue_slot_rows===1,'one movement for the slot');
    const ri=await call({o:O2,slot:'i1',when:w2,req:q2});ok(ri.value===x.value&&ri.replayed,'an issue replay returns the stored value, not a new average');
  }finally{await c1.end();await c2.end();}
  for(const [label,changed] of [['quantity',rq('RECEIPT','6',{value:'300'})],['value',rq('RECEIPT','5',{value:'301'})],['location',rq('RECEIPT','5',{value:'300',L:LA2})],
    ['offset account',rq('RECEIPT','5',{value:'300',off:ctx.COGS})]]){
    const x=await nw(()=>call({o:O,slot:'r1',when,req:changed}));o['changed_'+label]=x.out;ok(x.out===R.conflict&&empty(x.changed),'a changed '+label+' for the same slot: 23505, nothing written');}
  const t=await nw(()=>call({o:O,slot:'r1',when:at(),req}));ok(t.out===R.conflict,'a changed occurred_at for the same slot: 23505');
  const pv=await nw(()=>call({o:O,slot:'r1',when,req,policy:POLICY_B}));ok(pv.out===R.conflict,'a changed policy version for the same slot: 23505');
  o.per_slot=(await admin`SELECT count(*)::int n FROM fin.journal WHERE occurrence_id=${O}`)[0].n;ok(o.per_slot===1,'one journal for the movement slot');
  // a conversion published after the movement does not change what a retry of that movement means: the replay reads the conversion of its own time
  const OC=await occ(),wc=at(),qc=rq('RECEIPT','2',{value:'20',item:ctx.pack,uom:ctx.U.box});const pk=await call({o:OC,slot:'r1',when:wc,req:qc});
  await conv(ctx.U.box,ctx.U.pc,'20','1',ctx.pack);
  const pr=await nw(async()=>{const x=await call({o:OC,slot:'r1',when:wc,req:qc});return [x.movement_id===pk.movement_id,x.qty,x.replayed].join();});o.replay_after_conversion=[pk.qty,pr.out];
  ok(pk.qty==='20'&&pr.out==='true,20,true'&&empty(pr.changed),'a retry after a newer conversion returns the first movement (20 pc), nothing written');
  const half=await nw(()=>call({o:OC,slot:'r1',when:wc,req:{...qc,qty:'1'}}));o.changed_after_conversion=half.out;
  ok(half.out===R.conflict&&empty(half.changed),'half the boxes, which only the newer conversion turns into the same 20 pc, is a changed request: 23505, never a replay');
  const nc=await receive('2','22',{item:ctx.pack,uom:ctx.U.box});ok(nc.qty==='40','a new movement after it uses the newer conversion (40 pc)');
  // a conversion published while the movement waits for its pool: whichever rule the movement used, its retry must read the same one
  const h1=session(),h2=session();
  try{
    let held,go;const ready=new Promise(r=>held=r),next=new Promise(r=>go=r);const OW=await occ(),ww=at(),qw=rq('RECEIPT','2',{value:'20',item:ctx.pack,uom:ctx.U.box});
    const a=h1.begin(async tx=>{await receive('1','1',{item:ctx.pack,uom:ctx.U.pc},tx);held();await next;});
    await Promise.race([ready,a]);const b=h2.begin(tx=>call({o:OW,slot:'r1',when:ww,req:qw},tx));b.catch(()=>{});   // K-143 (c): a refused waiting call is a failed case at its await below, never a crash of the suite
    let n=0;for(let i=0;i<100&&!n;i++){n=(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n;if(!n)await sleep(50);}
    await conv(ctx.U.box,ctx.U.pc,'40','1',ctx.pack);go();await a;const m=await b;
    const same=await nw(async()=>{const x=await call({o:OW,slot:'r1',when:ww,req:qw});return [x.movement_id===m.movement_id,x.qty===m.qty,x.replayed].join();});
    const less=await nw(()=>call({o:OW,slot:'r1',when:ww,req:{...qw,qty:'1'}}));o.conversion_during_wait=[n>0,m.qty,same.out,less.out];
    ok(n>0&&same.out==='true,true,true'&&less.out===R.conflict&&empty(same.changed)&&empty(less.changed),'a conversion published while the movement waited: the retry returns that movement, half the boxes is 23505');
  }finally{await h1.end();await h2.end();}
  // a conversion stamped after the movement (the clock stepped back in between) is used by neither the movement nor its retry
  await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    const moved=await tx`UPDATE mdm.conversion SET created_at=created_at+interval '1 hour',updated_at=updated_at+interval '1 hour' WHERE item_id=${ctx.pack} AND numerator=40 RETURNING id`;
    await tx`SET LOCAL session_replication_role=origin`;const OF=await occ(A.T,tx),wf=at(),qf=rq('RECEIPT','2',{value:'20',item:ctx.pack,uom:ctx.U.box});const f1=await call({o:OF,slot:'r1',when:wf,req:qf},tx);
    o.later_conversion=[moved.length,f1.qty,await refusal(()=>tx.savepoint(async s=>{const f2=await call({o:OF,slot:'r1',when:wf,req:qf},s);return [f2.movement_id===f1.movement_id,f2.replayed].join();}))];});
  ok(o.later_conversion.join()==='1,40,true,true','a conversion stamped after the movement is read by neither: 2 boxes at 20, and the retry returns it');
  // the replay converts exactly too: a long quantity retried is the same movement, one that differs only in the last places is a changed request
  await rolledBack(async tx=>{const OL=await occ(A.T,tx),wl=at(),ql=rq('RECEIPT','200000000123.456789012',{value:'1',item:ctx.bulk,uom:ctx.U.g});const l1=await call({o:OL,slot:'r1',when:wl,req:ql},tx);
    const same=await refusal(()=>tx.savepoint(async s=>{const l2=await call({o:OL,slot:'r1',when:wl,req:ql},s);return [l2.movement_id===l1.movement_id,l2.replayed,l2.qty].join(' ');}));
    const other=await refusal(()=>tx.savepoint(s=>call({o:OL,slot:'r1',when:wl,req:{...ql,qty:'200000000123.456789412'}},s)));o.long_replay=[same,other];});
  ok(o.long_replay[0]==='true true 200000000.123456789012'&&o.long_replay[1]===R.conflict,'a long quantity retried returns the first movement exactly; one differing only in the last places is 23505');
  // the replay is decided before any master-data check: the profile suspended, both accounts closed and the period closed since
  const OM=await occ(),wm=at(),qm=rq('RECEIPT','1',{value:'60'});const m1=await call({o:OM,slot:'r1',when:wm,req:qm});
  await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE mdm.business_item_profile SET state='SUSPENDED' WHERE business_id=${BA} AND item_id=${ctx.flour}`;await tx`UPDATE fin.account SET state='INACTIVE' WHERE id IN (${ctx.INV},${ctx.GRNI})`;
    await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id=${EA}`;await tx`SET LOCAL session_replication_role=origin`;
    const x=await call({o:OM,slot:'r1',when:wm,req:qm},tx);const fresh=await refusal(()=>tx.savepoint(s=>receive('1','60',{},s)));
    o.replay_after_master=[x.movement_id===m1.movement_id,x.replayed,fresh];});
  ok(o.replay_after_master[0]&&o.replay_after_master[1]&&o.replay_after_master[2]==='55000:ITEM_PROFILE_SUSPENDED','a retry after the profile, accounts and period were closed still returns the first movement; a new movement is refused');
  const other=await call({o:O,slot:'r2',when:at(),req});ok(other.movement_id!==first.movement_id&&other.replayed===false,'the same request in another slot of the occurrence is another movement');
});

// ======================================================================== business, site and tenant isolation
await test('ES-08',async(o,ok)=>{
  const cases={
    'a location of another business':[rq('RECEIPT','1',{value:'1',L:LB2}),'23514:stock_location_not_of_business'],
    'a business not linked to the entity':[rq('RECEIPT','1',{value:'1',B:BX,L:LX}),'23514:stock_business_not_of_entity'],
    'another tenant\'s location':[rq('RECEIPT','1',{value:'1',L:LB}),'23514:stock_location_not_of_business'],
    'an unknown item':[rq('RECEIPT','1',{value:'1',item:uuid()}),'23514:stock_item_unknown'],
    'another tenant\'s item':[rq('RECEIPT','1',{value:'1',item:ctx.itemB}),'23514:stock_item_unknown'],
    'an item with no profile in the business':[rq('RECEIPT','1',{value:'1',item:ctx.bare}),'55000:ITEM_PROFILE_MISSING'],
    'an unknown method version':[rq('RECEIPT','1',{value:'1',mref:uuid()}),'23514:stock_method_not_in_force'],
    'a method version no longer in force':[rq('RECEIPT','1',{value:'1',mref:ctx.MREF_OLD}),'23514:stock_method_not_in_force'],
    'another tenant\'s method version':[rq('RECEIPT','1',{value:'1',mref:ctx.MREFB}),'23514:stock_method_not_in_force'],
  };
  for(const [label,[req,want]] of Object.entries(cases)){const x=await nw(async()=>call({o:await occ(),slot:'iso',req}));o[label]=x.out;
    ok(x.out===want&&same(x.changed,{'ops.occurrence':1}),label+': '+want+', no stock or journal row');}
  // each business is its own pool: business 2 never sees business 1's flour
  const b2=await pool({Bz:BA2});o.b2_flour=b2;ok(num(b2.q)===0&&num(b2.v)===0,'business 2 flour pool is empty after its contention test');
  const x=await nw(()=>issue('1',{B:BA2,L:LB2}));ok(x.out===R.negative,'an issue in business 2 cannot draw on business 1 stock');
  // a second site of the same business: nothing is physically there, so it cannot issue, though the business pool holds stock
  const s0=await nw(()=>issue('1',{L:LA2}));o.second_site_empty=s0.out;ok(s0.out===R.negative&&same(s0.changed,{'ops.occurrence':1}),'a location with nothing on hand cannot issue, whatever the business pool holds');
  // once stock arrives there it is valued at the business moving average; its journal lines carry that site
  const p0=await pool({});const r2=await receive('10','700',{L:LA2});const p1=await pool({});
  ok(num(p1.q)===num(p0.q)+10&&num(p1.v)===num(p0.v)+700,'a receipt at the second site joins the business pool');
  const avg=num(p1.v)/num(p1.q);const s2=await issue('1',{L:LA2});const jl=await lines(s2.journal_id);o.second_site_issue=[s2.value,avg];
  ok(jl.every(l=>l.business_id===BA&&l.site_id===SA2)&&Math.abs(num(s2.value)-avg)<1e-8,'the second site issues at the business moving average, its journal lines carry that site');
  const s3=await nw(()=>issue('10',{L:LA2}));ok(s3.out===R.negative,'the second site cannot issue more than it holds (9 left there)');
  ok(r2.qty==='10','the receipt at the second site is 10 units');
  // tenant B has its own world; the definer in each context sees only its own rows
  const b=await receive('2','20',{T:B.T,E:EB,B:BB,L:LB,item:ctx.itemB,uom:UB,inv:ctx.INVB,off:ctx.GRNIB,mref:ctx.MREFB,policy:POLICY_B});
  o.tenant_b=b.value;ok(b.value==='20','tenant B receives in its own pool');
  o.seen_a=await seen(A.T);o.seen_b=await seen(B.T);
  ok(o.seen_b.a===1&&o.seen_b.m===1&&o.seen_b.c===1&&o.seen_a.m>o.seen_b.m,'the definer in tenant B sees only B\'s account, movement and layer');
  const cross=await nw(()=>receive('1','1',{T:B.T,E:EA,B:BA,L:LA,policy:POLICY_B}));ok(cross.out==='23514:stock_location_not_of_business'&&same(cross.changed,{'ops.occurrence':1}),'tenant A\'s location named under tenant B: refused');
});

// ======================================================================== period and accounts
await test('ES-09',async(o,ok)=>{
  const noPeriod=await nw(()=>receive('1','1',{when:monthsAhead(4).toISOString()}));o.no_period=noPeriod.out;
  ok(noPeriod.out==='23514:journal_no_period_for_posted_at'&&same(noPeriod.changed,{'ops.occurrence':1}),'no period for occurred_at: the journal side refuses, the movement does not survive');
  let closed,inactive,o1;
  await rolledBack(async tx=>{const cp=uuid();
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id) VALUES (${cp},${A.T},1,now(),now(),${EA},${ym(NOW0,3)},${endOf(NOW0,3)},'CLOSED',${MK})`;
    const ia=uuid();await tx`INSERT INTO fin.account (id,tenant_id,version,created_at,updated_at,entity_id,account_code,account_kind,currency,state,synthetic_marker_id) VALUES (${ia},${A.T},1,now(),now(),${EA},'1399','ASSET',NULL,'INACTIVE',${MK})`;
    await tx`RESET ROLE`;
    closed=await refusal(()=>tx.savepoint(async s=>receive('1','1',{when:monthsAhead(3).toISOString()},s)));
    o1=(await tx`SELECT count(*)::int n FROM inv.movement`)[0].n-(await admin`SELECT count(*)::int n FROM inv.movement`)[0].n;
    inactive=await refusal(()=>tx.savepoint(async s=>receive('1','1',{inv:ia},s)));});
  o.closed=closed;ok(closed==='23514:journal_period_not_open'&&o1===0,'a CLOSED period: refused by the journal side, no movement kept');
  o.inactive=inactive;ok(inactive==='23514:stock_account_invalid','an inactive inventory account: refused before any write');
  for(const [label,over] of [['an account of another entity',{inv:ctx.INV2}],['an unknown account',{inv:uuid()}],['an inventory account that is not an asset',{inv:ctx.NOTASSET}],
    ['an offset account of another entity',{off:ctx.INV2}]]){
    const x=await nw(()=>receive('1','1',over));o[label]=x.out;ok(x.out==='23514:stock_account_invalid'&&same(x.changed,{'ops.occurrence':1}),label+': refused, nothing written');}
  // one pool, one inventory account: an issue or receipt on another asset account would leave both accounts wrong while the pool looks right
  for(const [label,go] of [['an issue',()=>issue('1',{inv:ctx.INV9})],['a receipt',()=>receive('1','60',{inv:ctx.INV9})]]){const x=await nw(go);o[label+' on another inventory account']=x.out;
    ok(x.out===R.account&&same(x.changed,{'ops.occurrence':1}),label+' on another inventory account than the pool: HELD, nothing written');}
  // an emptied pool may start again on another account (a receipt posted to the wrong account and reversed must not block the item for good);
  // while it holds units, neither a new movement nor a reversal of an older one may bring the other account back
  const J=(o2={})=>({item:ctx.jar,uom:ctx.U.pc,...o2}),back=async id=>call({o:await occ(),slot:'rev',req:null,original:id});
  const wrong=await receive('10','100',J({inv:ctx.INV9}));await back(wrong.movement_id);
  const right=await nw(()=>receive('10','100',J()));o.emptied_other_account=right.out;ok(right.out==='OK','a wrong-account receipt reversed: the item is received on the right account');
  const out10=right.out==='OK'?await issue('10',J()):null;const again9=await nw(()=>receive('4','40',J({inv:ctx.INV9})));
  const old=out10?await nw(()=>back(out10.movement_id)):{out:'-',changed:{}},iss=await nw(()=>issue('1',J()));o.old_account_back=[again9.out,old.out,iss.out];
  ok(again9.out==='OK'&&old.out===R.account&&iss.out===R.account&&same(old.changed,{'ops.occurrence':1})&&same(iss.changed,{'ops.occurrence':1}),'the pool now on another account: reversing an issue of the old account and issuing on it are HELD, nothing written');
  o.jar_ledger=Object.fromEntries((await admin`SELECT a.account_code c, sum(x.debit_base-x.credit_base)::float8 v FROM inv.movement m JOIN inv.stock_account s ON s.id=coalesce(m.to_account_id,m.from_account_id)
    JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot JOIN fin.journal_line x ON x.journal_id=j.id JOIN fin.account a ON a.id=x.account_id
    WHERE s.item_id=${ctx.jar} AND x.account_id IN (${ctx.INV},${ctx.INV9}) GROUP BY 1`).map(r=>[r.c,r.v]));
  ok(JSON.stringify(Object.values(o.jar_ledger).sort((a,b)=>a-b))==='[0,40]','the item stands on one account at its pool value, the other is back to zero');
  // the pool's latest movement is the last one valued, not the last one called: a receipt that waits while the pool is emptied comes after it
  const g1=session(),g2=session();
  try{
    let held,go;const ready=new Promise(r=>held=r),next=new Promise(r=>go=r);
    const h=g1.begin(async tx=>{await issue('2',J({inv:ctx.INV9}),tx);held();await next;await issue('2',J({inv:ctx.INV9}),tx);});
    await Promise.race([ready,h]);const wt=g2.begin(tx=>receive('4','40',J(),tx));wt.catch(()=>{});   // K-143 (c), as in ES-07
    let n=0;for(let i=0;i<100&&!n;i++){n=(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n;if(!n)await sleep(50);}
    go();await h;const got=await wt;const x=await nw(()=>receive('1','10',J({inv:ctx.INV9})));o.waited_receipt=[n>0,got.qty,x.out];
    ok(n>0&&got.qty==='4'&&x.out===R.account&&same(x.changed,{'ops.occurrence':1}),'a receipt that waited while the pool was emptied sets its account; the old account is HELD');
  }finally{await g1.end();await g2.end();}
  // the server clock stepped back (emulated: the pool's rows carry a later time): the order of the pool still holds
  await rolledBack(async tx=>{await issue('4',J(),tx);await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE inv.movement m SET created_at=m.created_at+interval '1 hour',updated_at=m.updated_at+interval '1 hour' FROM inv.stock_account s WHERE s.item_id=${ctx.jar} AND s.id=coalesce(m.to_account_id,m.from_account_id)`;
    await tx`SET LOCAL session_replication_role=origin`;await receive('5','50',J({inv:ctx.INV9}),tx);
    const go1=async f=>refusal(()=>tx.savepoint(f));o.clock_step=[await go1(s=>issue('1',J({inv:ctx.INV9}),s)),await go1(s=>receive('1','10',J(),s))];});
  ok(!/^(23|42|55)/.test(String(o.clock_step[0]))&&o.clock_step[1]===R.account,'after a step back of the clock the pool stays on the account it was started on');
  const sameAcct=await nw(()=>receive('1','1',{off:ctx.INV}));ok(sameAcct.out===R.invalid,'inventory and offset the same account: 23514');
});

// ======================================================================== reversal by link
await test('ES-10',async(o,ok)=>{
  const before=await pool({});
  const rv=async(orig,slot='rev',when)=>call({o:await occ(),slot,req:null,original:orig,when});
  const r=await nw(()=>rv(I1.movement_id));o.reverse_issue=r.changed;
  ok(same(r.changed,{'inv.movement':1,'fin.cost_layer':1,'fin.journal':1,'fin.journal_line':2,'ops.occurrence':1}),'an issue reversed: one movement, layer and journal');
  const after=await pool({});o.pool=[before,after];ok(num(after.q)===num(before.q)+50&&num(after.v)===num(before.v)+3000,'the 50 units come back at their issued value 3000');
  const [m]=await admin`SELECT original_movement_id=${I1.movement_id} link, to_account_id IS NOT NULL inbound, qty::text q FROM inv.movement WHERE original_movement_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`;
  ok(m?.link&&m.inbound&&num(m.q)===50,'the reversal links its original and moves the other way');
  const [rj]=await admin`SELECT j.id, j.original_journal_id=${I1.journal_id} link FROM fin.journal j WHERE j.original_journal_id IS NOT NULL ORDER BY j.created_at DESC LIMIT 1`;
  const ol=await lines(I1.journal_id),nl=await lines(rj.id);
  ok(rj.link&&nl.length===ol.length&&nl.every((l,i)=>l.account_id===ol[i].account_id&&l.business_id===ol[i].business_id&&l.site_id===ol[i].site_id&&l.dr===ol[i].cr&&l.cr===ol[i].dr),
    'the journal reversal mirrors every line of the original');
  const twice=await nw(()=>rv(I1.movement_id,'rev2'));o.twice=twice.out;ok(twice.out==='23505:stock_movement_already_reversed'&&same(twice.changed,{'ops.occurrence':1}),'one reversal per movement');
  const [{id:revId}]=await admin`SELECT id FROM inv.movement WHERE original_movement_id=${I1.movement_id}`;
  const rr=await nw(()=>rv(revId,'rev3'));ok(rr.out==='23514:stock_reversal_of_reversal','a reversal of a reversal: refused');
  const unk=await nw(()=>rv(uuid(),'rev4'));ok(unk.out==='23503:stock_reversal_original_unknown'&&same(unk.changed,{'ops.occurrence':1}),'an unknown original: refused');
  // a reversal is never dated before its original: stock as of that earlier date would be negative
  const later=await receive('1','60',{}),[{occurred_at:lat}]=await admin`SELECT occurred_at FROM inv.movement WHERE id=${later.movement_id}`;
  const early=await nw(()=>rv(later.movement_id,'revearly',new Date(lat.getTime()-1).toISOString()));o.reversal_before_original=early.out;
  ok(early.out===R.early&&same(early.changed,{'ops.occurrence':1}),'a reversal dated before its original: refused, nothing written');
  const samet=await rv(later.movement_id,'revsame',lat.toISOString());ok(samet.value==='60','a reversal at the same instant is accepted');
  const both=await nw(async()=>call({o:await occ(),slot:'rv5',req:rq('ISSUE','1'),original:I1.movement_id}));ok(both.out===R.invalid,'a request and an original together: 23514');
  // replay of a reversal
  const O=await occ(),when=at();const x=await call({o:O,slot:'rr',req:null,original:R1.id,when});const y=await nw(()=>call({o:O,slot:'rr',req:null,original:R1.id,when}));
  const y2=await call({o:O,slot:'rr',req:null,original:R1.id,when});
  ok(x.value==='5000'&&empty(y.changed)&&y2.movement_id===x.movement_id&&y2.replayed,'a receipt reversed at its own value 5000; its replay writes nothing');
  // a receipt the pool can no longer absorb at its own value: 1 unit at 1, 1 unit at 1000, issue 1 at 500.5, then reverse the 1000 receipt
  const lo=await receive('1','1',{item:ctx.sugar,B:BA2,L:LB2}),hi=await receive('1','1000',{item:ctx.sugar,B:BA2,L:LB2});await issue('1',{item:ctx.sugar,B:BA2,L:LB2});
  const rev=await nw(()=>rv(hi.movement_id,'revhi'));o.revalue=rev.out;ok(rev.out===R.revalue&&same(rev.changed,{'ops.occurrence':1}),'a receipt the pool cannot absorb at its own value: HELD (K-141), nothing written');
  ok(lo.value==='1','the first low receipt stays as it was');
  // MC07 review 8002762981: receive A 1 unit for 300, receive B 3 units for 300, issue 2 at the average 150 (300): 2 units worth 300 remain.
  // Reversing A (1 unit, 300) would leave 1 unit worth zero: HELD before any write, with an independent readback of every table
  const A1=await receive('1','300',{item:ctx.oil,B:BA2,L:LB2});await receive('3','300',{item:ctx.oil,B:BA2,L:LB2});
  const i2=await issue('2',{item:ctx.oil,B:BA2,L:LB2});ok(i2.value==='300','oil: 2 units issued at the average 150 = 300');
  const p2=await pool({Bz:BA2,item:ctx.oil});ok(num(p2.q)===2&&num(p2.v)===300,'oil: 2 units worth 300 remain');
  const counts=async()=>(await admin`SELECT (SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.cost_layer) c,(SELECT count(*)::int FROM fin.journal) j,
      (SELECT count(*)::int FROM fin.journal_line) l,(SELECT count(*)::int FROM inv.stock_account) a,(SELECT count(*)::int FROM ops.committed_effect_slot) e`)[0];
  const c0=await counts();
  const zero=await nw(()=>rv(A1.movement_id,'revzero'));o.reversal_zero_residue=zero.out;
  ok(zero.out===R.revalue&&same(zero.changed,{'ops.occurrence':1}),'a receipt reversal that would leave units worth zero: HELD (K-141), nothing written');
  ok(JSON.stringify(await counts())===JSON.stringify(c0)&&JSON.stringify(await pool({Bz:BA2,item:ctx.oil}))===JSON.stringify(p2),
    'independent readback: stock, layers, journals, lines, accounts and effect slots unchanged; the pool is still 2 units worth 300');
  // the units must still be at the place they came in at: 10 received here, 10 at the second site, 5 issued here. The pool (15 worth 150) could
  // absorb the first receipt, this location (5) cannot
  const T1=await receive('10','100',{item:ctx.bulk});await receive('10','100',{item:ctx.bulk,L:LA2});await issue('5',{item:ctx.bulk});
  const gone=await nw(()=>rv(T1.movement_id,'revgone'));o.reversal_not_at_location=gone.out;
  ok(gone.out===R.revalue&&same(gone.changed,{'ops.occurrence':1}),'a receipt whose units have left its location: HELD although the pool holds enough, nothing written');
  // the valid controls stay open: an issue of the remaining 2 takes exactly 300 (exact depletion)
  const last=await issue('2',{item:ctx.oil,B:BA2,L:LB2});ok(last.value==='300','the remaining 2 units can still be issued at exactly 300');
  // ---- invariants over a seeded sequence (strengthening after MC07 8002762981)
  {// a seeded mix of receipts, issues and linked reversals of rice at two sites of business 1; after every step the pool and the books agree
  let seed=170;const rnd=()=>{seed=(seed+0x6D2B79F5)|0;let t=Math.imul(seed^(seed>>>15),1|seed);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};
  const LOCS=[LA,LA2],ALLOWED=[R.negative,R.revalue,'23505:stock_movement_already_reversed','23514:stock_reversal_of_reversal',
    '55000:HELD: STOCK_ZERO_VALUE_HELD: an issue valued at zero needs the undecided rounding account (K-141)',
    '55000:HELD: STOCK_ZERO_VALUE_HELD: an issue that would leave units worth zero needs the undecided rounding account (K-141)'];
  const at_loc=async L=>num((await admin`SELECT coalesce(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END),0)::text q FROM inv.stock_account a
      JOIN inv.movement m ON m.to_account_id=a.id OR m.from_account_id=a.id WHERE a.location_id=${L} AND a.item_id=${ctx.rice}`)[0].q);
  const books=async()=>(await admin`SELECT coalesce(sum(l.debit_base-l.credit_base),0)::text v FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id)
      JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_kind='FIN_JOURNAL' AND j.effect_slot='inv.movement:'||m.movement_slot
      JOIN fin.journal_line l ON l.journal_id=j.id WHERE a.item_id=${ctx.rice} AND l.account_id=${ctx.INV}`)[0].v;
  const unbalanced=async()=>(await admin`SELECT count(*)::int n FROM (SELECT journal_id FROM fin.journal_line GROUP BY journal_id HAVING sum(debit_base)<>sum(credit_base) OR count(*)<2) x`)[0].n;
  const done=[];const tally={ok:0,refused:{}};const bad=[];
  for(let step=0;step<60;step++){
    const r=rnd(),L=LOCS[Math.floor(rnd()*2)];let out,kind;
    const before=await census();
    if(r<0.45||done.length===0){kind='receipt';const q=(1+Math.floor(rnd()*20000)/1000).toFixed(3),v=(1+Math.floor(rnd()*500000)/100).toFixed(2);
      out=await refusal(async()=>{const x=await receive(q,v,{item:ctx.rice,L});done.push(x.movement_id);return 'OK';});}
    else if(r<0.85){kind='issue';const h=await at_loc(L);const q=(Math.floor(h*(rnd()*1.2)*1000)/1000)||0.001;
      out=await refusal(async()=>{const x=await issue(q.toFixed(3),{item:ctx.rice,L});done.push(x.movement_id);return 'OK';});}
    else{kind='reversal';const m=done[Math.floor(rnd()*done.length)];
      out=await refusal(async()=>{const x=await call({o:await occ(),slot:'inv17-'+step,req:null,original:m});done.push(x.movement_id);return 'OK';});}
    const ch=delta(before,await census());
    if(out==='OK')tally.ok++;else{tally.refused[out]=(tally.refused[out]??0)+1;
      if(!ALLOWED.includes(out))bad.push(step+' '+kind+': unexpected '+out);
      if(!same(ch,{'ops.occurrence':1}))bad.push(step+' '+kind+': a refusal wrote '+JSON.stringify(ch));}
    const p=await pool({item:ctx.rice}),q=num(p.q),v=num(p.v),gl=num(await books());
    if(q<0||v<0||(q===0)!==(v===0))bad.push(step+' '+kind+': pool '+p.q+' / '+p.v);
    for(const LL of LOCS)if(await at_loc(LL)<0)bad.push(step+' '+kind+': a location went negative');
    if(Math.abs(gl-v)>1e-9)bad.push(step+' '+kind+': inventory account '+gl+' differs from the pool value '+v);}
  o.sequence={tally,violations:bad,final:await pool({item:ctx.rice}),unbalanced:await unbalanced()};
  ok(tally.ok>=30,'the sequence commits at least 30 of 60 steps (it ran '+tally.ok+')');
  ok(bad.length===0,'after every step: pool and every location never negative, zero quantity if and only if zero value, every refusal writes nothing, and the inventory account equals the pool value');
  ok(o.sequence.unbalanced===0,'every journal in the database is balanced with at least two lines');
  }
});

// ======================================================================== rollback after each side fails, independent observer
await test('ES-11',async(o,ok)=>{
  const obs=session();
  try{
    const look=async()=>(await obs`SELECT (SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.cost_layer) c,(SELECT count(*)::int FROM fin.journal) j,(SELECT count(*)::int FROM inv.stock_account) a`)[0];
    const base=await look();const before=await census();
    // 1. the caller fails after a successful movement + journal: while open the observer sees nothing, after the rollback nothing
    let inside,during;
    await rolledBack(async tx=>{const r=await receive('1','10',{},tx);inside=(await tx`SELECT count(*)::int n FROM inv.movement WHERE id=${r.movement_id}`)[0].n;during=await look();});
    o.caller_fail={inside,during};ok(inside===1&&JSON.stringify(during)===JSON.stringify(base),'inside the transaction the movement exists; the observer sees nothing while it is open');
    // 2. the journal side refuses after the stock rows were written (no period for the date)
    const j=await refusal(()=>admin.begin(tx=>receive('1','10',{when:monthsAhead(5).toISOString()},tx)));o.journal_side=j;
    ok(j==='23514:journal_no_period_for_posted_at','the journal side refuses');
    // 3. the stock side refuses after the caller's own journal in the same transaction
    const s=await refusal(()=>admin.begin(async tx=>{await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${await occ(A.T,tx)}::uuid,'FIN_JOURNAL','own',${POLICY}::uuid,
        ${at()}::timestamptz,${tx.json([{account_id:ctx.INV,business_id:BA,site_id:SA,side:'DEBIT',transaction_amount:'1',currency:'XTS',fx_rate:'1'},
        {account_id:ctx.GRNI,business_id:BA,site_id:SA,side:'CREDIT',transaction_amount:'1',currency:'XTS',fx_rate:'1'}])}::jsonb,NULL)`;
      return issue('100000',{},tx);}));
    o.stock_side=s;ok(s===R.negative,'the stock side refuses after the caller\'s journal');
    o.after=await look();o.changed=delta(before,await census());
    ok(JSON.stringify(o.after)===JSON.stringify(base)&&empty(o.changed),'the independent observer sees no partial effect of any of the three: no movement, layer, journal, account or occurrence');
  }finally{await obs.end();}
  const rr=await nw(()=>admin.begin('isolation level repeatable read',async tx=>receive('1','10',{},tx)));o.repeatable_read=rr.out;
  ok(rr.out.startsWith('C1E03:')&&empty(rr.changed),'REPEATABLE READ refused before any write');
});

// ======================================================================== one writer per effect
await test('ES-12',async(o,ok)=>{
  const [m]=await admin`SELECT * FROM inv.movement LIMIT 1`,[a]=await admin`SELECT * FROM inv.stock_account LIMIT 1`,[c]=await admin`SELECT * FROM fin.cost_layer LIMIT 1`;
  const rows={'inv.stock_account':{...a,id:uuid(),location_id:LA2},'inv.movement':{...m,id:uuid(),movement_slot:'direct'},'fin.cost_layer':{...c,id:uuid(),movement_id:m.id,method_version_ref:ctx.MREF_OLD}};
  for(const t of STOCK){
    const own=await nw(()=>admin`INSERT INTO ${admin.unsafe(t)} ${admin(rows[t])}`);o[t+':owner']=own.out;
    ok(own.out===R.guard(t)&&empty(own.changed),t+': the owner\'s direct insert is refused by the producer guard');
    const def=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
      await tx`INSERT INTO ${tx.unsafe(t)} ${tx(rows[t])}`;}));o[t+':definer']=def.out;
    ok(def.out===R.guard(t)&&empty(def.changed),t+': the definer without the engine flag is refused');
    const flag=await nw(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.e2_stock_engine','1',true)`;await tx`INSERT INTO ${tx.unsafe(t)} ${tx(rows[t])}`;}));
    ok(flag.out===R.guard(t)&&empty(flag.changed),t+': the engine flag alone (not the definer) is refused');
    const app=await refusal(()=>w`INSERT INTO ${w.unsafe(t)} (id) VALUES (${uuid()})`);ok(app.startsWith('42501:'),t+': the app role 42501');
    const up=await refusal(()=>admin`UPDATE ${admin.unsafe(t)} SET id=id`),del=await refusal(()=>admin`DELETE FROM ${admin.unsafe(t)}`);
    ok(up.endsWith('identity is immutable')&&del===up,t+': update and delete refused');}
  o.flag_left=(await admin`SELECT coalesce(current_setting('c10.e2_stock_engine',true),'') f`)[0].f;ok(o.flag_left==='','no engine flag survives a call');
  const ctxKept=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;await receive('1','10',{},tx);
    const c2=(await tx`SELECT current_setting('c10.aud_tenant',true) c, coalesce(current_setting('c10.e2_stock_engine',true),'') f, coalesce(current_setting('c10.e1_native_journal',true),'') j`)[0];
    const later=await refusal(()=>tx.savepoint(s=>s`INSERT INTO inv.movement ${s(rows['inv.movement'])}`));throw Object.assign(new Error('rollback'),{v:{...c2,later}});}).catch(e=>e.v);
  o.ctx=ctxKept;ok(ctxKept?.c==='caller-context'&&ctxKept.f===''&&ctxKept.j===''&&ctxKept.later===R.guard('inv.movement'),'the caller context and both engine flags are restored; a later direct insert in the same transaction is still refused');
});

// ======================================================================== synthetic never promoted
await test('ES-13',async(o,ok)=>{
  o.live=await seen(A.T);ok(o.live.m>0&&o.live.c>0&&o.live.a>0,'with the live marker the definer sees tenant A stock');
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');
    const x=await nw(()=>receive('1','10'));o.dead_call=x.out;ok(x.out===R.unarmed&&same(x.changed,{'ops.occurrence':1}),'dead marker: the engine refuses 55000, no stock row');
    o.dead_seen=await seen(A.T);ok(o.dead_seen.m===0&&o.dead_seen.c===0&&o.dead_seen.a===0,'dead marker: no stock account, movement or layer visible to the definer');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.again=await seen(A.T);ok(JSON.stringify(o.again)===JSON.stringify(o.live),'marker live again: visible again');
  await rolledBack(async tx=>{
    await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;
    o.copied_call=await refusal(()=>tx.savepoint(async s=>receive('1','10',{},s)));
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    o.copied_seen=(await tx`SELECT (SELECT count(*)::int FROM inv.stock_account) a,(SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.cost_layer) c`)[0];});
  ok(o.copied_call===R.unarmed&&o.copied_seen.a===0&&o.copied_seen.m===0&&o.copied_seen.c===0,'copied database: the engine refuses and nothing is visible');
  const RT=uuid();await admin`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${RT},1,now(),now(),'Synthetic reserved',${H.PLAN},'RESERVED',${'setup-b04es-r-'+RT.slice(0,6)},${P.maker},${'3'.repeat(64)})`;
  const r=await nw(()=>call({T:RT,o:uuid(),slot:'rt',req:rq('RECEIPT','1',{value:'1'})}));ok(r.out==='55000:HELD: tenant unknown or not ACTIVE'&&empty(r.changed),'a tenant not ACTIVE: 55000');
});

// ======================================================================== request shape
await test('ES-14',async(o,ok)=>{
  const bad={'direction':rq('MOVE','1'),'entity uuid':{...rq('ISSUE','1'),entity_id:'x'},'zero quantity':rq('ISSUE','0'),'13 places':rq('ISSUE','1.0000000000001'),
    '27 digits':rq('ISSUE','1'.repeat(27)),'numeric quantity':{...rq('ISSUE','1'),qty:1},'receipt without value':{...rq('RECEIPT','1',{value:'1'}),value:undefined},
    'issue with value':{...rq('ISSUE','1'),value:'1'},'value with 9 places':rq('RECEIPT','1',{value:'1.000000001'}),'zero value':rq('RECEIPT','1',{value:'0'}),
    'unknown key':{...rq('ISSUE','1'),lot_id:uuid()},'array request':[rq('ISSUE','1')]};
  for(const [label,req] of Object.entries(bad)){const clean=JSON.parse(JSON.stringify(req));const x=await nw(async()=>call({o:uuid(),slot:'shape',req:clean}));o[label]=x.out;
    ok(x.out===R.invalid&&empty(x.changed),label+': 23514, nothing written');}
  for(const s of ['',' ','a'.repeat(121),'slot with space']){const x=await nw(()=>call({o:uuid(),slot:s,req:rq('ISSUE','1')}));ok(x.out===R.invalid,'slot '+JSON.stringify(s.slice(0,12))+': 23514');}
});

// ======================================================================== tracked items and FEFO stay held
await test('ES-15',async(o,ok)=>{
  o.lots=(await admin`SELECT count(*)::int n FROM inv.stock_account WHERE lot_id IS NOT NULL`)[0].n;ok(o.lots===0,'no stock account carries a lot (C029)');
  o.lot_profile=await refusal(()=>as('setter',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json({business_id:BA,item_id:ctx.bare,expected_revision:0,
    effective_from:new Date(Date.now()+500).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
    tracking_mode:'LOT',expiry_required:true,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:ctx.U.kg,purchase_uom_id:ctx.U.kg,sales_uom_id:ctx.U.kg})}, ${key('p')})`));
  ok(/^(55000|23514):/.test(o.lot_profile),'a LOT / expiry item profile cannot be stored (115 TRACKING_MODE_HELD)');
  const [src]=await admin`SELECT prosrc FROM pg_proc WHERE oid='api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)'::regprocedure`;
  const i=src.prosrc.indexOf("prof.tracking_mode <> 'BULK' OR prof.expiry_required"),w=src.prosrc.indexOf('INSERT INTO inv.movement');
  ok(i>0&&w>i&&src.prosrc.includes('HELD: STOCK_TRACKING_HELD'),'the engine refuses any tracking other than BULK (FEFO) with STOCK_TRACKING_HELD before any write');
  ok(src.prosrc.includes("VALUES (acct,p_tenant,1,at,at,loc,ent,NULL,itm,NULL,'AVAILABLE',loc,'org.location',NULL)"),'the engine writes every stock account with lot_id and variant_id NULL');
});

notRun('ES-16','authorization before field refusal, one audit row per command and FEFO allocation over lots need the public stock command (IssueStock, ConfirmReceipt, ReverseStockMovement) and admitted lots; this card builds the private engine only and keeps those commands HELD',
  ['E4 ConfirmReceipt (card #172) or the first IssueStock card: K-1 SUPPORTED with its own K-5 row, authorization before field refusal, one command receipt and one audit row per command in the same transaction as this engine call, a retry returns the original receipt',
   'E7 TR-D lot / expiry with FEFO (card #175, C029 re-entry, tracking LOT / SERIAL in K-133): lots on inv.stock_account, earliest expiry first, inv.fefo_exception approval']);

await finish('b04_es_postgres');
