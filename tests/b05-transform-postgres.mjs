// B05 card B5-2 #188 making goods (C-035 ReleaseWorkOrder, C-036 ConsumeInputs, C-212 ReturnInputs, C-037 RecordYield, all r1; migrations 213 and 214
// PROVISIONAL), receipt key b05_transform_postgres. Center H-20.3, H-21.4, H-21.5, K-150, K-152 (3), K-153, K-158. Real PostgreSQL, SYNTHETIC data only, a
// throwaway database migrated through the whole chain. The B5-2-INT cases are those of b05/design/contracts.json.
//   B5-2-TR-01  storage: keys, rules, the forward tables opened behind their guard, the account role, the sheets, K-1 and K-5.
//   B5-2-TR-02  the release: every row of an order; what it refuses.
//   B5-2-TR-03  the state of an order is worked out.
//   B5-2-TR-04  materials taken: shapes, places, papers, times; goods outside the recipe.
//   B5-2-TR-05  materials returned: to the last digit, never more than was taken, the same place and lot.
//   B5-2-TR-06  the recipe was not followed: another person, exactly this yield, a ceiling, nobody who handled the materials.
//   B5-2-TR-07  nothing good came out; an order that was never begun; goods without a cost.
//   B5-2-TR-08  the value over several lines adds up; a line worth nothing.
//   B5-2-TR-09  lots that are made: their code, date and day; the links and their quantities; the trace over two levels.
//   B5-2-TR-10  no lot is made of itself, also when two yields try it together.
//   B5-2-TR-11  at once: two yields of one order, a yield against a consumption, one key.
//   B5-2-TR-12  the read, and who may read.
//   B5-2-TR-13  a long one: 101 lots into 20 lots; more than 10000 links are HELD.
//   B5-2-TR-14  stock, WORK_IN_PROGRESS, orders and links agree at the end.
//   B5-2-INT-01 to -18  the integrity catalogue.
// Left out in r1, so there is no case for it: TransformLot; a yield in parts; goods made together with others; labour and overhead; taking a yield or a
// consumption back (INT-05 shows that it is HELD); cancelling an order; the read of a trace.
// Disclosed: legal entities, businesses, sites, places, time zones and the three method definitions are direct synthetic rows (the native route of a method
// is VM-11 of tests/b04-eng-valuation-method-postgres.mjs). The fiscal period is moved away for one case (INT-04). SetBusinessItemProfile is promoted here only.
// Usage: node tests/b05-transform-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b05tr',['buyer','head','clerk','setter','other','cook','baker','lead','picker','nobody']);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}},okOr=t=>t?.result_id?'OK':t,detail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback'),MFG=['mfg.work_order','mfg.wip_record','mfg.wip_input_line','mfg.input_return','mfg.yield','mfg.yield_output_line','mfg.yield_waste_line','mfg.transformation','mfg.transform_input_line','mfg.transform_output_line','mfg.transform_loss_line'];
const WRITES=[...MFG,'inv.stock_lot','inv.lot_genealogy_edge','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','pol.effect_enforcement'];
const none=c=>!WRITES.some(t=>c[t]);   // nothing made, moved or posted; the paper written for the attempt has its own receipt
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','head','clerk','setter','cook','baker','lead','picker','nobody'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{await H.routePolicy(o.a,'AuthorizePurchase');await H.routePolicy(o.b,'AuthorizePurchase');}});
const A=worlds.a,B=worlds.b;
for(const X of [A,B])await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${X.T}::uuid,${X.R}::uuid,'PublishRecipeBOM'::text,'NONMONETARY'::text)`);
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),release=call('release_work_order','wo'),consume=call('consume_inputs','ci'),giveBack=call('return_inputs','ri'),finishOrder=call('record_yield','ry'),turn=call('transform_lot','tl'),publish=call('publish_recipe_bom','rb');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places, time zones
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b05tr-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b05tr-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b05tr-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'tr-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-tr-'+SI.slice(0,8)},${'0'.repeat(64)})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to) VALUES (${SC},${X.T},'SITE',${Bz.E},${Bz.id},${SI},now()-interval '10 minutes',NULL)`;return {id:SI,scope:SC};};
const location=async(X,who,SI)=>{const L=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation');
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.location',${O},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI.id},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d},${O})`;return L;};
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
const BA=await business(A,EA.E),BA2=await business(A,EA.E),BX=await business(A,EA2.E),BB=await business(B,EB.E);for(const b of [BA,BA2,BX])b.X=A;BB.X=B;
const SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA),SB2=await site(A,'owner',BA2),SX=await site(A,'owner',BX),SB=await site(B,'other',BB);
const LA=await location(A,'owner',SA),LAb=await location(A,'owner',SA),LA2=await location(A,'owner',SA2);
// two zones 24 hours apart: the same clock, the next day; the pair is chosen so that no midnight falls into the run
const PAIR=new Date().getUTCHours()===10?['Pacific/Honolulu','Pacific/Kiritimati']:['Pacific/Pago_Pago','Pacific/Tongatapu'];const [WEST,EAST]=PAIR;
const localDay=tz=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const D0=localDay(WEST),day=k=>new Date(Date.parse(D0+'T00:00:00Z')+k*DAY).toISOString().slice(0,10);   // day(0): today in WEST; day(1): today in EAST
const zone=async(X,Bz,tz,who,prior=null)=>{const id=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');await admin.begin(async tx=>{
  await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.locale_policy',${O},${'0'.repeat(64)},${P[who]},now(),now(),'RECORDED')`;
  if(prior)await tx`SET LOCAL session_replication_role=replica`;   // a later version needs a review (C-303); this suite has none and writes the row directly
  await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
      terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
    SELECT ${id},${X.T},${O},${prior?2:1},now(),'EFFECTIVE',${Bz.scope},${Bz.id},${Bz.E},p.formatter,${tz},'XTS','XX',${prior?tx`now()`:FROM},${prior?uuid():null},p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,
      ${prior?'BUSINESS_TIMEZONE':'BOOTSTRAP'},${prior},${P[who]},${d} FROM org.language_profile p ORDER BY p.profile_key LIMIT 1`;});return id;};
await zone(A,BA,WEST,'owner');
const PAPERS=['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RegisterStockSheetEvidence','RecordReceiptEvidence'],FOUR=['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield'],FIVE=[...FOUR,'TransformLot'];
for(const s of [SA,SA2,SB2,SX])for(const a of PAPERS)await grantAt(A,'head',a,s.scope);for(const a of [...PAPERS,...FIVE])await grantAt(B,'other',a,SB.scope);
for(const s of [SA,SA2,SB2,SX])for(const a of FIVE)await grantAt(A,'baker',a,s.scope);await grantAt(A,'picker','ConsumeInputs',SA.scope);await grantAt(A,'rev2','ConsumeInputs',SA.scope);for(const a of ['RecordYield','TransformLot'])await grantAt(A,'lead',a,SA.scope);
for(const k of ['lead','clerk'])for(const a of ['RecordYield','TransformLot'])await A.grant(k,a);await A.grant('buyer','AuthorizePurchase');await A.grant('cook','PublishRecipeBOM');for(const b of [BA,BA2,BX])await grantAt(A,'cook','PublishRecipeBOM',b.scope);

// ======================================================================== before a synthetic context
await test('B5-2-INT-13',async(o,ok)=>{
  const id=uuid(),l={line_key:'a',item_id:id,qty:'1',uom_id:id};
  for(const [k,f,q] of [['release',release,{bom_version_id:id,site_id:SA.id,output_item_id:id,planned_qty:'1',planned_start:iso()}],['consume',consume,{work_order_id:id,input_lines:[{...l,location_id:id}],evidence_ids:[id]}],
      ['return',giveBack,{work_order_id:id,issue_ref:id,lines:[{...l,source_line_id:id}],actual_at:iso(),evidence_id:id}],['yield',finishOrder,{work_order_id:id,output_lines:[],waste_lines:[],cost_evidence_ids:[id],final:true}],['transform',turn,{method_version_id:id,input_lines:[{...l,location_id:LA}],output_lines:[{...l,line_key:'b',location_id:LA}],loss_lines:[],cost_evidence_ids:[id]}]]){
    const r=await nw(()=>f('baker',A,q));o[k]=r.out;ok(r.out.startsWith('55000:HELD: SYNTHETIC_CONTEXT_REQUIRED')&&empty(r.changed),k+': nothing without a live synthetic context');}
  o.marker=(await admin`SELECT a.attnotnull nn, (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=a.attrelid AND contype='f' AND conkey=ARRAY[a.attnum]) fk FROM pg_attribute a WHERE a.attrelid='mfg.work_order'::regclass AND a.attname='synthetic_marker_id'`)[0];
  ok(o.marker?.nn&&o.marker.fk.includes('foundation.synthetic_isolation_marker(id)'),'every order names its synthetic context');
  o.pol=await admin`SELECT p.polrelid::regclass::text t, p.polcmd::text c, coalesce(pg_get_expr(p.polqual,p.polrelid),'')||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'') e FROM pg_policy p WHERE p.polrelid::regclass::text = ANY(${[...MFG,'inv.lot_genealogy_edge']}) ORDER BY 1,2`;
  ok(o.pol.length===25&&o.pol.every(p=>p.e.includes('rls_tenant()')&&p.e.includes('live_synthetic_marker()')),'the eleven tables and the links are read and written under the live context only');o.pol=o.pol.length;
});
await H.normalMode();

// ---------------------------------------------------------------- units, goods, periods, accounts, methods, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),third:await unit(A.T,'third','MASS',0)};
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');await conv(U.third,U.kg,'1','3');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);
// the switch pack.production of a business, by the public command; it loosens no control, so nobody is asked
for(const e of [EA,EA2])await grantAt(A,'setter','SetBusinessOption',e.L);await A.grant('setter','SetBusinessOption');
const revs={},option=async(b,option_key,value,over={})=>{const k=b.id+option_key,r=await as('setter',tx=>tx`SELECT * FROM api.set_business_option(${S('setter')},${A.T}::uuid,
  ${tx.json({entity_id:b.E,business_id:b.id,option_key,mode:'VALUE',value:String(value),reason:'synthetic option',expected_revision:revs[k]??0,...over})},${key('op')})`.then(one));revs[k]=(revs[k]??0)+1;return r;};
const makes=(b,on)=>option(b,'pack.production',on);
for(const b of [BA,BA2,BX])await makes(b,true);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={})=>setProfile('setter',A.T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL','SELLABLE'],can_buy:true,can_sell:true,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:U.kg,purchase_uom_id:U.kg,sales_uom_id:U.kg,...over});
const LOT={tracking_mode:'LOT'},DATED={tracking_mode:'LOT',expiry_required:true},MADE={can_manufacture:true},I={};
const goods=async(over,names,bs=[BA])=>{for(const k of names){I[k]??=await regItem('setter',A.T,'Synthetic '+k,U.kg);for(const b of bs)await profile(b,I[k],over);}};
await goods({},['sugar','flour','rye','salt'],[BA,BA2,BX]);await goods(LOT,['milk','many','seed']);await goods({},['milk'],[BA2,BX]);
await goods(MADE,['sweet','bread','cake','loaf'],[BA]);await goods(MADE,['sweet'],[BA2,BX]);await goods({...MADE,...DATED},['curd']);await goods({...MADE,...LOT},['kheer','whey','mix','batch','ghee']);await goods({},['paint','dye','resin']);await goods(LOT,['oil']);await goods(MADE,['tint','clear']);await goods(DATED,['butter']);const DUST=await regItem('setter',A.T,'Synthetic dust',U.g);await profile(BA,DUST,{...MADE,stock_uom_id:U.g,purchase_uom_id:U.g,sales_uom_id:U.g});
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const E of [EA,EA2])await admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${E.E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const acc=async E=>({INV:await account(E,'1300'),WIP:await account(E,'1350'),GRNI:await account(E,'2100','LIABILITY'),COGS:await account(E,'5100','EXPENSE'),WASTE:await account(E,'5200','EXPENSE')});
const ACC=await acc(EA),ACCX=await acc(EA2);
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);
const role=(E,role_key,account_id,over={})=>as('setter',tx=>tx`SELECT * FROM api.set_account_role(${S('setter')},${A.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
for(const [E,a] of [[EA,ACC],[EA2,ACCX]])for(const [r,k] of [['INVENTORY','INV'],['GOODS_RECEIVED_NOT_INVOICED','GRNI'],['COST_OF_GOODS','COGS'],['STOCK_WASTE','WASTE']])await role(E,r,a[k]);
const method=async(family,version,schema,from='2025-01-01T00:00:00Z',to=null)=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${A.T},${family},${version},${A.R},${schema},${uuid()},${'d'.repeat(64)},${uuid()},${from},${to})`;});return id;};
const MREF=await method('method_version_ref','ApproveOpening/1','c10.stock-valuation-method.r1');await method('method_version_ref','PublishRecipeBOM/1','c10.recipe-method/1');const TREF=await method('method_version_ref','TransformLot/1','c10.transform-method/1');
const dropMethod=id=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pol.registered_definition WHERE id=${id}`;});
const party=(who,X)=>as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)},${X.T}::uuid,${tx.json({party_name:'Synthetic mill',party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})},${key('party')})`).then(r=>r[0].party_id);
const SUP=await party('setter',A);
await sleep(600);

const vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
const order=async(lines,{X=A,who='buyer',E=EA,sup=SUP,uom=U.kg}={})=>{let n=0;const ls=lines.map(([item,qty,price,u])=>({line_key:'L'+(++n),item_id:item,uom_id:u??uom,qty:String(qty),unit_price:String(price)}));
  const limit=[...lines].reduce((a,[,q,p])=>a+Math.ceil(Number(q)*Number(p)+1),0),q={entity_id:E.E,supplier_id:sup,currency:'XTS',approved_limit:String(limit),lines:ls};
  const [{p}]=await admin`SELECT api._purchase_order_plan(${X.T}::uuid,api._purchase_order_request(${admin.json(q)}::jsonb)) AS p`;const asker=X===A?'buyer':'owner';
  const id=one(await as(asker,tx=>tx`SELECT * FROM api.request_effect_approval(${S(asker)},${X.T}::uuid,${X.R}::uuid,'AuthorizePurchase',${p.approved_limit},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of ['rev1','rev2'])await vote(r,X,id);const v=await as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('po')})`.then(one));
  const l=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,l:l.map(x=>x.id)};};
const askRecipe=(who,X,payload,scope=X.R,action='PublishRecipeBOM')=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${scope}::uuid,${action}::text,${tx.json(payload)}::jsonb,'synthetic recipe'::text,'{}'::uuid[],NULL::bigint,
  ${new Date(Date.now()+DAY)}::timestamptz,${key('ra')}::text)`.then(one));
const voteRecipe=async(who,X,id,decision='APPROVE')=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id}`;
  return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));};
const approvedRecipe=async(q,{who='cook',X=A}={})=>{const r=await askRecipe(who,X,q);await voteRecipe('rev1',X,r.request_id);return {...q,review_id:(await voteRecipe('rev2',X,r.request_id)).review_id};};
const recipe=async(q,o={})=>publish(o.who??'cook',o.X??A,await approvedRecipe(q,o),o.ik);
// ---------------------------------------------------------------- papers and requests
let nn=0;
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'tr-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
  return (await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind,subject_kind:intent+'_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:sha(text),captured_at:iso(-1000),
    source_description:'SYNTHETIC paper (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64')})}::jsonb,${key('art')})`.then(one))).artifact_id;};
const note=(po,p=PL.LA)=>paper(p.X,p.s,p.who,'GOODS_RECEIPT_NOTE','GOODS_RECEIPT','goods_receipt','c25-r1',{schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',note_no:'DN-'+(++nn),po_id:po});
const PL={LA:{X:A,E:EA,s:SA,who:'head'},LAb:{X:A,E:EA,s:SA,who:'head'},LA2:{X:A,E:EA,s:SA2,who:'head'}},LOC={LA,LAb,LA2};
const sheet=(kind,s=SA,no='SH-'+(++nn))=>paper(A,s,'head','STOCK_SHEET','STOCK_SHEET','stock_sheet','e5-r1',{schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:no,sheet_kind:kind});
const ORD={};const orderOf=async(item,price,p)=>ORD[item+price]??=await order([[item,100000,price,U.kg]]);
// [qty, lot_code, expiry_date] makes one receipt line
const take=async(at,item,price,lines)=>{const p=PL[at],o=await orderOf(item,price,p);return receive('head',A,{po_id:o.id,actual_at:iso(-200),evidence_ids:[await note(o.id,p)],
  receipt_lines:lines.map(([qty,lot_code,expiry_date])=>({po_line_id:o.l[0],qty_received:String(qty),uom_id:U.kg,location_id:LOC[at],condition:'ACCEPTED',...(lot_code===undefined?{}:{lot_code}),...(expiry_date===undefined?{}:{expiry_date})}))});};
const L=(item_id,qty,over={})=>({line_key:'L'+(++nn),item_id,qty:String(qty),uom_id:U.kg,...over}),IN=(item,qty,over={})=>L(item,qty,{location_id:LA,...over});
const RQ=async(item,batch,lines,{b=BA,revision=1,from=1500}={})=>({business_id:b.id,output_item_id:item,revision,input_lines:lines.map(([i,q,u])=>({line_key:'R'+(++nn),item_id:i,qty:String(q),uom_id:u??U.kg})),planned_yield:String(batch),routing_ref:null,effective_from:iso(from)});
// a published recipe: {bom, from}; an order may name it at once when it starts after the recipe does
const cookbook=async(item,batch,lines,over={})=>{const q=await RQ(item,batch,lines,over),v=await recipe(q);const [r]=await admin`SELECT id FROM mfg.bom WHERE recipe_version_id=${v.subject_ref}`;return {id:r.id,from:q.effective_from,item};};
const WQ=(r,qty,over={})=>({bom_version_id:r.id,site_id:SA.id,output_item_id:r.item,planned_qty:String(qty),planned_start:new Date(Math.max(Date.now(),Date.parse(r.from))).toISOString(),...over});
const start=async(r,qty,over={})=>(await release('baker',A,WQ(r,qty,over))).result_id;
const CQ=async(wo,lines,over={})=>({work_order_id:wo,input_lines:lines,evidence_ids:[await sheet('INPUT_USE')],...over});
const pick=async(wo,lines,over={},who='baker')=>consume(who,A,await CQ(wo,lines,over));
const linesOf=async rec=>admin`SELECT id, line_no::int n, part_no::int p, item_id item, lot_id lot, trim_scale(base_qty)::text q, trim_scale(value)::text v FROM mfg.wip_input_line WHERE parent_id=${rec} ORDER BY line_no, part_no`;
const BQ=async(wo,rec,parts,over={})=>({work_order_id:wo,issue_ref:rec,lines:parts.map(([l,qty,x={}])=>({line_key:'B'+(++nn),source_line_id:l.id,item_id:l.item,qty:String(qty),uom_id:U.kg,...x})),actual_at:iso(-5),evidence_id:await sheet('INPUT_RETURN'),...over});
const back=async(wo,rec,parts,over={})=>giveBack('baker',A,await BQ(wo,rec,parts,over));
const YQ=async(wo,out,waste=[],over={})=>({work_order_id:wo,output_lines:out,waste_lines:waste,cost_evidence_ids:[await sheet('YIELD')],final:true,...over});
const made=async(wo,out,waste=[],over={},who='baker')=>finishOrder(who,A,await YQ(wo,out,waste,over));
const plan=q=>admin`SELECT api._record_yield_plan(${A.T}::uuid,api._record_yield_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
// an approval of exactly this yield; one independent reviewer decides, because no setting was adopted for RecordYield (the default route, 132)
const allow=async(q,amount,reviewer='rev1')=>{const p=await plan(q),id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'RecordYield',${String(amount??Math.ceil(Number(p.value)))},'XTS',${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;await vote(reviewer,A,id);return id;};
const TQ=async(ins,outs,loss=[],over={})=>({method_version_id:TREF,input_lines:ins,output_lines:outs,loss_lines:loss,cost_evidence_ids:[await sheet('TRANSFORM')],...over});
const tplan=q=>admin`SELECT api._transform_lot_plan(${A.T}::uuid,api._transform_lot_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const tallow=async(q,amount='99999',reviewer='rev1')=>{const p=await tplan(q),id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'TransformLot',${amount},'XTS',${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;await vote(reviewer,A,id);return id;};
const turned=async(ins,outs,loss=[],over={})=>{const q=await TQ(ins,outs,loss,over);await tallow(q);return turn('lead',A,q);};
const madeApproved=async(wo,out,waste=[],over={})=>{const q=await YQ(wo,out,waste,over);await allow(q);return finishOrder('lead',A,q);};
const acct=async id=>(await admin`SELECT coalesce(trim_scale(sum(debit_base-credit_base)),0)::text v FROM fin.journal_line WHERE account_id=${id}`)[0].v;
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const job=async id=>(await admin`SELECT state s, version::int v FROM mfg.work_order WHERE id=${id}`)[0];
const lotOf=async(item,code)=>(await admin`SELECT id, expiry_date::text e, manufactured_at m FROM inv.stock_lot WHERE item_id=${item} AND lot_code=${code}`)[0];
// what stands on the account WORK_IN_PROGRESS for one order, from the ledger
const wip=async wo=>(await admin`SELECT coalesce(trim_scale(sum(l.debit_base-l.credit_base)),0)::text v FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id JOIN mfg.work_order o ON o.wip_account_id=l.account_id
  WHERE o.id=${wo} AND j.occurrence_id IN (SELECT occurrence_id FROM mfg.wip_record WHERE work_order_id=o.id UNION ALL SELECT occurrence_id FROM mfg.input_return WHERE work_order_id=o.id UNION ALL SELECT occurrence_id FROM mfg.yield WHERE work_order_id=o.id)`)[0].v;
// what a place holds of an item, by lot code (a dash for goods without a lot), lots that are empty left out
const held=async(item,loc=LA)=>(await admin`SELECT coalesce(g.lot_code,'-')||':'||trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END))::text x FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.to_account_id,m.from_account_id) LEFT JOIN inv.stock_lot g ON g.id=a.lot_id
  WHERE a.item_id=${item} AND a.location_id=${loc} GROUP BY g.lot_code HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<>0 ORDER BY g.lot_code`).map(r=>r.x).join(' ');
const books=async v=>(await admin`SELECT m.movement_slot s, trim_scale(m.qty)::text q, g.lot_code lot, m.from_account_id IS NULL inb, a.location_id loc, trim_scale(c.base_value)::text v,
    (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||l.account_id::text||':'||trim_scale(l.debit_base+l.credit_base)::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) jl
  FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN inv.stock_account a ON a.id=coalesce(m.from_account_id,m.to_account_id) LEFT JOIN inv.stock_lot g ON g.id=a.lot_id JOIN fin.cost_layer c ON c.movement_id=m.id
    JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE r.id=${v.command_receipt_id} ORDER BY string_to_array(substring(m.movement_slot from ':(.*)$'),'.')::int[]`);
const slim=async v=>(await books(v)).map(m=>[m.inb?'+':'-',m.q,m.lot??'-',m.v].join(' '));
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&none(x.changed),k+': '+want);}};

const refusalOf=async p=>{await p;return 'OK';};
// somebody holds this lock: the command waits, and goes on when it is free
const waits=async(name,f)=>{const c=session();try{let p,early;await c.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;let done=false;p=value(f).then(x=>{done=true;return x;});await sleep(1500);early=done;});return {early,after:okOr(await p)};}finally{await c.end();}};
// ======================================================================== storage
await test('B5-2-TR-01',async(o,ok)=>{
  o.cons=Object.fromEntries((await admin`SELECT conrelid::regclass::text||'.'||conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid::regclass::text = ANY(${[...MFG,'inv.lot_genealogy_edge','fin.account_role_assignment']})`).map(r=>[r.n,r.d]));
  const has=(n,d)=>ok(o.cons[n]===d,n+': '+d);
  has('mfg.work_order.work_order_one_number','UNIQUE (tenant_id, site_id, work_order_no)');has('mfg.wip_record.wip_record_one_sheet','UNIQUE (tenant_id, evidence_ref)');has('mfg.input_return.input_return_one_sheet','UNIQUE (tenant_id, evidence_id)');
  has('mfg.yield.yield_one_per_order','UNIQUE NULLS NOT DISTINCT (tenant_id, work_order_id, follows_reversal_id)');has('mfg.yield.yield_one_sheet','UNIQUE (tenant_id, evidence_ref)');has('mfg.wip_input_line.wip_input_line_one_movement','UNIQUE (tenant_id, movement_id)');
  for(const t of ['mfg.wip_input_line.wip_input_line','mfg.yield_output_line.yield_output_line'])has(t+'_lot_of_item','FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT');
  has('inv.lot_genealogy_edge.lot_genealogy_edge_admitted',"CHECK ((edge_kind = ANY (ARRAY['YIELD'::text, 'TRANSFORM'::text])))");has('inv.lot_genealogy_edge.lot_genealogy_edge_not_itself','CHECK ((input_lot_id <> output_lot_id))');
  ok(!o.cons['inv.lot_genealogy_edge.lot_genealogy_edge_unadmitted']&&o.cons['fin.account_role_assignment.ara_role_known'].includes('WORK_IN_PROGRESS'),'the links are opened, the account role is known');o.cons=Object.keys(o.cons).length;
  o.k1=(await admin`SELECT action_key||':'||state||':'||subject_kind||':'||first_owner_default r FROM iam.grantable_action WHERE action_key = ANY(${FOUR}) ORDER BY 1`).map(r=>r.r);
  ok(o.k1.join()==='ConsumeInputs:SUPPORTED:MONETARY:false,RecordYield:SUPPORTED:MONETARY:false,ReleaseWorkOrder:SUPPORTED:NONMONETARY:false,ReturnInputs:SUPPORTED:MONETARY:false','K-1');
  o.k5=(await admin`SELECT DISTINCT work_class r FROM sas.action_work_class WHERE action_key = ANY(${FOUR})`).map(r=>r.r);ok(o.k5.join()==='MANDATORY','K-5');
  o.fk=(await admin`SELECT c.conrelid::regclass::text||'.'||c.conname n FROM pg_constraint c WHERE c.contype='f' AND c.conrelid::regclass::text = ANY(${MFG}) AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND (string_to_array(i.indkey::text,' ')::int2[])[1:cardinality(c.conkey)] @> c.conkey)`).map(r=>r.n).filter(n=>!/tenant_id_fkey$/.test(n));
  ok(o.fk.length===0,'every key between tables has its index');
});

// ======================================================================== the account role
await test('B5-2-TR-01b',async(o,ok)=>{
  o.kind=await refusal(()=>role(EA,'WORK_IN_PROGRESS',ACC.GRNI));ok(o.kind.startsWith('23514:'),'an ASSET account only');
  o.same=await refusal(()=>role(EA,'WORK_IN_PROGRESS',ACC.INV));ok(o.same.startsWith('23514:'),'not the account of the stock itself: '+o.same);
  o.unknown=await refusal(()=>role(EA,'LABOUR_IN_PROGRESS',ACC.WIP));ok(o.unknown.startsWith('23514:'),'no other new role');
});

// ======================================================================== the release
let SWEET=await cookbook(I.sweet,10,[[I.milk,8],[I.sugar,1500,U.g]]);
let W1;
await test('B5-2-TR-02',async(o,ok)=>{
  const F=SWEET.from,r=async(over,who='baker')=>release(who,A,WQ(SWEET,10,over));
  await refused(ok,o,{no_account:[()=>r({}),'55000:HELD: ACCOUNT_ROLE_UNASSIGNED: WORK_IN_PROGRESS']});await role(EA,'WORK_IN_PROGRESS',ACC.WIP);
  const other=await cookbook(I.sweet,10,[[I.sugar,1]],{b:BA2});
  await refused(ok,o,{
    unknown_recipe:[()=>r({bom_version_id:uuid()}),'23503:work_order_recipe_unknown'],recipe_of_another_shop:[()=>r({bom_version_id:other.id}),'23503:work_order_recipe_unknown'],another_good:[()=>r({output_item_id:I.bread}),'23514:work_order_recipe_of_another_item'],
    before_the_recipe:[()=>r({planned_start:new Date(Date.parse(F)-1).toISOString()}),'23514:work_order_recipe_not_in_force'],too_early:[()=>r({planned_start:iso(-367*DAY)}),'23514:work_order_start_out_of_range'],too_late:[()=>r({planned_start:iso(367*DAY)}),'23514:work_order_start_out_of_range'],
    finer_than_the_unit:[()=>r({planned_qty:'1.0001'}),'23514:stock_qty_precision'],nothing:[()=>r({planned_qty:'0'}),'23514:release_work_order_request_invalid'],a_number:[()=>r({planned_qty:5}),'23514:release_work_order_request_invalid'],
    more_members:[()=>r({note:'x'}),'23514:release_work_order_request_invalid'],no_start:[()=>r({planned_start:null}),'23514:release_work_order_request_invalid'],a_day:[()=>r({planned_start:'2026-01-01'}),'23514:release_work_order_request_invalid'],
    unknown_site:[()=>r({site_id:uuid()}),'42501:authority held'],without_the_right:[()=>r({},'picker'),'42501:']});
  await makes(BA,false);
  await refused(ok,o,{switched_off:[()=>r({}),'55000:HELD: PRODUCTION_CAPABILITY_HELD']});await makes(BA,true);
  const n=await nw(async()=>{o.first=await r({});return 'OK';});W1=o.first.result_id;o.changed=n.changed;
  ok(n.changed['mfg.work_order']===1&&!n.changed['inv.movement']&&!n.changed['fin.journal'],'one order; no stock moves and nothing is posted');
  const [x]=await admin`SELECT * FROM mfg.work_order WHERE id=${W1}`;o.row=x;
  ok(x.site_id===SA.id&&x.business_id===BA.id&&x.entity_id===EA.E&&x.bom_version_ref===SWEET.id&&x.output_item_id===I.sweet&&Number(x.planned_qty)===10&&x.state==='RELEASED'&&Number(x.version)===1&&Number(x.work_order_no)===1&&x.wip_account_id===ACC.WIP,'the order: shop, recipe, good, quantity, number 1, the account its materials wait on');
  o.second=(await proj(await r({}))).work_order_no;o.other_site=(await proj(await r({site_id:SA2.id}))).work_order_no;ok(o.second===2&&o.other_site===1,'the number runs per shop');
  const two=[session(),session()];try{const q=await Promise.all(two.map(c=>value(()=>release('baker',A,WQ(SWEET,1),undefined,c))));o.at_once=q.map(okOr);ok(o.at_once.join()==='OK,OK','two releases at once: two numbers');}finally{await Promise.all(two.map(c=>c.end()));}
  const B2=await cookbook(I.sweet,10,[[I.milk,9]],{revision:2,from:3000});
  await refused(ok,o,{superseded:[()=>r({planned_start:B2.from}),'23514:work_order_recipe_not_in_force']});
  o.old_until_then=await refusal(()=>r({planned_start:new Date(Date.parse(B2.from)-1).toISOString()}));ok(o.old_until_then==='OK','the first recipe until the second one starts');
  SWEET=await cookbook(I.sweet,10,[[I.milk,8],[I.sugar,1500,U.g]],{revision:3,from:4500});   // the rest of the suite works by this one
  // a shop that is paused at this moment, seen inside a transaction that is given back
  o.paused=(await refusal(()=>as('baker',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (${uuid()},${A.T},${SA.id},1,'PAUSE',clock_timestamp(),'synthetic',${uuid()},${P.owner},${uuid()},clock_timestamp(),${'p-'+uuid().slice(0,8)},${'0'.repeat(64)})`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`SELECT * FROM api.release_work_order(${S('baker')},${A.T}::uuid,${tx.json(WQ(SWEET,1))},${key('wo')})`;throw ROLL;},admin)));ok(o.paused==='23514:work_order_site_not_active','a paused shop starts nothing: '+o.paused);
  o.number=await waits('mfg.work_order.no:'+A.T+':'+SA2.id,()=>release('baker',A,WQ(SWEET,1,{site_id:SA2.id})));ok(o.number.early===false&&o.number.after==='OK','one release of a shop at a time');
  const gone=await cookbook(I.loaf,1,[[I.flour,1]]);await profile(BA,I.loaf,{expected_revision:1,can_manufacture:false});await sleep(500);
  await refused(ok,o,{not_made_here_now:[()=>release('baker',A,WQ(gone,1)),'23514:work_order_output_not_made_here']});
});

// ======================================================================== the worked example
await take('LA',I.milk,50,[[10,'M-1',day(5)]]);await take('LA',I.milk,56,[[10,'M-2',day(9)]]);await take('LA',I.sugar,80,[[20]]);
let C1,R1,Y1,CQ1,K1=key('first'),YQ1,YK=key('yield');
await test('B5-2-INT-14',async(o,ok)=>{
  // milk 53 a kilogram on average (10 at 50, 10 at 56), sugar 80; the recipe for 10: 8 milk, 1.5 sugar
  CQ1=await CQ(W1,[IN(I.milk,'9'),IN(I.sugar,'2000',{uom_id:U.g})]);C1=await consume('baker',A,CQ1,K1);o.taken=await slim(C1);
  ok(o.taken.join()==='- 9 M-1 477,- 2 - 160','9 kg of milk at 53 from the lot that goes first, 2 kg of sugar at 80');o.wip1=await wip(W1);ok(o.wip1==='637','637 wait on WORK_IN_PROGRESS');
  const ls=await linesOf(C1.result_id);R1=await back(W1,C1.result_id,[[ls[0],'1'],[ls[1],'500',{uom_id:U.g}]]);o.returned=await slim(R1);ok(o.returned.join()==='+ 1 M-1 53,+ 0.5 - 40','1 kg of milk and half a kilogram of sugar go back at what they left with');o.wip2=await wip(W1);ok(o.wip2==='544','544 stay');
  YQ1=await YQ(W1,[IN(I.sweet,'6'),IN(I.sweet,'4000',{uom_id:U.g,location_id:LAb})]);Y1=await finishOrder('baker',A,YQ1,YK);o.made=await slim(Y1);
  ok(o.made.join()==='+ 6 - 326.4,+ 4 - 217.6','10 kg of sweet carry the 544: 54.4 a kilogram');o.wip3=await wip(W1);ok(o.wip3==='0','nothing waits any more');
  o.answer=await proj(Y1);ok(o.answer.recipe_followed===true&&o.answer.approval_request_id===null&&o.answer.value==='544'&&o.answer.output_qty==='10'&&o.answer.waste_qty==='0','the recipe was followed: no second person');
  o.shelf=await held(I.sweet,LA)+' '+await held(I.sweet,LAb);ok(o.shelf==='-:6 -:4','each line in its place');
});
const rowsOf=v=>admin`SELECT j.id, (SELECT json_agg(json_build_array(l.account_id,l.debit_base::text,l.credit_base::text) ORDER BY l.line_no) FROM fin.journal_line l WHERE l.journal_id=j.id) l, (SELECT count(*)::int FROM inv.movement m WHERE m.occurrence_id=j.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot) m,
  j.policy_version_id p, j.default_route_id d FROM fin.journal j JOIN ops.command_receipt r ON r.occurrence_id=j.occurrence_id WHERE r.id=${v.command_receipt_id} ORDER BY j.effect_slot`;
await test('B5-2-INT-01',async(o,ok)=>{
  for(const [k,v,dr,cr] of [['consume',C1,ACC.WIP,ACC.INV],['return',R1,ACC.INV,ACC.WIP],['yield',Y1,ACC.INV,ACC.WIP]]){const js=await rowsOf(v);o[k]=js.map(j=>j.l);
    ok(js.length===2&&js.every(j=>j.l.length===2&&j.l[0][0]===dr&&j.l[1][0]===cr&&Number(j.l[0][1])>0&&j.l[0][1]===j.l[1][2]&&Number(j.l[0][2])===0),k+': a debit and a credit of the same amount on the right two accounts');}
});
await test('B5-2-INT-06',async(o,ok)=>{
  for(const [k,v] of [['consume',C1],['return',R1],['yield',Y1]]){const js=await rowsOf(v),[{x}]=await admin`SELECT count(DISTINCT m.xmin::text)::int + count(DISTINCT j.xmin::text)::int x FROM inv.movement m JOIN fin.journal j ON j.occurrence_id=m.occurrence_id JOIN ops.command_receipt r ON r.occurrence_id=m.occurrence_id WHERE r.id=${v.command_receipt_id}`;
    o[k]={n:js.length,tx:x};ok(js.every(j=>j.m===1&&j.p===null&&j.d)&&(await books(v)).length===js.length,k+': every movement with its one journal, which names the default approval route');}
});
await test('B5-2-INT-02',async(o,ok)=>{
  for(const [k,f,q,ik,v,q2] of [['consume',consume,CQ1,K1,C1,{...CQ1,evidence_ids:[uuid()]}],['yield',finishOrder,YQ1,YK,Y1,{...YQ1,actual_at:iso()}]]){
    const a=await nw(async()=>{const r=await f('baker',A,q,ik);return r.replayed&&r.result_id===v.result_id&&r.command_receipt_id===v.command_receipt_id&&r.audit_seq===v.audit_seq?'SAME':'OTHER';});o[k]=a;ok(a.out==='SAME'&&none(a.changed)&&!a.changed['aud.audit_record'],k+': again with its key gives the first answer, nothing new');
    o[k+'_other']=await refusal(()=>f('baker',A,q2,ik));ok(o[k+'_other'].startsWith('23505:idempotency_key_reused_with_different_payload'),k+': the key with another request');}
  o.person=await refusal(()=>consume('picker',A,CQ1,K1));ok(o.person.startsWith('23505:idempotency_key_reused_by_another_actor'),'the key of another person');o.person_yield=await refusal(()=>finishOrder('lead',A,YQ1,YK));ok(o.person_yield.startsWith('23505:idempotency_key_reused_by_another_actor'),'also of a yield');
  const w2=await start(SWEET,1);
  await refused(ok,o,{paper_twice:[()=>consume('baker',A,{...CQ1,work_order_id:w2}),'23505:stock_sheet_already_used'],
    return_paper_twice:[async()=>giveBack('baker',A,{work_order_id:w2,issue_ref:C1.result_id,lines:[{line_key:'x',source_line_id:uuid(),item_id:I.milk,qty:'1',uom_id:U.kg}],actual_at:iso(),evidence_id:uuid()}),'23503:input_return_issue_unknown']});
  const no='SH-'+(++nn);await pick(w2,[IN(I.sugar,'0.1')],{evidence_ids:[await sheet('INPUT_USE',SA,no)]});const again=await sheet('INPUT_USE',SA,no);
  await refused(ok,o,{number_twice:[()=>pick(w2,[IN(I.sugar,'0.1')],{evidence_ids:[again]}),'23505:stock_sheet_no_already_recorded']});
  const y=await YQ(w2,[]);y.cost_evidence_ids=YQ1.cost_evidence_ids;await refused(ok,o,{yield_paper_twice:[()=>finishOrder('baker',A,y),'23505:stock_sheet_already_used']});
});
await test('B5-2-INT-12',async(o,ok)=>{
  o.rows=await admin`SELECT action_key a, subject_table t, subject_id i, seq, scope_id s, actor_id p FROM aud.audit_record WHERE subject_id = ANY(${[W1,C1.result_id,R1.result_id,Y1.result_id]}::uuid[]) ORDER BY seq`;
  ok(o.rows.map(r=>r.a+':'+r.t).join()==='ReleaseWorkOrder:mfg.work_order,ConsumeInputs:mfg.wip_record,ReturnInputs:mfg.input_return,RecordYield:mfg.yield'&&o.rows.every(r=>r.s===SA.scope&&r.p===P.baker)&&o.rows[1].seq===C1.audit_seq&&o.rows[3].seq===Y1.audit_seq,'one audit row for each command: who, at which shop, in the answer');
});

await test('B5-2-TR-03',async(o,ok)=>{
  o.done=await job(W1);ok(o.done.s==='COMPLETED'&&o.done.v===3,'released, in progress, completed: three versions');
  const wo=await start(SWEET,1);o.a=await job(wo);await pick(wo,[IN(I.sugar,'0.1')]);o.b=await job(wo);await pick(wo,[IN(I.sugar,'0.1')]);o.c=await job(wo);ok(o.a.s==='RELEASED'&&o.b.s==='IN_PROGRESS'&&o.b.v===2&&o.c.v===2,'one change with the first material, none with the second');
  const as_definer=s=>refusal(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;await tx.unsafe(s);throw ROLL;}));
  o.jump=await as_definer(`UPDATE mfg.work_order SET state='COMPLETED', version=version+1, updated_at=clock_timestamp() WHERE id='${wo}'`);ok(o.jump==='23514:work_order_state_not_derived','not even the writer may choose a state');
  o.same=await as_definer(`UPDATE mfg.work_order SET version=version+1, updated_at=clock_timestamp() WHERE id='${wo}'`);ok(o.same==='23514:work_order_state_not_derived','nor a new version without a new state');
  o.other=await as_definer(`UPDATE mfg.work_order SET planned_qty=5 WHERE id='${wo}'`);ok(o.other.startsWith('42501:'),'nor another quantity');
  await refused(ok,o,{consume_after:[()=>pick(W1,[IN(I.sugar,'0.1')]),'23514:work_order_completed'],return_after:[async()=>back(W1,C1.result_id,[[(await linesOf(C1.result_id))[0],'1']]),'23514:work_order_completed'],yield_after:[()=>made(W1,[IN(I.sweet,'1')]),'23514:work_order_completed']});
});

// ======================================================================== materials
await test('B5-2-TR-04',async(o,ok)=>{
  const wo=await start(SWEET,10),bad='23514:consume_inputs_request_invalid',c=(lines,over)=>()=>pick(wo,lines,over);
  await refused(ok,o,{no_lines:[c([]),bad],zero:[c([IN(I.sugar,'0')]),bad],a_number:[c([IN(I.sugar,1,{qty:1})]),bad],no_place:[c([L(I.sugar,1)]),bad],same_key:[c([IN(I.sugar,1,{line_key:'x'}),IN(I.milk,1,{line_key:'x'})]),bad],more_members:[c([IN(I.sugar,1,{price:'1'})]),bad],no_paper:[c([IN(I.sugar,1)],{evidence_ids:[]}),bad],
    bad_day:[c([IN(I.sugar,1)],{actual_at:'yesterday'}),bad],serials:[c([IN(I.sugar,1,{serial_ids:['1']})]),'55000:HELD: CONSUME_MEMBER_HELD'],source:[c([IN(I.sugar,1,{source_line_id:uuid()})]),'55000:HELD: CONSUME_MEMBER_HELD'],two_papers:[async()=>pick(wo,[IN(I.sugar,1)],{evidence_ids:[await sheet('INPUT_USE'),await sheet('INPUT_USE')]}),'55000:HELD: CONSUME_MEMBER_HELD'],
    outside_the_recipe:[c([IN(I.sugar,1),IN(I.flour,1)]),'55000:HELD: INPUT_NOT_IN_RECIPE_HELD'],place_of_another_shop:[c([IN(I.sugar,1,{location_id:LA2})]),'23503:stock_location_unknown'],unknown_place:[c([IN(I.sugar,1,{location_id:uuid()})]),'23503:stock_location_unknown'],
    inexact:[c([IN(I.sugar,1,{uom_id:U.third})]),'23514:stock_conversion_inexact'],finer:[c([IN(I.sugar,'0.0001')]),'23514:stock_qty_precision'],unknown_unit:[c([IN(I.sugar,1,{uom_id:uuid()})]),'23503:stock_unit_unknown'],lot_of_bulk:[async()=>pick(wo,[IN(I.sugar,1,{lot_id:(await lotOf(I.milk,'M-1')).id})]),'23514:stock_lot_not_tracked'],
    unknown_paper:[c([IN(I.sugar,1)],{evidence_ids:[uuid()]}),'23503:stock_sheet_unknown'],paper_of_an_issue:[async()=>pick(wo,[IN(I.sugar,1)],{evidence_ids:[await sheet('ISSUE')]}),'23514:stock_sheet_of_another_kind'],paper_of_a_yield:[async()=>pick(wo,[IN(I.sugar,1)],{evidence_ids:[await sheet('YIELD')]}),'23514:stock_sheet_of_another_kind'],
    paper_of_another_shop:[async()=>pick(wo,[IN(I.sugar,1)],{evidence_ids:[await sheet('INPUT_USE',SA2)]}),'23514:stock_sheet_of_another_site'],tomorrow:[c([IN(I.sugar,1)],{actual_at:iso(60000)}),'23514:consume_date_in_future'],before_the_order:[c([IN(I.sugar,1)],{actual_at:iso(-3600_000)}),'23514:consume_before_the_order']});
  o.which=await detail(c([IN(I.sugar,1),IN(I.flour,1)]));ok(o.which.endsWith('[2]'),'the refusal names the line');
  const early=await start(SWEET,1,{planned_start:SWEET.from});o.planned=await refusal(async()=>pick(early,[IN(I.sugar,'0.1')],{actual_at:new Date(Date.parse(SWEET.from)+1).toISOString()}));
  ok(o.planned==='OK'||o.planned.startsWith('23514:stock'),'materials from the planned start on, when the paper of the order came later: '+o.planned);
  const v=await pick(wo,[IN(I.milk,'2',{lot_id:(await lotOf(I.milk,'M-1')).id}),IN(I.sugar,'1'),IN(I.sugar,'0.5')]);o.named=await slim(v);ok(o.named[0].startsWith('- 2 M-1')&&o.named.length===3,'a lot named by hand, and one good in two lines');
  o.rec=(await admin`SELECT kind, qty, operation_ref, sheet_no IS NOT NULL s FROM mfg.wip_record WHERE id=${v.result_id}`)[0];ok(o.rec.kind==='CONSUMED'&&o.rec.qty===null&&o.rec.operation_ref===null&&o.rec.s,'the record of the consumption');
});

await take('LA',I.rye,3,[[1]]);await take('LA',I.rye,3.5,[[2]]);
const CAKE=await cookbook(I.cake,2,[[I.rye,1]]),BREAD=await cookbook(I.bread,3,[[I.flour,1]]);
await test('B5-2-TR-05',async(o,ok)=>{
  // 3 kg of rye are worth 10; a third of it is no exact amount
  const wo=await start(CAKE,6),c=await pick(wo,[IN(I.rye,'3')]),[l]=await linesOf(c.result_id),bad='23514:return_inputs_request_invalid';ok(l.v==='10','3 kg worth 10');const r=(parts,over)=>()=>back(wo,c.result_id,parts,over);
  const other=await start(CAKE,1);
  await refused(ok,o,{no_lines:[r([]),bad],same_part_twice:[r([[l,1],[l,1]]),bad],no_day:[r([[l,1]],{actual_at:null}),bad],no_source:[r([[{...l,id:undefined},1]]),bad],serials:[r([[l,1,{serial_ids:['1']}]]),'55000:HELD: INPUT_RETURN_MEMBER_HELD'],
    of_another_order:[()=>back(other,c.result_id,[[l,1]]),'23503:input_return_issue_unknown'],unknown_part:[r([[{...l,id:uuid()},1]]),'23503:input_return_line_unknown'],another_good:[r([[l,1,{item_id:I.sugar}]]),'23514:input_return_of_another_item'],
    another_place:[r([[l,1,{location_id:LAb}]]),'55000:HELD: INPUT_RETURN_PLACE_HELD'],a_lot:[async()=>back(wo,c.result_id,[[l,1,{lot_id:(await lotOf(I.milk,'M-1')).id}]]),'55000:HELD: INPUT_RETURN_PLACE_HELD'],too_much:[r([[l,'3.001']]),'23514:input_return_more_than_taken'],
    tomorrow:[r([[l,1]],{actual_at:iso(60000)}),'23514:input_return_date_in_future'],before_it_was_taken:[r([[l,1]],{actual_at:iso(-60000)}),'23514:input_return_before_its_issue'],paper_of_a_use:[async()=>back(wo,c.result_id,[[l,1]],{evidence_id:await sheet('INPUT_USE')}),'23514:stock_sheet_of_another_kind']});
  o.values=[];for(let i=0;i<3;i++)o.values.push(...await slim(await back(wo,c.result_id,[[l,1,{location_id:LA}]])));ok(o.values.join()==='+ 1 - 3.33333333,+ 1 - 3.33333334,+ 1 - 3.33333333','three thirds: 3.33333333, 3.33333334, 3.33333333, together the 10');o.wip=await wip(wo);ok(o.wip==='0','nothing left in the pot');
  await refused(ok,o,{and_no_more:[r([[l,'0.001']]),'23514:input_return_more_than_taken']});
  // a paper names one entry of materials taken, and only parts of that entry
  const c2=await pick(wo,[IN(I.rye,'1')]),[l2]=await linesOf(c2.result_id);await refused(ok,o,{part_of_another_entry:[()=>back(wo,c.result_id,[[l2,1]]),'23503:input_return_line_unknown'],and_the_other_way:[()=>back(wo,c2.result_id,[[l,1]]),'23503:input_return_line_unknown']});
  await back(wo,c2.result_id,[[l2,1]]);ok(await wip(wo)==='0','returned on its own entry');
  const q=await BQ(wo,c.result_id,[[l,1]]);const used=(await admin`SELECT evidence_id e, sheet_no n FROM mfg.input_return WHERE work_order_id=${wo} LIMIT 1`)[0];
  await refused(ok,o,{paper_twice:[()=>giveBack('baker',A,{...q,evidence_id:used.e}),'23505:stock_sheet_already_used'],number_twice:[async()=>giveBack('baker',A,{...q,evidence_id:await sheet('INPUT_RETURN',SA,used.n)}),'23505:stock_sheet_no_already_recorded']});
  o.state=await job(wo);ok(o.state.s==='IN_PROGRESS','an order whose materials all went back is still open');
  const e=await made(wo,[]);o.closed=[await job(wo),await proj(e),await rowsOf(e)];ok(o.closed[0].s==='COMPLETED'&&o.closed[1].value==='0'&&!o.closed[2].length,'and is closed with nothing made, nothing posted');
});

// ======================================================================== the recipe was not followed
await take('LA',I.milk,50,[[400,'M-3',day(20)]]);await take('LA',I.sugar,80,[[100]]);
await test('B5-2-TR-06',async(o,ok)=>{
  const wo=await start(SWEET,10),c=await pick(wo,[IN(I.milk,'8'),IN(I.sugar,'1.5')]);o.w=await wip(wo);
  const q=await YQ(wo,[IN(I.sweet,'9')],[L(I.sweet,'1')]);
  await refused(ok,o,{spoiled:[()=>finishOrder('lead',A,q),'55000:HELD: YIELD_APPROVAL_HELD'],less_than_the_recipe:[()=>made(wo,[IN(I.sweet,'9')],[],{},'lead'),'55000:HELD: YIELD_APPROVAL_HELD'],more_than_the_recipe:[()=>made(wo,[IN(I.sweet,'10.001')],[],{},'lead'),'55000:HELD: YIELD_APPROVAL_HELD']});
  await allow(q,'10');await refused(ok,o,{above_the_ceiling:[()=>finishOrder('lead',A,q),'55000:HELD: YIELD_ABOVE_APPROVAL_HELD']});
  await allow(await YQ(wo,q.output_lines,[],{cost_evidence_ids:q.cost_evidence_ids}),'99999');await refused(ok,o,{approval_of_another_yield:[()=>finishOrder('lead',A,{...q,waste_lines:[L(I.sweet,'0.5')]}),'55000:HELD: YIELD_APPROVAL_HELD']});
  await allow(q,'99999');const p=await plan(q);
  await pick(wo,[IN(I.sugar,'0.001')],{},'rev2');await refused(ok,o,{materials_after_the_approval:[()=>finishOrder('lead',A,q),'55000:HELD: YIELD_APPROVAL_HELD']});
  await allow(q,'99999','rev2');await refused(ok,o,{by_who_took_materials:[()=>finishOrder('lead',A,q),'23514:yield_approved_by_a_handler']});
  o.plan=p;ok(p.recipe_followed===false&&p.materials.length===2&&p.waste_qty==='1'&&p.output_qty==='9','what is approved says what was used, what the recipe asks and what was spoiled');
  await refused(ok,o,{number_twice:[async()=>finishOrder('lead',A,{...q,cost_evidence_ids:[await sheet('YIELD',SA,(await admin`SELECT sheet_no n FROM mfg.yield WHERE id=${Y1.result_id}`)[0].n)]}),'23505:stock_sheet_no_already_recorded']});
  const id=await allow(q,'99999');await refused(ok,o,{who_has_the_shop_only:[()=>finishOrder('baker',A,q),'42501:']});
  const w=await wip(wo),v=await finishOrder('lead',A,q);o.made=await slim(v);o.answer=await proj(v);ok(o.made.join()==='+ 9 - '+w&&o.answer.approval_request_id===id&&o.answer.approved_ceiling==='99999'&&o.answer.waste_qty==='1','the 9 good kilograms carry everything; the spoiled one has no value of its own');
  const [y]=await admin`SELECT y.*, (SELECT json_agg(json_build_array(l.item_id,l.base_qty::text)) FROM mfg.yield_waste_line l WHERE l.parent_id=y.id) wl FROM mfg.yield y WHERE id=${v.result_id}`;ok(y.approval_request_id===id&&Number(y.waste_qty)===1&&y.wl.length===1&&y.loss_journal_id===null,'the spoiled output is written down');
  o.spent=(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE id=${o.answer.enforcement_id}`)[0].n;ok(o.spent===1&&await wip(wo)==='0','the approval is used, the pot is empty');
  // the tolerance of the business: 5 percent allowed after two people agreed; exactly at the edge nobody is asked, a gram beyond it somebody is
  const tol='production.yield_tolerance_percent',five={entity_id:BA.E,business_id:BA.id,option_key:tol,mode:'VALUE',value:'5',reason:'synthetic option',expected_revision:0};
  o.alone=await refusal(()=>option(BA,tol,'5'));ok(o.alone.startsWith('55000:HELD: OPTION_CHANGE_NEEDS_REVIEW'),'more tolerance needs a second person');
  const asked=await askRecipe('setter',A,five,A.R,'SetBusinessOption');await voteRecipe('rev1',A,asked.request_id);await option(BA,tol,'5',{review_id:(await voteRecipe('rev2',A,asked.request_id)).review_id});
  const near=async(milk,sugar)=>{const n=await start(SWEET,10);await pick(n,[IN(I.milk,milk),IN(I.sugar,sugar)]);return n;};
  const hi=await near('8.4','1.425'),yh=await made(hi,[IN(I.sweet,'10')]);o.edge=await proj(yh);ok(o.edge.recipe_followed===true&&o.edge.tolerance_percent==='5'&&o.edge.approval_request_id===null,'5 percent more of one and 5 percent less of the other: within the tolerance');
  const over=await near('8.401','1.5'),under=await near('8','1.424');
  await refused(ok,o,{a_gram_too_much:[()=>made(over,[IN(I.sweet,'10')]),'55000:HELD: YIELD_APPROVAL_HELD'],a_gram_too_little:[()=>made(under,[IN(I.sweet,'10')]),'55000:HELD: YIELD_APPROVAL_HELD'],spoiled_within_it:[()=>made(under,[IN(I.sweet,'9.9')],[L(I.sweet,'0.1')]),'55000:HELD: YIELD_APPROVAL_HELD']});
  await madeApproved(over,[IN(I.sweet,'10')]);const uq=await YQ(under,[IN(I.sweet,'10')]);await allow(uq);o.options=await waits('pol.option:'+A.T+':'+EA.E,()=>finishOrder('lead',A,uq));ok(o.options.early===false&&o.options.after==='OK','a yield waits for whoever changes the options');await option(BA,tol,'0');
  // by the recipe, but some of it spoiled; and the person who only gave materials back is a handler too
  await grantAt(A,'rev2','ReturnInputs',SA.scope);const sp=await start(SWEET,10),c2=await pick(sp,[IN(I.milk,'9'),IN(I.sugar,'1.5')]),part=(await linesOf(c2.result_id)).find(l=>l.item===I.milk);
  await sleep(60);const bq=await BQ(sp,c2.result_id,[[part,'1']],{actual_at:iso(-5)});await giveBack('rev2',A,bq);const sq=await YQ(sp,[IN(I.sweet,'10')],[L(I.sweet,'0.5')]);
  await refused(ok,o,{spoiled_by_the_recipe:[()=>finishOrder('baker',A,sq),'55000:HELD: YIELD_APPROVAL_HELD'],before_what_came_back:[async()=>finishOrder('baker',A,await YQ(sp,[IN(I.sweet,'10')],[],{actual_at:new Date(Date.parse(bq.actual_at)-1).toISOString()})),'23514:yield_before_its_materials']});
  await allow(sq,'99999','rev2');await refused(ok,o,{by_who_gave_back:[()=>finishOrder('lead',A,sq),'23514:yield_approved_by_a_handler']});await allow(sq,'99999');o.after=okOr(await value(()=>finishOrder('lead',A,sq)));ok(o.after==='OK','another reviewer may');
  // half a batch by the recipe needs nobody
  const h=await start(SWEET,10);await pick(h,[IN(I.milk,'4'),IN(I.sugar,'0.75')]);o.half=await refusal(()=>made(h,[IN(I.sweet,'5')]));ok(o.half==='OK','half of the planned quantity, by the recipe: no second person');
});

await test('B5-2-TR-07',async(o,ok)=>{
  const wo=await start(SWEET,10);await pick(wo,[IN(I.milk,'8'),IN(I.sugar,'1.5')]);const w=await wip(wo);
  await refused(ok,o,{burnt:[()=>made(wo,[],[L(I.sweet,'10')],{},'lead'),'55000:HELD: YIELD_APPROVAL_HELD'],vanished:[()=>made(wo,[],[],{},'lead'),'55000:HELD: YIELD_APPROVAL_HELD']});
  const v=await madeApproved(wo,[],[L(I.sweet,'10')]),js=await rowsOf(v);o.journal=js;ok(js.length===1&&js[0].l.length===2&&js[0].l[0][0]===ACC.WASTE&&js[0].l[1][0]===ACC.WIP&&Number(js[0].l[0][1])===Number(w)&&js[0].m===0&&await wip(wo)==='0','nothing good: the whole value is waste, in one journal');
  ok((await books(v)).length===0&&(await admin`SELECT loss_journal_id j FROM mfg.yield WHERE id=${v.result_id}`)[0].j===js[0].id,'no stock moves; the yield names its journal');
  const e=await start(SWEET,3);await refused(ok,o,{goods_without_cost:[()=>made(e,[IN(I.sweet,'3')]),'55000:HELD: YIELD_WITHOUT_COST_HELD'],waste_without_cost:[()=>made(e,[],[L(I.sweet,'3')],{},'lead'),'55000:HELD: YIELD_WITHOUT_COST_HELD']});
  const n=await nw(async()=>{o.empty=await proj(await made(e,[]));return 'OK';});ok(o.empty.value==='0'&&o.empty.policy_version_id===null&&!n.changed['fin.journal']&&!n.changed['inv.movement']&&(await job(e)).s==='COMPLETED','an order that was never begun is closed: nothing posted, nobody asked');
});

await take('LA',I.flour,'0.00000001',[[1]]);
await test('B5-2-TR-08',async(o,ok)=>{
  const wo=await start(CAKE,6);await pick(wo,[IN(I.rye,'3')]);const v=await made(wo,[IN(I.cake,'2'),IN(I.cake,'2'),IN(I.cake,'2')]);o.thirds=await slim(v);ok(o.thirds.join()==='+ 2 - 3.33333333,+ 2 - 3.33333334,+ 2 - 3.33333333'&&await wip(wo)==='0','10 over three equal lines, to the last digit');
  const b=await start(BREAD,3),bc=await pick(b,[IN(I.flour,'1')]),[bl]=await linesOf(bc.result_id);await refused(ok,o,{part_worth_nothing:[()=>back(b,bc.result_id,[[bl,'0.3']]),'55000:HELD: INPUT_RETURN_ZERO_VALUE_HELD'],worth_nothing:[()=>made(b,[IN(I.bread,'1'),IN(I.bread,'1'),IN(I.bread,'1')]),'55000:HELD: YIELD_ZERO_VALUE_HELD']});
  o.one=await slim(await made(b,[IN(I.bread,'3')]));ok(o.one.join()==='+ 3 - 0.00000001','in one line it can be written');
});

// ======================================================================== lots
const CURD=await cookbook(I.curd,10,[[I.milk,10]]);
let KHEER,CU;
await take('LA2',I.milk,50,[[4,'N-1',day(6)],[6,'N-2',day(8)]]);
await test('B5-2-TR-09',async(o,ok)=>{
  const at2=(qty,over={})=>IN(I.curd,qty,{location_id:LA2,...over}),wo=(await release('baker',A,WQ(CURD,10,{site_id:SA2.id}))).result_id,use=async(lines)=>consume('baker',A,{work_order_id:wo,input_lines:lines,evidence_ids:[await sheet('INPUT_USE',SA2)]});
  const c=await use([IN(I.milk,'10',{location_id:LA2})]),taken=(await admin`SELECT actual_at a FROM mfg.wip_record WHERE id=${c.result_id}`)[0].a.getTime();o.taken=await slim(c);ok(o.taken.map(x=>x.split(' ').slice(1,3).join(' ')).join()==='4 N-1,6 N-2','one line, two lots: the first to expire goes first');
  const y=async(out,over={})=>finishOrder('baker',A,await YQ(wo,out,[],{cost_evidence_ids:[await sheet('YIELD',SA2)],...over})),bad='23514:record_yield_request_invalid';
  await refused(ok,o,{no_lot:[()=>y([at2(10)]),'23514:made_lot_required'],no_date:[()=>y([at2(10,{lot_code:'C-1'})]),'23514:made_expiry_required'],date_alone:[()=>y([at2(10,{expiry_date:day(9)})]),bad],no_such_day:[()=>y([at2(10,{lot_code:'C-1',expiry_date:'2026-02-30'})]),bad],bad_code:[()=>y([at2(10,{lot_code:'C 1',expiry_date:day(9)})]),bad],
    past:[()=>y([at2(10,{lot_code:'C-1',expiry_date:day(-1)})]),'23514:made_lot_expired'],two_dates:[()=>y([at2(5,{lot_code:'C-1',expiry_date:day(9)}),at2(5,{lot_code:'C-1',expiry_date:day(8)})]),'23514:made_lot_other_expiry'],lot_by_id:[()=>y([at2(10,{lot_id:uuid()})]),'55000:HELD: YIELD_MEMBER_HELD'],
    another_good:[()=>y([IN(I.sweet,10,{location_id:LA2})]),'55000:HELD: YIELD_OTHER_GOODS_HELD'],place_of_another_shop:[()=>y([IN(I.curd,10,{lot_code:'C-1',expiry_date:day(9)})]),'23503:stock_location_unknown'],paper_of_another_shop:[async()=>y([at2(10,{lot_code:'C-1',expiry_date:day(9)})],{cost_evidence_ids:[await sheet('YIELD')]}),'23514:stock_sheet_of_another_site'],
    paper_of_a_use:[async()=>y([at2(10,{lot_code:'C-1',expiry_date:day(9)})],{cost_evidence_ids:[await sheet('INPUT_USE',SA2)]}),'23514:stock_sheet_of_another_kind'],in_parts:[()=>y([at2(10,{lot_code:'C-1',expiry_date:day(9)})],{final:false}),'55000:HELD: YIELD_MEMBER_HELD'],two_papers:[async()=>y([],{cost_evidence_ids:[uuid(),uuid()]}),'55000:HELD: YIELD_MEMBER_HELD'],
    tomorrow:[()=>y([at2(10,{lot_code:'C-1',expiry_date:day(9)})],{actual_at:iso(60000)}),'23514:yield_date_in_future'],before_its_materials:[()=>y([at2(10,{lot_code:'C-1',expiry_date:day(9)})],{actual_at:new Date(taken-1).toISOString()}),'23514:yield_before_its_materials'],
    more_members:[()=>y([],{note:'x'}),bad],not_final_said:[()=>y([],{final:null}),bad],same_key_in_waste:[()=>finishOrder('baker',A,{work_order_id:wo,output_lines:[at2(5,{line_key:'k',lot_code:'C-1',expiry_date:day(9)})],waste_lines:[L(I.curd,5,{line_key:'k'})],cost_evidence_ids:[uuid()],final:true}),bad],waste_in_a_place:[()=>finishOrder('baker',A,{work_order_id:wo,output_lines:[],waste_lines:[at2(5)],cost_evidence_ids:[uuid()],final:true}),'55000:HELD: YIELD_MEMBER_HELD']});
  const bulk=await start(SWEET,1);await refused(ok,o,{bulk_with_a_lot:[()=>made(bulk,[IN(I.sweet,1,{lot_code:'S-1'})]),'23514:made_lot_not_tracked']});
  const t0=Date.now(),v=await y([at2(3,{line_key:'a',lot_code:'C-1',expiry_date:day(9)}),at2(7,{line_key:'b',lot_code:'C-2',expiry_date:day(10)})]);CU=v;o.made=await slim(v);ok(o.made.map(x=>x.split(' ').slice(0,3).join(' ')).join()==='+ 3 C-1,+ 7 C-2','two lots of curd');
  const l1=await lotOf(I.curd,'C-1');o.lot=l1;ok(l1.e===day(9)&&Math.abs(l1.m.getTime()-t0)<5000,'its date, and the day it was made');
  o.links=(await admin`SELECT i.lot_code||'>'||u.lot_code||' '||trim_scale(e.input_quantity)::text||'>'||trim_scale(e.output_quantity)::text x, e.edge_kind k, e.source_line_key s, e.evidence_id=y.evidence_ref ev, e.effective_at=y.actual_at same_day FROM inv.lot_genealogy_edge e JOIN inv.stock_lot i ON i.id=e.input_lot_id JOIN inv.stock_lot u ON u.id=e.output_lot_id JOIN mfg.yield y ON y.occurrence_id=e.occurrence_id WHERE y.id=${v.result_id} ORDER BY 1`);
  ok(o.links.map(x=>x.x).join()==='N-1>C-1 1.2>3,N-1>C-2 2.8>7,N-2>C-1 1.8>3,N-2>C-2 4.2>7'&&o.links.every(x=>x.k==='YIELD'&&x.ev&&x.same_day)&&o.links[0].s==='a','every lot of milk to every lot of curd, each with its share: 4 = 1.2 + 2.8, 6 = 1.8 + 4.2');
  ok((await proj(v)).lot_links===4,'the answer says how many');
  // the same lot again with its own date; another date is refused; a returned lot is no part of the goods
  await take('LA2',I.milk,50,[[3,'N-3',day(3)],[2,'N-4',day(4)]]);const w2=(await release('baker',A,WQ(CURD,3,{site_id:SA2.id}))).result_id,c2=await consume('baker',A,{work_order_id:w2,input_lines:[IN(I.milk,'5',{location_id:LA2})],evidence_ids:[await sheet('INPUT_USE',SA2)]}),ps=await linesOf(c2.result_id);
  await back(w2,c2.result_id,[[ps[1],2]],{evidence_id:await sheet('INPUT_RETURN',SA2)});
  const y2=async out=>finishOrder('baker',A,await YQ(w2,out,[],{cost_evidence_ids:[await sheet('YIELD',SA2)]}));
  await refused(ok,o,{known_lot_other_date:[()=>y2([at2(3,{lot_code:'C-1',expiry_date:day(8)})]),'23514:made_lot_other_expiry']});const v2=await y2([at2(1,{lot_code:'C-1',expiry_date:day(9)}),at2(1,{lot_code:'C-1',expiry_date:day(9)}),at2(1,{lot_code:'C-3',expiry_date:day(9)})]);
  o.links2=(await admin`SELECT i.lot_code||'>'||u.lot_code||' '||trim_scale(e.input_quantity)::text x FROM inv.lot_genealogy_edge e JOIN inv.stock_lot i ON i.id=e.input_lot_id JOIN inv.stock_lot u ON u.id=e.output_lot_id JOIN mfg.yield y ON y.occurrence_id=e.occurrence_id WHERE y.id=${v2.result_id} ORDER BY e.source_line_key`).map(r=>r.x);
  ok(o.links2.sort().join()==='N-3>C-1 1,N-3>C-1 1,N-3>C-3 1'&&(await lotOf(I.curd,'C-1')).id===l1.id,'the same lot goes on; the lot that went back unused is in no link');
  // goods that may be used today only are good today; a lot is made on the day of the paper; two makers of one lot code wait for each other
  await take('LA',I.salt,7,[[1]]);const W=await cookbook(I.whey,1,[[I.salt,1]]);await sleep(Math.max(0,Date.parse(W.from)-Date.now()+50));const w3=await start(W,1);await pick(w3,[IN(I.salt,'1')]);await sleep(60);
  const when=iso(-5),yq=await YQ(w3,[IN(I.whey,1,{lot_code:'H-1',expiry_date:day(0)})],[],{actual_at:when});o.wait=await waits('inv.stock_lot:'+A.T+':H-1',()=>finishOrder('baker',A,yq));
  ok(o.wait.early===false&&o.wait.after==='OK','the lot code is held while a lot is made: '+o.wait.after);const h1=await lotOf(I.whey,'H-1');ok(h1.e===day(0)&&h1.m.toISOString()===when,'the last day itself is accepted; made when the paper says');
});

await test('B5-2-TR-10',async(o,ok)=>{
  // kheer is made of curd; after both recipes changed, curd is made of kheer: the goods may turn around, their lots may not
  KHEER=await cookbook(I.kheer,1,[[I.curd,1]]);const at2={location_id:LA2},job2=async(r,qty)=>(await release('baker',A,WQ(r,qty,{site_id:SA2.id}))).result_id,use=async(wo,item,qty,over={})=>consume('baker',A,{work_order_id:wo,input_lines:[IN(item,qty,{...at2,...over})],evidence_ids:[await sheet('INPUT_USE',SA2)]});
  const done=async(wo,lines)=>YQ(wo,lines,[],{cost_evidence_ids:[await sheet('YIELD',SA2)]});
  const k=await job2(KHEER,1),k2=await job2(KHEER,1);await sleep(Math.max(0,Date.parse(KHEER.from)-Date.now()+50));
  const K=await cookbook(I.kheer,1,[[I.salt,1]],{revision:2}),BACK=await cookbook(I.curd,1,[[I.kheer,1]],{revision:2,from:2500});
  await use(k,I.curd,1);const v=await finishOrder('baker',A,await done(k,[IN(I.kheer,1,{...at2,lot_code:'K-1'})]));o.first=await slim(v);
  o.trace=(await admin`WITH RECURSIVE down(id) AS (SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='N-1' UNION SELECT e.output_lot_id FROM down JOIN inv.lot_genealogy_edge e ON e.input_lot_id=down.id) SELECT string_agg(l.lot_code,' ' ORDER BY l.lot_code) x FROM down JOIN inv.stock_lot l ON l.id=down.id`)[0].x;
  ok(o.trace.startsWith('C-1 C-2')&&o.trace.includes('K-1')&&!o.trace.includes('C-3'),'from one lot of milk to everything made of it, two levels down');
  await sleep(Math.max(0,Date.parse(BACK.from)-Date.now()+50));const from=(await admin`SELECT i.lot_code c, i.expiry_date::text e FROM inv.lot_genealogy_edge e JOIN inv.stock_lot i ON i.id=e.input_lot_id JOIN inv.stock_lot u ON u.id=e.output_lot_id WHERE u.lot_code='K-1'`)[0];
  const c=await job2(BACK,1);await use(c,I.kheer,1);await refused(ok,o,{of_itself:[async()=>finishOrder('baker',A,await done(c,[IN(I.curd,1,{...at2,lot_code:from.c,expiry_date:from.e})])),'23514:made_lot_of_itself']});
  o.new_lot=await refusal(async()=>finishOrder('baker',A,await done(c,[IN(I.curd,1,{...at2,lot_code:'C-9',expiry_date:day(9)})])));ok(o.new_lot==='OK','as a new lot it is fine');
  // two yields, each harmless alone, would close the circle together: K-2 of C-9, and C-9 of K-2
  await use(k2,I.curd,1,{lot_id:(await lotOf(I.curd,'C-9')).id}).catch(()=>{});const got=(await admin`SELECT s.lot_code c, s.expiry_date::text e FROM mfg.wip_input_line l JOIN mfg.wip_record r ON r.id=l.parent_id JOIN inv.stock_lot s ON s.id=l.lot_id WHERE r.work_order_id=${k2}`)[0];
  if(!got){await use(k2,I.curd,1);}const g=got??(await admin`SELECT s.lot_code c, s.expiry_date::text e FROM mfg.wip_input_line l JOIN mfg.wip_record r ON r.id=l.parent_id JOIN inv.stock_lot s ON s.id=l.lot_id WHERE r.work_order_id=${k2}`)[0];
  const ks=await job2(K,2);await take('LA2',I.salt,7,[[2]]);await use(ks,I.salt,2);await finishOrder('baker',A,await done(ks,[IN(I.kheer,2,{...at2,lot_code:'K-2'})]));
  const c3=await job2(BACK,1);await use(c3,I.kheer,1);const qa=await done(k2,[IN(I.kheer,1,{...at2,lot_code:'K-2'})]),qb=await done(c3,[IN(I.curd,1,{...at2,lot_code:g.c,expiry_date:g.e})]);
  const cs=[session(),session()];try{const r=await Promise.all([value(()=>finishOrder('baker',A,qa,undefined,cs[0])),value(()=>finishOrder('baker',A,qb,undefined,cs[1]))]);o.together=r.map(okOr).sort();ok(o.together.join()==='23514:made_lot_of_itself,OK','one of the two; the other sees it and is refused');}finally{await Promise.all(cs.map(x=>x.end()));}
  o.circle=(await admin`WITH RECURSIVE t(a,b) AS (SELECT input_lot_id,output_lot_id FROM inv.lot_genealogy_edge UNION SELECT t.a,e.output_lot_id FROM t JOIN inv.lot_genealogy_edge e ON e.input_lot_id=t.b) SELECT count(*)::int n FROM t WHERE a=b`)[0].n;ok(o.circle===0,'no lot anywhere is made of itself');
});

// ======================================================================== goods that become other goods
await take('LA',I.paint,12,[[10]]);await take('LA',I.paint,15,[[5]]);await take('LA',I.dye,90,[[1]]);await take('LA',I.butter,100,[[3,'B-1',day(5)]]);await take('LA',I.butter,110,[[2,'B-2',day(8)]]);
const flow=async v=>{const b=await slim(v);return [...b.filter(x=>x[0]==='-'),...b.filter(x=>x[0]==='+')];};   // what left, then what came
const lead=(q,k,c)=>turn('lead',A,q,k,c);
let T1,TQ1,TK=key('turn');
await test('B5-2-TL-01',async(o,ok)=>{
  o.cons=Object.fromEntries((await admin`SELECT conrelid::regclass::text||'.'||conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid::regclass::text = ANY(${['mfg.transformation','mfg.transform_input_line','mfg.transform_output_line','mfg.transform_loss_line','mfg.cost_allocation_evidence']})`).map(r=>[r.n,r.d]));
  const has=(n,d)=>ok(o.cons['mfg.'+n]===d,n+': '+o.cons['mfg.'+n]);
  has('transformation.transformation_balances','CHECK ((input_qty = (output_qty + loss_qty)))');has('transformation.transformation_one_sheet','UNIQUE (tenant_id, evidence_ref)');has('transformation.transformation_one_number','UNIQUE (tenant_id, site_id, sheet_no)');has('transformation.transformation_one_approval','UNIQUE (tenant_id, approval_request_id)');
  for(const t of ['input','output'])has(`transform_${t}_line.transform_${t}_line_lot_of_item`,'FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT');has('cost_allocation_evidence.cost_allocation_evidence_unadmitted','CHECK (false)');
  o.k1=(await admin`SELECT g.state||':'||g.subject_kind||':'||g.first_owner_default||':'||w.work_class r FROM iam.grantable_action g JOIN sas.action_work_class w USING (action_key) WHERE g.action_key='TransformLot'`)[0]?.r;ok(o.k1==='SUPPORTED:MONETARY:false:MANDATORY','K-1 and K-5');
  o.store=(await admin`SELECT has_table_privilege('c10_definer','mfg.cost_allocation_evidence','SELECT') s, has_table_privilege('c10_definer','mfg.cost_allocation_evidence','INSERT') i, (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='mfg.cost_allocation_evidence'::regclass) r`)[0];ok(o.store.s&&!o.store.i&&o.store.r,'the record of shared cost is storage only');o.cons=Object.keys(o.cons).length;
});
await test('B5-2-TL-02',async(o,ok)=>{
  const bad='23514:transform_lot_request_invalid',q0=await TQ([IN(I.paint,'2')],[IN(I.tint,'2')]),t=(over)=>()=>lead({...q0,...over}),ins=x=>[IN(I.paint,'2',x)],outs=x=>[IN(I.tint,'2',x)];
  await refused(ok,o,{no_input:[t({input_lines:[]}),bad],no_output:[t({output_lines:[]}),bad],no_loss_member:[t({loss_lines:null}),bad],no_paper:[t({cost_evidence_ids:[]}),bad],no_method:[t({method_version_id:null}),bad],more_members:[t({note:'x'}),bad],zero:[t({input_lines:[IN(I.paint,'0')]}),bad],a_number:[t({input_lines:ins({qty:2})}),bad],
    no_place:[t({output_lines:[L(I.tint,2)]}),bad],same_key:[t({input_lines:ins({line_key:'k'}),output_lines:outs({line_key:'k'})}),bad],lot_code_of_input:[t({input_lines:ins({lot_code:'X'})}),bad],date_alone:[t({output_lines:outs({expiry_date:day(3)})}),bad],no_such_day:[t({output_lines:outs({lot_code:'X',expiry_date:'2026-02-30'})}),bad],bad_day:[t({actual_at:'today'}),bad],
    serials:[t({input_lines:ins({serial_ids:['1']})}),'55000:HELD: TRANSFORM_MEMBER_HELD'],source:[t({output_lines:outs({source_line_id:uuid()})}),'55000:HELD: TRANSFORM_MEMBER_HELD'],output_lot_by_id:[t({output_lines:outs({lot_id:uuid()})}),'55000:HELD: TRANSFORM_MEMBER_HELD'],two_papers:[t({cost_evidence_ids:[uuid(),uuid()]}),'55000:HELD: TRANSFORM_MEMBER_HELD'],loss_in_a_place:[t({output_lines:[IN(I.tint,1)],loss_lines:[IN(I.paint,1)]}),'55000:HELD: TRANSFORM_MEMBER_HELD'],
    tomorrow:[t({actual_at:iso(60000)}),'23514:transform_date_in_future'],unknown_paper:[t({cost_evidence_ids:[uuid()]}),'23503:stock_sheet_unknown'],paper_of_a_yield:[async()=>lead({...q0,cost_evidence_ids:[await sheet('YIELD')]}),'23514:stock_sheet_of_another_kind'],paper_of_another_shop:[async()=>lead({...q0,cost_evidence_ids:[await sheet('TRANSFORM',SA2)]}),'23514:stock_sheet_of_another_site'],
    unknown_method:[t({method_version_id:uuid()}),'23503:transform_method_unknown'],method_of_the_stock:[t({method_version_id:MREF}),'23503:transform_method_unknown'],to_another_shop:[t({output_lines:outs({location_id:LA2})}),'23503:stock_location_unknown'],second_input_elsewhere:[t({input_lines:[IN(I.paint,1),IN(I.paint,1,{location_id:LA2})]}),'23503:stock_location_unknown'],
    more_out_than_in:[t({output_lines:[IN(I.tint,'2.001')]}),'23514:transform_quantities_do_not_balance'],less_out_than_in:[t({output_lines:[IN(I.tint,'1.999')]}),'23514:transform_quantities_do_not_balance'],loss_forgotten:[t({output_lines:[IN(I.tint,'2')],loss_lines:[L(I.paint,1)]}),'23514:transform_quantities_do_not_balance'],
    loss_of_other_goods:[t({output_lines:[IN(I.tint,1)],loss_lines:[L(I.dye,1)]}),'23514:transform_loss_of_other_goods'],bought_goods:[t({output_lines:[IN(I.dye,2)]}),'23514:transform_output_not_made_here'],into_itself:[t({output_lines:[IN(I.paint,2)]}),'23514:transform_changes_nothing'],another_unit:[t({output_lines:[IN(DUST,2000,{uom_id:U.g})]}),'55000:HELD: TRANSFORM_UNITS_HELD'],
    inexact:[t({input_lines:ins({uom_id:U.third})}),'23514:stock_conversion_inexact'],bulk_with_a_lot:[t({output_lines:outs({lot_code:'X'})}),'23514:made_lot_not_tracked'],no_approval:[t({}),'55000:HELD: TRANSFORM_APPROVAL_HELD']});
  o.balance=await detail(t({output_lines:[IN(I.tint,1)],loss_lines:[L(I.paint,'0.5')]}));ok(o.balance.includes('in 2, out 1, lost 0.5'),'the refusal says by how much');
  const early=await method('method_version_ref','TransformLot/2','c10.transform-method/1',iso(9*DAY)),gone=await method('method_version_ref','TransformLot/3','c10.transform-method/1','2025-01-01T00:00:00Z','2025-02-01T00:00:00Z');
  await refused(ok,o,{method_not_yet:[t({method_version_id:early}),'23514:transform_method_not_in_force'],method_no_more:[t({method_version_id:gone}),'23514:transform_method_not_in_force']});
  await makes(BA,false);await refused(ok,o,{switched_off:[t({}),'55000:HELD: PRODUCTION_CAPABILITY_HELD']});await makes(BA,true);
  const id=uuid(),l={line_key:'a',item_id:id,qty:'1',uom_id:id},alien={method_version_id:id,input_lines:[{...l,location_id:LA}],output_lines:[{...l,line_key:'b',location_id:LA}],loss_lines:[],cost_evidence_ids:[id]};
  await refused(ok,o,{without_the_right:[()=>turn('nobody',A,alien),'42501:'],the_right_of_another_act:[()=>turn('picker',A,alien),'42501:'],unknown_place:[()=>lead({...alien,input_lines:[{...l,location_id:id}]}),'42501:authority held'],from_another_tenant:[()=>turn('other',B,alien),'42501:authority held'],at_another_shop:[()=>lead({...alien,input_lines:[{...l,location_id:LA2}]}),'42501:']});
});
await test('B5-2-TL-03',async(o,ok)=>{
  // paint 13 a kilogram on average (10 at 12, 5 at 15), dye 90: 8 x 13 + 0.5 x 90 = 149 over 8 kilograms that came out
  const w0=await acct(ACC.WIP),i0=await acct(ACC.INV);TQ1=await TQ([IN(I.paint,'8'),IN(I.dye,'500',{uom_id:U.g})],[IN(I.tint,'5'),IN(I.clear,'3',{location_id:LAb})],[L(I.paint,'0.5')]);const id=await tallow(TQ1);
  const n=await nw(async()=>{T1=await lead(TQ1,TK);return 'OK';});ok(n.out==='OK','written: '+n.out);o.books=await flow(T1);ok(o.books.join()==='- 8 - 104,- 0.5 - 45,+ 5 - 93.125,+ 3 - 55.875','what left is worth 149; what came carries all of it, the loss included');
  o.answer=await proj(T1);ok(o.answer.value==='149'&&o.answer.input_qty==='8.5'&&o.answer.output_qty==='8'&&o.answer.loss_qty==='0.5'&&o.answer.approval_request_id===id&&o.answer.lot_links===0,'the answer');
  const js=await rowsOf(T1);ok(js.length===4&&js.every(j=>j.l.length===2&&j.l[0][1]===j.l[1][2]&&j.m===1&&j.d===null===(j.p!==null))&&js.filter(j=>j.l[0][0]===ACC.WIP&&j.l[1][0]===ACC.INV).length===2&&js.filter(j=>j.l[0][0]===ACC.INV&&j.l[1][0]===ACC.WIP).length===2,'four movements, each with its own even journal');
  ok(await acct(ACC.WIP)===w0&&await acct(ACC.INV)===i0,'both accounts end where they began');
  const [r]=await admin`SELECT t.*, (SELECT count(*)::int FROM mfg.transform_loss_line l WHERE l.parent_id=t.id AND l.item_id=${I.paint} AND l.base_qty=0.5) loss FROM mfg.transformation t WHERE id=${T1.result_id}`;ok(r.site_id===SA.id&&r.business_id===BA.id&&r.state==='TRANSFORMED'&&Number(r.value)===149&&r.approval_request_id===id&&r.loss===1&&r.method_version_ref===TREF,'the record of it, with the loss');
  o.audit=await admin`SELECT action_key a, subject_table t, scope_id s, actor_id p, seq FROM aud.audit_record WHERE subject_id=${T1.result_id}`;ok(o.audit.length===1&&o.audit[0].a==='TransformLot'&&o.audit[0].t==='mfg.transformation'&&o.audit[0].s===SA.scope&&o.audit[0].p===P.lead&&o.audit[0].seq===T1.audit_seq,'one audit row');
  const again=await nw(async()=>{const x=await lead(TQ1,TK);return x.replayed&&x.result_id===T1.result_id&&x.command_receipt_id===T1.command_receipt_id&&x.audit_seq===T1.audit_seq?'SAME':'OTHER';});ok(again.out==='SAME'&&none(again.changed),'again with its key: the first answer');
  await refused(ok,o,{key_with_another_request:[()=>lead({...TQ1,actual_at:iso()},TK),'23505:idempotency_key_reused_with_different_payload'],key_of_another_person:[()=>turn('baker',A,TQ1,TK),'23505:idempotency_key_reused_by_another_actor'],paper_twice:[()=>lead(TQ1),'23505:stock_sheet_already_used'],
    number_twice:[async()=>lead({...TQ1,cost_evidence_ids:[await sheet('TRANSFORM',SA,r.sheet_no)]}),'23505:stock_sheet_no_already_recorded']});
});
await test('B5-2-TL-04',async(o,ok)=>{
  const q=await TQ([IN(I.paint,'2')],[IN(I.tint,'2')]);await tallow(q,'25.99');await refused(ok,o,{above_the_ceiling:[()=>lead(q),'55000:HELD: TRANSFORM_ABOVE_APPROVAL_HELD']});await tallow(q,'26');
  await refused(ok,o,{other_goods_than_approved:[()=>lead({...q,output_lines:[IN(I.clear,'2')]}),'55000:HELD: TRANSFORM_APPROVAL_HELD'],another_day:[()=>lead({...q,actual_at:iso(-5)}),'55000:HELD: TRANSFORM_APPROVAL_HELD'],another_method:[async()=>lead({...q,method_version_id:await method('method_version_ref','TransformLot/4','c10.transform-method/1')}),'55000:HELD: TRANSFORM_APPROVAL_HELD'],who_has_the_shop_only:[()=>turn('baker',A,q),'42501:']});
  const own=await tplan(q),mine=await refusal(async()=>{const r=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'TransformLot','26','XTS',${own.effect_digest},${new Date(Date.now()+DAY)},NULL)`));await vote('clerk',A,r.request_id);});ok(mine!=='OK','nobody approves an own request: '+mine);
  o.exact=await refusal(()=>lead(q));ok(o.exact==='OK','an approval of exactly the value is enough');
});
await test('B5-2-TL-05',async(o,ok)=>{
  // butter: 3 kg of B-1 (day 5) and 2 kg of B-2 (day 8), 520 together, 104 a kilogram
  const two=(d,over={})=>TQ([IN(I.butter,'5')],[IN(I.butter,'2',{lot_code:'B-3',expiry_date:d}),IN(I.butter,'3',{lot_code:'B-4',expiry_date:d})],[],over),go=async q=>{await tallow(q);return lead(q);};
  await refused(ok,o,{no_lot:[async()=>lead(await TQ([IN(I.butter,'1')],[IN(I.butter,'1')])),'23514:made_lot_required'],no_date:[async()=>lead(await TQ([IN(I.butter,'1')],[IN(I.butter,'1',{lot_code:'B-3'})])),'23514:made_expiry_required'],past:[async()=>lead(await two(day(-1))),'23514:made_lot_expired'],
    two_dates:[async()=>lead(await TQ([IN(I.butter,'2')],[IN(I.butter,'1',{lot_code:'B-3',expiry_date:day(3)}),IN(I.butter,'1',{lot_code:'B-3',expiry_date:day(4)})])),'23514:made_lot_other_expiry'],known_lot_other_date:[async()=>lead(await TQ([IN(I.butter,'1')],[IN(I.butter,'1',{lot_code:'B-2',expiry_date:day(4)})])),'23514:made_lot_other_expiry']});
  const younger=await two(day(6));await tallow(younger);await refused(ok,o,{younger:[()=>lead(younger),'23514:transform_makes_goods_younger']});const self=await TQ([IN(I.butter,'1')],[IN(I.butter,'1',{lot_code:'B-1',expiry_date:day(5)})]);await tallow(self);await refused(ok,o,{into_itself:[()=>lead(self),'23514:made_lot_of_itself']});
  const v=await go(await two(day(5)));o.books=await flow(v);ok(o.books.join()==='- 3 B-1 312,- 2 B-2 208,+ 2 B-3 208,+ 3 B-4 312','both lots, first the one that expires first, into two others');
  const links=async v=>(await admin`SELECT i.lot_code||'>'||u.lot_code||' '||trim_scale(e.input_quantity)::text||'>'||trim_scale(e.output_quantity)::text||' '||e.edge_kind x FROM inv.lot_genealogy_edge e JOIN inv.stock_lot i ON i.id=e.input_lot_id JOIN inv.stock_lot u ON u.id=e.output_lot_id JOIN mfg.transformation t ON t.occurrence_id=e.occurrence_id WHERE t.id=${v.result_id} ORDER BY 1`).map(r=>r.x);
  o.links=await links(v);ok(o.links.join()==='B-1>B-3 1.2>2 TRANSFORM,B-1>B-4 1.8>3 TRANSFORM,B-2>B-3 0.8>2 TRANSFORM,B-2>B-4 1.2>3 TRANSFORM','every lot to every lot, each with its share');
  const g=await go(await TQ([IN(I.butter,'5')],[IN(I.ghee,'4',{lot_code:'G-1',expiry_date:day(90)})],[L(I.butter,'1')]));o.ghee=await flow(g);o.ghee_links=await links(g);ok(o.ghee.at(-1)==='+ 4 G-1 520'&&o.ghee_links.join()==='B-3>G-1 2>4 TRANSFORM,B-4>G-1 3>4 TRANSFORM','other goods have an age of their own; what was lost is part of what went in');
  o.trace=(await admin`WITH RECURSIVE d(id) AS (SELECT id FROM inv.stock_lot WHERE item_id=${I.butter} AND lot_code='B-2' UNION SELECT e.output_lot_id FROM d JOIN inv.lot_genealogy_edge e ON e.input_lot_id=d.id) SELECT string_agg(l.lot_code,' ' ORDER BY l.lot_code) x FROM d JOIN inv.stock_lot l ON l.id=d.id`)[0].x;ok(o.trace==='B-2 B-3 B-4 G-1','followed over two steps');
  // each harmless alone, together a circle
  await take('LA',I.butter,100,[[4,'P-1',day(9)]]);await take('LAb',I.butter,100,[[4,'P-2',day(9)]]);const lot=async c=>(await lotOf(I.butter,c)).id,a=await TQ([IN(I.butter,'1',{lot_id:await lot('P-1')})],[IN(I.butter,'1',{lot_code:'P-2',expiry_date:day(9)})]),b=await TQ([IN(I.butter,'1',{lot_id:await lot('P-2'),location_id:LAb})],[IN(I.butter,'1',{lot_code:'P-1',expiry_date:day(9)})]);await tallow(a);await tallow(b);
  const cs=[session(),session()];try{o.together=(await Promise.all([a,b].map((q,i)=>value(()=>lead(q,undefined,cs[i]))))).map(okOr).sort();ok(o.together.join()==='23514:made_lot_of_itself,OK','one of the two; the other sees it and is refused');}finally{await Promise.all(cs.map(x=>x.end()));}
  // oil may be kept with or without a date: 1 kg of O-1 (day 5) leaves before O-2 (no date), worth 10 each
  const go2=q=>value(()=>lead(q)).then(okOr),oq=(ins,outs,loss,over)=>TQ(ins,outs,loss,over);await take('LA',I.oil,10,[[1,'O-1',day(5)],[1,'O-2']]);const o2=(await lotOf(I.oil,'O-2')).id;
  const named=await oq([IN(I.oil,'1',{lot_id:o2})],[IN(I.tint,'1')]);await tallow(named);await refused(ok,o,{not_the_first_lot:[()=>lead(named),'55000:HELD: FEFO_ORDER_HELD']});
  const undated=await oq([IN(I.oil,'1')],[IN(I.oil,'1',{lot_code:'O-3'})]);await tallow(undated);await refused(ok,o,{no_date_any_more:[()=>lead(undated),'23514:transform_makes_goods_younger']});
  const when=iso(-5),same=await oq([IN(I.oil,'1')],[IN(I.oil,'0.3',{lot_code:'O-4',expiry_date:day(5)}),IN(I.oil,'0.3',{lot_code:'O-5',expiry_date:day(5)}),IN(I.oil,'0.3',{lot_code:'O-6',expiry_date:day(4)})],[L(I.oil,'0.1')],{actual_at:when}),v0=await go(same);
  o.thirds=await flow(v0);ok(o.thirds.join()==='- 1 O-1 10,+ 0.3 O-4 3.33333333,+ 0.3 O-5 3.33333334,+ 0.3 O-6 3.33333333','three equal parts of 10, to the last digit');
  ok((await lotOf(I.oil,'O-4')).m.toISOString()===when,'a lot is made on the day of the paper, not of the entry');
  // a new code waits for whoever makes it; an existing lot also for whoever writes links
  const c1=await oq([IN(I.oil,'0.3')],[IN(I.oil,'0.3',{lot_code:'O-7',expiry_date:day(4)})]);await tallow(c1);o.code=await waits('inv.stock_lot:'+A.T+':O-7',()=>lead(c1));ok(o.code.early===false&&o.code.after==='OK','the lot code is held while a lot is made');
  const c3=await oq([IN(I.oil,'0.3')],[IN(I.oil,'0.3',{lot_code:'O-8',expiry_date:day(4)})]);await tallow(c3);o.new_code=await waits('inv.lot_genealogy:'+A.T,()=>lead(c3));
  const c4=await oq([IN(I.oil,'0.3')],[IN(I.oil,'0.3',{lot_code:'O-8',expiry_date:day(4)})]);await tallow(c4);o.links_held=await waits('inv.lot_genealogy:'+A.T,()=>lead(c4));ok(o.new_code.early===true&&o.links_held.early===false&&['OK','23514:made_lot_of_itself'].includes(o.links_held.after),'an existing lot also holds the links, a new one does not');
  // worth less than the books can hold
  await take('LA',I.resin,'0.00000001',[[1]]);const thin=await oq([IN(I.resin,'1')],[IN(I.tint,'0.4'),IN(I.tint,'0.6')]);await tallow(thin);await refused(ok,o,{worth_nothing:[()=>lead(thin),'55000:HELD: TRANSFORM_ZERO_VALUE_HELD']});
});
await test('B5-2-TL-06',async(o,ok)=>{
  const many=await TQ([IN(I.paint,'9999')],[IN(I.tint,'9999')]);await tallow(many,'999999');await refused(ok,o,{more_than_there:[()=>lead(many),'23514:stock_negative_not_allowed']});
  const q=await TQ([IN(I.paint,'1')],[IN(I.tint,'1')]);await tallow(q);
  const fail=async(table,cond)=>{await admin.unsafe(`CREATE FUNCTION public.b05tr_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${cond} THEN RAISE EXCEPTION 'planted failure' USING ERRCODE='58000'; END IF; RETURN NEW; END $$; CREATE TRIGGER z_fail BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION public.b05tr_fail()`);try{return await nw(()=>lead(q));}finally{await admin.unsafe(`DROP TRIGGER z_fail ON ${table}; DROP FUNCTION public.b05tr_fail()`);}};
  for(const [k,t,c] of [['at_the_output','mfg.transform_output_line','true'],['at_the_end','aud.audit_record',"NEW.action_key='TransformLot'"]]){const r=await fail(t,c);o[k]=r.out;ok(r.out.startsWith('58000:planted failure')&&empty(r.changed),k+': nothing left the shelf, the approval is unspent');}
  const move=k=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET starts_on=(starts_on+make_interval(months=>${k}))::date, ends_on=(starts_on+make_interval(months=>${k+1})-interval '1 day')::date WHERE entity_id=${EA.E}`;});
  await move(-3);try{await refused(ok,o,{outside_a_period:[()=>lead(q),'23514:']});ok(/period/.test(o.outside_a_period),'no open period, no entry');}finally{await move(3);}
  const cs=[session(),session()],ik=key('once');try{o.one_key=(await Promise.all(cs.map(c=>value(()=>lead(q,ik,c))))).map(okOr);}finally{await Promise.all(cs.map(x=>x.end()));}const [{n}]=await admin`SELECT count(*)::int n FROM mfg.transformation WHERE evidence_ref=${q.cost_evidence_ids[0]}`;ok(o.one_key.join()==='OK,OK'&&n===1,'one key at once: one entry');
  const [m]=await admin`SELECT m.id FROM inv.movement m JOIN ops.command_receipt r ON r.occurrence_id=m.occurrence_id WHERE r.id=${T1.command_receipt_id} LIMIT 1`;o.movement=m.id;
});
await test('B5-2-TL-07',async(o,ok)=>{
  const read=(who,X,s)=>as(who,tx=>tx`SELECT * FROM api.transformations(${S(who)},${X.T}::uuid,${s}::uuid)`),all=await read('lead',A,SA.id),r=all.find(x=>x.transformation_id===T1.result_id);o.row=r;
  ok(all.length>=6&&r.input_qty==='8.5'&&r.output_qty==='8'&&r.loss_qty==='0.5'&&r.input_lines.length===2&&r.output_lines.map(l=>l.item_name+' '+l.base_qty).join()==='Synthetic tint 5,Synthetic clear 3'&&r.loss_lines[0].item_name==='Synthetic paint','what went in, what came out, what was lost');o.row=r.sheet_no;
  ok(!/value|price|amount|cost|currency/.test(JSON.stringify(all)),'no money');for(const x of all){const s=k=>x[k].reduce((t,l)=>t+Math.round(Number(l.base_qty)*1000),0);if(s('input_lines')!==s('output_lines')+s('loss_lines'))ok(false,'uneven '+x.sheet_no);}
  o.empty=(await read('baker',A,SA2.id)).length;ok(o.empty===0,'nothing at the other shop');for(const [k,f] of [['nobody',()=>read('nobody',A,SA.id)],['another act',()=>read('picker',A,SA.id)],['elsewhere',()=>read('lead',A,SA2.id)],['unknown',()=>read('lead',A,uuid())],['other tenant',()=>read('other',A,SA.id)],['other shop',()=>read('other',B,SA.id)]]){o[k]=await refusal(f);ok(o[k].startsWith('42501:'),k+': refused');}
  o.fns=(await admin`SELECT p.proname||':'||p.prosecdef||':'||has_function_privilege('c10_app_writer',p.oid,'EXECUTE')||':'||has_function_privilege('public',p.oid,'EXECUTE') f FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname = ANY(${['transform_lot','transformations','_transform_lot_request','_transform_lot_plan','_made_lot_rule']}) AND p.proowner='c10_definer'::regrole AND array_to_string(p.proconfig,'|')='search_path=pg_catalog, pg_temp' ORDER BY 1`).map(x=>x.f);
  ok(o.fns.join()==='_made_lot_rule:false:false:false,_transform_lot_plan:true:false:false,_transform_lot_request:false:false:false,transform_lot:true:true:false,transformations:true:true:false','two for the application, three private');
});

// ======================================================================== at once
await test('B5-2-TR-11',async(o,ok)=>{
  const two=async f=>{const c=[session(),session()];try{return (await Promise.all(c.map((x,i)=>value(()=>f(x,i))))).map(okOr).sort();}finally{await Promise.all(c.map(x=>x.end()));}};
  const a=await start(SWEET,10);await pick(a,[IN(I.milk,'8'),IN(I.sugar,'1.5')]);const ys=[await YQ(a,[IN(I.sweet,'10')]),await YQ(a,[IN(I.sweet,'10')])];o.two_yields=await two((c,i)=>finishOrder('baker',A,ys[i],undefined,c));ok(o.two_yields.join()==='23514:work_order_completed,OK','two yields of one order: one');
  const b=await start(SWEET,10);await pick(b,[IN(I.milk,'8'),IN(I.sugar,'1.5')]);const y=await YQ(b,[IN(I.sweet,'10')]),cq=await CQ(b,[IN(I.sugar,'0.1')]);o.yield_and_use=await two((c,i)=>i?consume('baker',A,cq,undefined,c):finishOrder('baker',A,y,undefined,c));
  ok(['23514:work_order_completed,OK','55000:HELD: YIELD_APPROVAL_HELD,OK'].some(x=>o.yield_and_use.map(z=>z.split(':').slice(0,z.startsWith('55000')?3:2).join(':')).join()===x),'a yield against a consumption: either the order is done, or the yield sees the new material');
  if(o.yield_and_use.some(z=>z.includes('APPROVAL')))await madeApproved(b,[IN(I.sweet,'10')]);ok(await wip(b)==='0','in both orders of events the pot ends empty');
  const d=await start(SWEET,1),q=await CQ(d,[IN(I.sugar,'0.1')]),ik=key('once');o.one_key=await two(c=>consume('baker',A,q,ik,c));const [{n}]=await admin`SELECT count(*)::int n FROM mfg.wip_record WHERE work_order_id=${d}`;ok(o.one_key.join()==='OK,OK'&&n===1,'one key at once: one consumption');
  const e=await start(SWEET,1),c=await pick(e,[IN(I.sugar,'1')]),[l]=await linesOf(c.result_id),bs=[await BQ(e,c.result_id,[[l,'0.6']]),await BQ(e,c.result_id,[[l,'0.6']])];o.two_returns=await two((x,i)=>giveBack('baker',A,bs[i],undefined,x));ok(o.two_returns.join()==='23514:input_return_more_than_taken,OK','two returns of the same goods: never more than was taken');
});

// ======================================================================== the rest of the catalogue
await test('B5-2-INT-03',async(o,ok)=>{
  for(const t of [...MFG,'inv.lot_genealogy_edge']){
    o[t+' insert']=await refusal(()=>admin.begin(tx=>tx.unsafe(`INSERT INTO ${t} SELECT * FROM ${t} LIMIT 1`)));ok(o[t+' insert'].startsWith('55000:HELD: '+t+' is produced only by its B0'),t+': a direct row is refused, the administrator included');
    for(const [k,s] of [['update',`UPDATE ${t} SET id=id`],['delete',`DELETE FROM ${t}`],['truncate',`TRUNCATE ${t} CASCADE`]]){o[t+' '+k]=await refusal(()=>admin.begin(async tx=>{await tx.unsafe(s);throw ROLL;}));ok(o[t+' '+k]!=='rollback'&&o[t+' '+k]!=='OK',t+': no '+k);}
    o[t+' app']=await refusal(()=>w.begin(tx=>tx.unsafe(`SELECT 1 FROM ${t}`)));ok(o[t+' app'].startsWith('42501:'),t+': nothing for the application');
    const [p]=await admin`SELECT has_table_privilege('c10_definer',${t},'SELECT') AND has_table_privilege('c10_definer',${t},'INSERT') rw, has_table_privilege('c10_definer',${t},'UPDATE') OR has_table_privilege('c10_definer',${t},'DELETE') OR has_table_privilege('c10_definer',${t},'TRUNCATE') more`;ok(p.rw&&!p.more,t+': the commands read and add, never change');}
  o.upd=(await admin`SELECT string_agg(attname,' ' ORDER BY attname) x FROM pg_attribute WHERE attrelid='mfg.work_order'::regclass AND attnum>0 AND has_column_privilege('c10_definer','mfg.work_order',attname,'UPDATE')`)[0].x;ok(o.upd==='state updated_at version','of an order only its state moves');
  // and if the right to more columns were ever given, the guard still says no
  o.more=await refusal(()=>admin.begin(async tx=>{await tx`GRANT UPDATE ON mfg.work_order TO c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;
    const u=await tx`UPDATE mfg.work_order SET planned_qty=planned_qty+1,version=version+1,updated_at=clock_timestamp() WHERE id=${W1}`;throw new Error('rows '+u.count);}));ok(o.more==='23514:work_order identity is immutable','what was ordered never changes: '+o.more);
});
await test('B5-2-INT-04',async(o,ok)=>{
  const wo=await start(SWEET,10),c=await pick(wo,[IN(I.milk,'8'),IN(I.sugar,'1.5')]),[l]=await linesOf(c.result_id);
  const y=await YQ(wo,[IN(I.sweet,'10')]),b=await BQ(wo,c.result_id,[[l,'1']]),u=await CQ(wo,[IN(I.sugar,'0.1')]);
  const move=k=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET starts_on=(starts_on+make_interval(months=>${k}))::date, ends_on=(starts_on+make_interval(months=>${k+1})-interval '1 day')::date WHERE entity_id=${EA.E}`;});
  await move(-3);try{await refused(ok,o,{consume:[()=>consume('baker',A,u),'23514:'],return:[()=>giveBack('baker',A,b),'23514:'],yield:[()=>finishOrder('baker',A,y),'23514:']});ok(['consume','return','yield'].every(k=>/period/.test(o[k])),'outside an open period nothing moves and nothing is posted');}finally{await move(3);}
  o.after=await refusal(()=>finishOrder('baker',A,y));ok(o.after==='OK','inside it the same yield is written');
});
await test('B5-2-INT-05',async(o,ok)=>{
  await A.grant('clerk','ReverseStockMovement');await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`);
  for(const [k,v] of [['consumption',C1],['return',R1],['yield',Y1],['transformation',T1]]){const [m]=await admin`SELECT m.id FROM inv.movement m JOIN ops.command_receipt r ON r.occurrence_id=m.occurrence_id WHERE r.id=${v.command_receipt_id} LIMIT 1`;
    const pl={movement_id:m.id,reason:'synthetic: written down wrongly',evidence_id:await sheet('INPUT_USE')},r=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));
    await voteRecipe('rev1',A,r.request_id);const d=await voteRecipe('rev2',A,r.request_id);
    await refused(ok,o,{[k]:[()=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json({...pl,review_id:d.review_id})},${key('rev')})`),'55000:HELD: STOCK_REVERSAL_SOURCE_HELD']});}
  o.journal=(await admin`SELECT count(*)::int n FROM fin.journal j JOIN ops.occurrence x ON x.id=j.occurrence_id WHERE x.origin_namespace LIKE 'mfg.%' AND j.original_journal_id IS NOT NULL`)[0].n;ok(o.journal===0,'nothing of an order is taken back by itself; the only way back is a linked reversal, and it is HELD for these documents');
});
await test('B5-2-INT-07',async(o,ok)=>{
  const wo=await start(SWEET,1),c=await pick(wo,[IN(I.sugar,'125',{uom_id:U.g}),IN(I.sugar,'0.125')]);o.two=(await linesOf(c.result_id)).map(l=>l.q+' '+l.v);ok(o.two.join()===['0.125 10','0.125 10'].join(),'125 g and 0.125 kg are the same goods at the same value');
  await refused(ok,o,{not_exact:[()=>pick(wo,[IN(I.sugar,'1',{uom_id:U.third})]),'23514:stock_conversion_inexact']});
  const y=await YQ(wo,[IN(I.sweet,'1',{uom_id:U.third})]);await refused(ok,o,{not_exact_out:[()=>finishOrder('baker',A,y),'23514:stock_conversion_inexact']});
});
await test('B5-2-INT-08',async(o,ok)=>{
  const wo=await start(SWEET,1);await refused(ok,o,{more_than_there:[()=>pick(wo,[IN(I.sugar,'9999')]),'23514:stock_negative_not_allowed'],more_than_the_lots:[()=>pick(wo,[IN(I.milk,'9999')]),'23514:stock_negative_not_allowed'],in_two_lines:[async()=>{const [{q}]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END))::text q FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.to_account_id,m.from_account_id) WHERE a.item_id=${I.sugar} AND a.location_id=${LA}`;return refusalOf(pick(wo,[IN(I.sugar,q),IN(I.sugar,'0.001')]));},'23514:stock_negative_not_allowed'],
    an_empty_place:[()=>pick(wo,[IN(I.sugar,'1',{location_id:LAb})]),'23514:stock_negative_not_allowed']});
});
await test('B5-2-INT-09',async(o,ok)=>{
  await take('LA',I.many,10,[[1,'Z-1',day(9)],[1,'Z-2',day(2)],[1,'Z-3',day(5)]]);const r=await cookbook(I.mix,1,[[I.many,1]]),wo=await start(r,3);
  await refused(ok,o,{not_the_first:[async()=>pick(wo,[IN(I.many,'1',{lot_id:(await lotOf(I.many,'Z-1')).id})]),'55000:HELD: FEFO_ORDER_HELD']});o.order=(await slim(await pick(wo,[IN(I.many,'2.5')]))).map(x=>x.split(' ').slice(1,3).join(' '));ok(o.order.join()==='1 Z-2,1 Z-3,0.5 Z-1','first the lot that expires first');
});
await test('B5-2-INT-11',async(o,ok)=>{
  const id=uuid(),l={line_key:'a',item_id:id,qty:'1',uom_id:id},wo=await start(SWEET,1);
  for(const [k,f,q] of [['release',release,{bom_version_id:id,site_id:SA.id,output_item_id:id,planned_qty:'1',planned_start:iso()}],['consume',consume,{work_order_id:wo,input_lines:[{...l,location_id:id}],evidence_ids:[id]}],['return',giveBack,{work_order_id:wo,issue_ref:id,lines:[{...l,source_line_id:id}],actual_at:iso(),evidence_id:id}],['yield',finishOrder,{work_order_id:wo,output_lines:[{...l,location_id:id}],waste_lines:[],cost_evidence_ids:[id],final:true}]]){
    await refused(ok,o,{[k+' without the right']:[()=>f('nobody',A,q),'42501:'],[k+' of nothing']:[()=>f('baker',A,{...q,...(q.site_id?{site_id:uuid()}:{work_order_id:uuid()})}),'42501:authority held']});}
  await refused(ok,o,{the_right_of_another_act:[()=>f2('picker'),'42501:']});async function f2(who){return made(wo,[],[],{},who);}
  o.other_shop=await refusal(async()=>consume('picker',A,await CQ((await release('baker',A,WQ(SWEET,1,{site_id:SA2.id}))).result_id,[IN(I.sugar,'1')])));ok(o.other_shop.startsWith('42501:'),'the right at one shop is no right at another');
});
await test('B5-2-INT-15',async(o,ok)=>{
  const wo=await start(SWEET,10),q=await CQ(wo,[IN(I.milk,'8'),IN(I.sugar,'1.5')]);
  const fail=async(table,cond,f)=>{await admin.unsafe(`CREATE FUNCTION public.b05tr_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${cond} THEN RAISE EXCEPTION 'planted failure' USING ERRCODE='58000'; END IF; RETURN NEW; END $$; CREATE TRIGGER z_fail BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION public.b05tr_fail()`);try{return await nw(f);}finally{await admin.unsafe(`DROP TRIGGER z_fail ON ${table}; DROP FUNCTION public.b05tr_fail()`);}};
  o.second_line=await fail('mfg.wip_input_line','NEW.line_no=2',()=>consume('baker',A,q));ok(o.second_line.out.startsWith('58000:planted failure')&&empty(o.second_line.changed),'a failure at the second material: nothing left the shelf');
  o.at_the_end=await fail('aud.audit_record',"NEW.action_key='ConsumeInputs'",()=>consume('baker',A,q));ok(o.at_the_end.out.startsWith('58000:planted failure')&&empty(o.at_the_end.changed),'a failure at the last step: nothing either');
  o.after=await refusal(()=>consume('baker',A,q));ok(o.after==='OK','the same request is then written');
  const y=await YQ(wo,[IN(I.sweet,'10')]);o.yield=await fail('aud.audit_record',"NEW.action_key='RecordYield'",()=>finishOrder('baker',A,y));ok(o.yield.out.startsWith('58000:planted failure')&&empty(o.yield.changed)&&(await job(wo)).s==='IN_PROGRESS','a yield that fails at the end leaves the order open');
  const back2=await nw(()=>as('baker',async tx=>{await tx`SELECT * FROM api.record_yield(${S('baker')},${A.T}::uuid,${tx.json(y)},${key('back')})`;throw ROLL;}));ok(back2.out==='rollback'&&empty(back2.changed),'the caller goes back: nothing stays');
  o.done=await refusal(()=>finishOrder('baker',A,y));ok(o.done==='OK','then it is made');
});
await test('B5-2-INT-16',async(o,ok)=>{
  o.fns=await admin`SELECT p.proname n, p.prosecdef d, p.proowner::regrole::text w, array_to_string(p.proconfig,'|') c, has_function_privilege('public',p.oid,'EXECUTE') pub, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname = ANY(${['release_work_order','consume_inputs','return_inputs','record_yield','work_orders','_work_order_state','_site_scope','_production_sheet','_production_location','_production_policy','_value_share','_work_order_inputs','_production_line','_production_moment','_release_work_order_request','_consume_inputs_request','_return_inputs_request','_made_lot','_lots_made_of','_link_lots','_record_yield_request','_record_yield_plan','_made_lot_rule']}) ORDER BY 1`;
  ok(o.fns.length===23,'five for the application, eighteen private');
  for(const f of o.fns){const app=!f.n.startsWith('_');ok(f.app===app&&!f.pub&&f.w==='c10_definer'&&f.c==='search_path=pg_catalog, pg_temp'&&(!app||f.d),f.n+(app?': definer, fixed path, for the application':': private'));}o.fns=o.fns.map(f=>f.n);
});

// ======================================================================== the read
const read=(who,X,s)=>as(who,tx=>tx`SELECT * FROM api.work_orders(${S(who)},${X.T}::uuid,${s}::uuid)`);
await test('B5-2-TR-12',async(o,ok)=>{
  const all=await read('baker',A,SA.id),r=all.find(x=>x.work_order_id===W1);o.first=r;ok(all.length>10&&all.every((x,i)=>!i||Number(x.work_order_no)<Number(all[i-1].work_order_no)),'all orders of the shop, the newest first');
  const milk=r.materials.find(m=>m.item_id===I.milk),sugar=r.materials.find(m=>m.item_id===I.sugar);ok(r.state==='COMPLETED'&&r.output_item_name==='Synthetic sweet'&&r.planned_qty==='10'&&r.output_qty==='10'&&r.waste_qty==='0'&&r.output_lots===null&&milk.planned_qty==='8'&&milk.used_qty==='8'&&sugar.planned_qty==='1.5'&&sugar.used_qty==='1.5','what was planned, used and made');
  ok(r.taken.length===2&&r.taken.every(t=>t.issue_ref===C1.result_id)&&r.taken[0].base_qty==='9'&&r.taken[0].returned_qty==='1','the parts a return would name');o.first={state:r.state,taken:r.taken.length};ok(!/value|price|amount|cost|currency/.test(JSON.stringify(all))&&!/"(544|637|53|54\.4)"/.test(JSON.stringify(r)),'no money');
  o.lots=(await read('baker',A,SA2.id)).flatMap(x=>x.output_lots??[]).map(l=>l.lot_code);ok(['C-1','C-2','K-1'].every(c=>o.lots.includes(c)),'the lots that were made');
  o.before=await refusal(()=>read('owner',A,SA.id));await admin`SELECT iam.record_workspace_owner(${A.T}::uuid,${P.owner}::uuid,'synthetic test')`;o.owner=await refusal(()=>read('owner',A,SA.id));o.picker=await refusal(()=>read('picker',A,SA.id));ok(o.before.startsWith('42501:')&&o.owner==='OK'&&o.picker==='OK','the Owner, and whoever has one of the four acts here');
  o.nobody=await refusal(()=>read('nobody',A,SA.id));o.elsewhere=await refusal(()=>read('picker',A,SA2.id));o.unknown=await refusal(()=>read('baker',A,uuid()));ok([o.nobody,o.elsewhere,o.unknown].every(x=>x.startsWith('42501:authority held')),'nobody else, not at another shop, and an unknown shop reads the same');
});
await test('B5-2-INT-17',async(o,ok)=>{
  o.a=await refusal(()=>read('other',A,SA.id));o.b=await refusal(()=>read('other',B,SA.id));o.c=await refusal(()=>read('baker',B,SB.id));ok([o.a,o.b,o.c].every(x=>x.startsWith('42501:')),'no order of another tenant, whichever way it is asked');
  o.own=(await read('other',B,SB.id)).length;ok(o.own===0,'the own shop is empty');
});
await test('B5-2-INT-10',async(o,ok)=>{
  const TABLES=[...MFG,'inv.lot_genealogy_edge'],seen=async T=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;const r={};for(const t of TABLES)r[t]=(await tx.unsafe(`SELECT count(*)::int n FROM ${t}`))[0].n;return r;});
  o.a=await seen(A.T);o.b=await seen(B.T);o.none=await seen('');ok(TABLES.every(t=>o.a[t]>0&&o.b[t]===0&&o.none[t]===0),'every row is seen in its own tenant only');
  const id=uuid();o.act=await refusal(()=>consume('other',B,{work_order_id:W1,input_lines:[{line_key:'a',item_id:id,qty:'1',uom_id:id,location_id:id}],evidence_ids:[id]}));ok(o.act==='42501:authority held','an order of another tenant reads as no right');
  o.rls=(await admin`SELECT count(*)::int n FROM pg_class WHERE oid = ANY(${TABLES}::text[]::regclass[]) AND relrowsecurity AND relforcerowsecurity`)[0].n;ok(o.rls===12,'row security on, for the owner too');
});
await test('B5-2-INT-18',async(o,ok)=>{
  const rows=[...await read('baker',A,SA.id),...await read('baker',A,SA2.id)];let bad=[];
  for(const r of rows){const [x]=await admin`SELECT (SELECT coalesce(json_object_agg(z.item_id,z.q),'{}') FROM (SELECT a.item_id, trim_scale(sum(CASE WHEN m.from_account_id IS NOT NULL THEN m.qty ELSE -m.qty END))::text q FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.from_account_id,m.to_account_id)
      WHERE m.occurrence_id IN (SELECT occurrence_id FROM mfg.wip_record WHERE work_order_id=${r.work_order_id} UNION ALL SELECT occurrence_id FROM mfg.input_return WHERE work_order_id=${r.work_order_id}) GROUP BY 1) z) used,
      (SELECT coalesce(trim_scale(sum(m.qty)),0)::text FROM inv.movement m WHERE m.occurrence_id=(SELECT occurrence_id FROM mfg.yield WHERE work_order_id=${r.work_order_id})) made`;
    for(const m of r.materials)if(m.used_qty!==(x.used[m.item_id]??'0'))bad.push([r.work_order_no,m,x.used]);if((r.output_qty??'0')!==x.made)bad.push([r.work_order_no,r.output_qty,x.made]);}
  o.orders=rows.length;o.bad=bad;ok(rows.length>15&&!bad.length,'for every order the quantities read are those of its movements');
});

// ======================================================================== a long one
await test('B5-2-TR-13',async(o,ok)=>{
  await take('LA',I.seed,10,Array.from({length:101},(_,i)=>['1','G-'+i,day(3+i%60)]));const r=await cookbook(I.batch,1,[[I.seed,1]]),wo=await start(r,101);let t=Date.now();await pick(wo,[IN(I.seed,'101')]);o.use_ms=Date.now()-t;
  await refused(ok,o,{too_many_links:[()=>made(wo,Array.from({length:100},(_,i)=>IN(I.batch,i?'1':'2',{lot_code:'H-'+i}))),'55000:HELD: YIELD_TRACE_TOO_LARGE_HELD']});
  t=Date.now();const v=await made(wo,Array.from({length:20},(_,i)=>IN(I.batch,i?'5':'6',{lot_code:'H-'+i})));o.yield_ms=Date.now()-t;o.links=(await proj(v)).lot_links;ok(o.links===2020&&o.use_ms<60000&&o.yield_ms<60000,'101 lots into 20: 2020 links');
  o.sums=(await admin`SELECT count(*)::int n FROM (SELECT e.input_lot_id FROM inv.lot_genealogy_edge e JOIN mfg.yield y ON y.occurrence_id=e.occurrence_id WHERE y.id=${v.result_id} GROUP BY 1 HAVING sum(e.input_quantity)<>1) z`)[0].n;ok(o.sums===0,'the shares of every lot add up to the kilogram that was used');
});

// ======================================================================== a method that is missing or doubled; HELD last, because it touches the whole tenant
await test('B5-2-TR-15',async(o,ok)=>{
  const wo=await start(SWEET,10);await pick(wo,[IN(I.milk,'4'),IN(I.sugar,'0.75')]);const y=await YQ(wo,[IN(I.sweet,'5')]),two=await method('method_version_ref','ApproveOpening/2','c10.stock-valuation-method.r1');
  await refused(ok,o,{two_methods:[()=>finishOrder('baker',A,y),'55000:HELD: YIELD_METHOD_AMBIGUOUS']});await dropMethod(two);
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.registered_definition SET effective_from=now()+interval '9 days' WHERE id=${MREF}`;});await refused(ok,o,{no_method:[()=>finishOrder('baker',A,y),'55000:HELD: YIELD_METHOD_HELD']});
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.registered_definition SET effective_from='2025-01-01T00:00:00Z' WHERE id=${MREF}`;});
  await profile(BA,I.sweet,{expected_revision:1,can_manufacture:false});await sleep(500);await refused(ok,o,{not_made_here_any_more:[()=>made(wo,[IN(I.sweet,'5')]),'23514:work_order_output_not_made_here']});
  o.on_its_day=await refusal(()=>finishOrder('baker',A,{...y,actual_at:iso(-5)}));ok(o.on_its_day.startsWith('23514:work_order_output_not_made_here'),'as long as the profile says no, the goods are not taken in');
  await profile(BA,I.sweet,{expected_revision:2,can_manufacture:true});await sleep(500);o.after=await refusal(()=>finishOrder('baker',A,y));ok(o.after==='OK','and afterwards they are');
});

// ======================================================================== stock, WORK_IN_PROGRESS, orders, links
await test('B5-2-TR-14',async(o,ok)=>{
  const [b]=await admin`WITH st AS (SELECT o.id, o.state, o.wip_account_id, coalesce((SELECT sum(l.value) FROM mfg.wip_record r JOIN mfg.wip_input_line l ON l.parent_id=r.id WHERE r.work_order_id=o.id),0)
        - coalesce((SELECT sum((z->>'value')::numeric) FROM mfg.input_return r, jsonb_array_elements(r.lines) z WHERE r.work_order_id=o.id),0) - coalesce((SELECT sum(y.value) FROM mfg.yield y WHERE y.work_order_id=o.id),0) AS open FROM mfg.work_order o)
    SELECT (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.WIP}) wip, (SELECT trim_scale(sum(open))::text FROM st) orders, (SELECT count(*)::int FROM st WHERE state='COMPLETED' AND open<>0) done_with_value, (SELECT count(*)::int FROM st WHERE open<0) below,
      (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.INV}) inv, (SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id) stock,
      (SELECT count(*)::int FROM fin.journal j WHERE (SELECT sum(debit_base)-sum(credit_base) FROM fin.journal_line l WHERE l.journal_id=j.id)<>0) uneven,
      (SELECT count(*)::int FROM mfg.yield y WHERE y.output_qty>0 AND y.value<>(SELECT sum(l.value) FROM mfg.yield_output_line l WHERE l.parent_id=y.id)) split,
      (SELECT count(*)::int FROM mfg.wip_input_line l JOIN inv.movement m ON m.id=l.movement_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE c.base_value<>l.value OR m.qty<>l.base_qty) lines,
      (SELECT count(*)::int FROM (SELECT l.parent_id,l.line_no FROM mfg.wip_input_line l GROUP BY 1,2 HAVING count(DISTINCT l.qty)<>1 OR count(DISTINCT l.item_id)<>1) z) whole,
      (SELECT count(*)::int FROM mfg.wip_input_line l WHERE coalesce((SELECT sum((z->>'base_qty')::numeric) FROM mfg.input_return r, jsonb_array_elements(r.lines) z WHERE z->>'source_line_id'=l.id::text),0)>l.base_qty) over_returned,
      (SELECT count(*)::int FROM inv.lot_genealogy_edge e JOIN mfg.yield y ON y.occurrence_id=e.occurrence_id JOIN mfg.work_order o ON o.id=y.work_order_id WHERE NOT EXISTS (SELECT FROM mfg.wip_record r JOIN mfg.wip_input_line l ON l.parent_id=r.id WHERE r.work_order_id=o.id AND l.lot_id=e.input_lot_id) OR NOT EXISTS (SELECT FROM mfg.yield_output_line l WHERE l.parent_id=y.id AND l.lot_id=e.output_lot_id AND l.line_key=e.source_line_key)) links,
      (SELECT count(*)::int FROM mfg.work_order o WHERE o.state<>CASE WHEN EXISTS (SELECT FROM mfg.yield y WHERE y.work_order_id=o.id) THEN 'COMPLETED' WHEN EXISTS (SELECT FROM mfg.wip_record r WHERE r.work_order_id=o.id) THEN 'IN_PROGRESS' ELSE 'RELEASED' END) states`;
  o.fit=b;ok(b.wip===b.orders&&Number(b.wip)>0,'the account WORK_IN_PROGRESS holds exactly what the open orders hold');ok(b.inv===b.stock,'the inventory account equals the value of the stock');
  ok(['done_with_value','below','uneven','split','lines','whole','over_returned','links','states'].every(k=>b[k]===0),'no finished order with a value, no order below zero, every journal even, every yield and every line equal to its movements, never more back than taken, every link between lots of the same order');
});

await finish('b05_transform_postgres');
