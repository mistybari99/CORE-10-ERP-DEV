// B05 card B5-2 #188, the follow-ups of Center K-174 (5): C-323 ReverseYield r1 and C-322 CancelWorkOrder r1 (migration 203 PROVISIONAL), receipt key b05_undo_postgres.
// Center H-20.3, H-21.5, H-21.34, K-158, K-165, K-174 (5), K-183. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain.
//   B5-2-UD-01  storage: keys, rules, privileges, the registry, the functions; nothing without a live synthetic context.
//   B5-2-UD-02  a yield taken back: goods, value and journals mirrored; the answer, the audit row, the same key again; once only.
//   B5-2-UD-03  after it: nothing dated before it; another yield; that one taken back too; one yield stands at a time.
//   B5-2-UD-04  the goods must still be there: used, partly used, back again; two lines in two places.
//   B5-2-UD-05  lots: the same lot is emptied and filled again; its links stay.
//   B5-2-UD-06  nothing good had come out: the write-off is reversed. A yield without a value.
//   B5-2-UD-07  the second person: exactly this reversal, a ceiling, not who wrote it, not who asks.
//   B5-2-UD-08  an order cancelled: released, everything returned, after a reversal; what is refused; nothing enters it afterwards.
//   B5-2-UD-09  the review of a cancellation: its payload, its decision, its asker, once. A workspace without any approval setting.
//   B5-2-UD-10  at once: two reversals, a reversal against the use of the goods, a cancellation against a consumption.
//   B5-2-UD-11  a failure on the way, a closed period: nothing stays.
//   B5-2-UD-12  rights, shops, tenants; the read.
//   B5-2-UD-13  stock, WORK_IN_PROGRESS and the states of the orders agree at the end.
// Left out in r1, so there is no case for it: taking a transformation back, a part of a yield, opening a cancelled order again.
// Disclosed: legal entities, businesses, sites, places, time zones and the method definitions are direct synthetic rows, as in tests/b05-transform-postgres.mjs.
// Usage: node tests/b05-undo-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b05un',['buyer','head','clerk','setter','other','cook','baker','lead','picker','nobody']);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}},okOr=t=>t?.result_id?'OK':t,detail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback'),MFG=['mfg.work_order','mfg.wip_record','mfg.wip_input_line','mfg.input_return','mfg.yield','mfg.yield_output_line','mfg.yield_waste_line','mfg.transformation','mfg.transform_input_line','mfg.transform_output_line','mfg.transform_loss_line','mfg.yield_reversal','mfg.work_order_cancellation'];
const WRITES=[...MFG,'inv.stock_lot','inv.lot_genealogy_edge','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','pol.effect_enforcement'];
const none=c=>!WRITES.some(t=>c[t]);   // nothing made, moved or posted; the paper written for the attempt has its own receipt
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','head','clerk','setter','cook','baker','lead','picker','nobody'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{await H.routePolicy(o.a,'AuthorizePurchase');await H.routePolicy(o.b,'AuthorizePurchase');}});
const A=worlds.a,B=worlds.b;
for(const X of [A,B])await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${X.T}::uuid,${X.R}::uuid,'PublishRecipeBOM'::text,'NONMONETARY'::text)`);
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),release=call('release_work_order','wo'),consume=call('consume_inputs','ci'),giveBack=call('return_inputs','ri'),finishOrder=call('record_yield','ry'),undo=call('reverse_yield','uy'),cancel=call('cancel_work_order','cw'),publish=call('publish_recipe_bom','rb');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places, time zones
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b05un-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b05un-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b05un-'+Bz.slice(0,8)})`;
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
const PAPERS=['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RegisterStockSheetEvidence','RecordReceiptEvidence'],FOUR=['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield'],FIVE=[...FOUR,'ReverseYield'];
for(const s of [SA,SA2,SB2,SX])for(const a of PAPERS)await grantAt(A,'head',a,s.scope);for(const a of [...PAPERS,...FIVE])await grantAt(B,'other',a,SB.scope);
for(const s of [SA,SA2,SB2,SX])for(const a of FIVE)await grantAt(A,'baker',a,s.scope);await grantAt(A,'picker','ConsumeInputs',SA.scope);await grantAt(A,'rev2','ConsumeInputs',SA.scope);for(const a of ['RecordYield','ReverseYield'])await grantAt(A,'lead',a,SA.scope);
for(const k of ['lead','clerk'])for(const a of ['RecordYield','ReverseYield','CancelWorkOrder'])await A.grant(k,a);await A.grant('buyer','AuthorizePurchase');await A.grant('cook','PublishRecipeBOM');for(const b of [BA,BA2,BX])await grantAt(A,'cook','PublishRecipeBOM',b.scope);

// ======================================================================== before a synthetic context
const HELDCTX={};
for(const [k,f,q] of [['reverse',undo,{yield_id:uuid(),evidence_id:uuid(),reason:'synthetic'}],['cancel',cancel,{work_order_id:uuid(),reason:'synthetic'}]])HELDCTX[k]=await nw(()=>f('clerk',A,q));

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

// somebody holds this lock: the command waits, and goes on when it is free
const waits=async(name,f)=>{const c=session();try{let p,early;await c.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;let done=false;p=value(f).then(x=>{done=true;return x;});await sleep(1500);early=done;});return {early,after:okOr(await p)};}finally{await c.end();}};
// ======================================================================== storage

const SWEET=await cookbook(I.sweet,10,[[I.milk,8],[I.sugar,1500,U.g]]);
await role(EA,'WORK_IN_PROGRESS',ACC.WIP);await sleep(300);
await take('LA',I.sugar,80,[[60]]);await take('LA',I.milk,53,[[40,'M-1',day(5)],[40,'M-2',day(8)]]);
await sleep(Math.max(0,Date.parse(SWEET.from)-Date.now()+50));

// ---------------------------------------------------------------- the two undoings
const ACT='CancelWorkOrder',AUTH='42501:authority held',WHY='synthetic: written down wrongly';
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${ACT}::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
const UQ=async(y,over={})=>({yield_id:y,evidence_id:await sheet('YIELD'),reason:WHY,...over});
const uplan=q=>admin`SELECT api._reverse_yield_plan(${A.T}::uuid,api._reverse_yield_request(${admin.json(q)}::jsonb)) AS p`.then(r=>r[0].p);
const agree=async(q,amount='99999',reviewer='rev1',asker='clerk')=>{const p=await uplan(q),id=one(await as(asker,tx=>tx`SELECT * FROM api.request_effect_approval(${S(asker)},${A.T}::uuid,${A.R}::uuid,'ReverseYield',${amount},'XTS',${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;await vote(reviewer,A,id);return id;};
const undone=async(y,over={})=>{const q=await UQ(y,over);await agree(q);return undo('lead',A,q);};
const XQ=(wo,over={})=>({work_order_id:wo,reason:'synthetic: the customer does not want it',...over});
const reviewed=async(q,who='clerk',last='APPROVE')=>{const r=await askRecipe(who,A,q,A.R,ACT);if(last==='APPROVE')await voteRecipe('rev1',A,r.request_id);return {...q,review_id:(await voteRecipe('rev2',A,r.request_id,last)).review_id};};
const cancelled=async wo=>cancel('clerk',A,await reviewed(XQ(wo)));
// an order cooked to the end by the recipe
const cooked=async(kg=10,out=null)=>{const wo=await start(SWEET,kg),c=await pick(wo,[IN(I.milk,String(kg*0.8)),IN(I.sugar,String(kg*0.15))]),w=await pot(wo),y=await made(wo,out??[IN(I.sweet,kg)]);return {wo,c,w,y};};
// what stands on WORK_IN_PROGRESS for one order, its reversals included
const pot=async wo=>(await admin`SELECT coalesce(trim_scale(sum(l.debit_base-l.credit_base)),0)::text v FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id WHERE l.account_id=(SELECT wip_account_id FROM mfg.work_order WHERE id=${wo})
  AND j.occurrence_id IN (SELECT occurrence_id FROM mfg.wip_record WHERE work_order_id=${wo} UNION ALL SELECT occurrence_id FROM mfg.input_return WHERE work_order_id=${wo} UNION ALL SELECT occurrence_id FROM mfg.yield WHERE work_order_id=${wo} UNION ALL SELECT occurrence_id FROM mfg.yield_reversal WHERE work_order_id=${wo})`)[0].v;
const linesFor=v=>admin`SELECT j.id, j.original_journal_id o, j.effect_slot s, (SELECT json_agg(json_build_array(l.account_id,trim_scale(l.debit_base)::text,trim_scale(l.credit_base)::text) ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) l FROM fin.journal j JOIN ops.command_receipt r ON r.occurrence_id=j.occurrence_id WHERE r.id=${v.command_receipt_id} ORDER BY j.effect_slot`;
const read=(who,X,s)=>as(who,tx=>tx`SELECT * FROM api.work_orders(${S(who)},${X.T}::uuid,${s}::uuid)`);
const undoings=(who,X,wo)=>as(who,tx=>tx`SELECT * FROM api.work_order_undoings(${S(who)},${X.T}::uuid,${wo}::uuid)`);
const NEW=['mfg.yield_reversal','mfg.work_order_cancellation'];

await test('B5-2-UD-01',async(o,ok)=>{
  o.ctx=Object.fromEntries(Object.entries(HELDCTX).map(([k,v])=>[k,v.out]));ok(Object.values(HELDCTX).every(r=>r.out.startsWith('55000:HELD: SYNTHETIC_CONTEXT_REQUIRED')&&empty(r.changed)),'nothing without a live synthetic context');
  const cons=Object.fromEntries((await admin`SELECT conrelid::regclass::text||'.'||conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid::regclass::text = ANY(${[...NEW,'mfg.yield','mfg.work_order']})`).map(r=>[r.n,r.d]));
  for(const [n,d] of [['mfg.yield.yield_one_per_order','UNIQUE NULLS NOT DISTINCT (tenant_id, work_order_id, follows_reversal_id)'],['mfg.yield.yield_follows_reversal_fkey','FOREIGN KEY (tenant_id, work_order_id, follows_reversal_id) REFERENCES mfg.yield_reversal(tenant_id, work_order_id, id) ON DELETE RESTRICT'],
    ['mfg.yield_reversal.yield_reversal_yield_fkey','FOREIGN KEY (tenant_id, work_order_id, yield_id) REFERENCES mfg.yield(tenant_id, work_order_id, id) ON DELETE RESTRICT'],['mfg.yield_reversal.yield_reversal_one_per_yield','UNIQUE (tenant_id, yield_id)'],['mfg.yield_reversal.yield_reversal_one_approval','UNIQUE (tenant_id, approval_request_id)'],
    ['mfg.work_order_cancellation.work_order_cancellation_once','UNIQUE (tenant_id, work_order_id)'],['mfg.work_order_cancellation.work_order_cancellation_one_approval','UNIQUE (tenant_id, approval_request_id)']]){o[n]=cons[n];ok(cons[n]===d,n+': '+d);}
  ok(cons['mfg.work_order.work_order_state_known'].includes('CANCELLED'),'one more state');
  o.fk=(await admin`SELECT c.conrelid::regclass::text||'.'||c.conname n FROM pg_constraint c WHERE c.contype='f' AND c.conrelid::regclass::text = ANY(${[...NEW,'mfg.yield']}) AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND (string_to_array(i.indkey::text,' ')::int2[])[1:cardinality(c.conkey)] @> c.conkey)`).map(r=>r.n).filter(n=>!/tenant_id_fkey$/.test(n));ok(o.fk.length===0,'every key between tables has its index');
  o.reg=(await admin`SELECT g.action_key||':'||g.state||':'||g.subject_kind||':'||g.first_owner_default||':'||w.work_class r FROM iam.grantable_action g JOIN sas.action_work_class w USING (action_key) WHERE g.action_key IN ('ReverseYield','CancelWorkOrder') ORDER BY 1`).map(r=>r.r);ok(o.reg.join()==='CancelWorkOrder:SUPPORTED:NONMONETARY:false:MANDATORY,ReverseYield:SUPPORTED:MONETARY:false:MANDATORY','the registry');
  o.fns=await admin`SELECT p.proname n, p.prosecdef d, p.proowner::regrole::text w, array_to_string(p.proconfig,'|') c, has_function_privilege('public',p.oid,'EXECUTE') pub, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname = ANY(${['reverse_yield','cancel_work_order','work_order_undoings','_reverse_yield_request','_reverse_yield_plan','_work_order_state','_require_open_order','_work_order_open_from']}) ORDER BY 1`;
  ok(o.fns.length===8,'three for the application, five private');for(const f of o.fns){const app=!f.n.startsWith('_');ok(f.app===app&&!f.pub&&f.w==='c10_definer'&&f.c==='search_path=pg_catalog, pg_temp'&&(!app||f.d),f.n+(app?': definer, fixed path, for the application':': private'));}o.fns=o.fns.map(f=>f.n);
  for(const t of NEW){const [p]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'SELECT') AND has_table_privilege('c10_definer',c.oid,'INSERT') rw, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') more,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE') app, (SELECT string_agg(t.tgname||':'||t.tgenabled::text,',' ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT bool_and(coalesce(pg_get_expr(polqual,polrelid),pg_get_expr(polwithcheck,polrelid)) LIKE '%rls_tenant%live_synthetic_marker%') AND count(*)=2 FROM pg_policy WHERE polrelid=c.oid) pol FROM pg_class c WHERE c.oid=${t}::regclass`;o[t]=p;
    ok(p.rls&&p.rw&&!p.more&&!p.app&&p.pol&&p.trg==='guard_b05_producer:O,preserve_history:O',t+': forced row security, the commands add and read, nobody changes, nothing for the application');}
});

// ======================================================================== a yield taken back
let Y0;
await test('B5-2-UD-02',async(o,ok)=>{
  const inv0=await acct(ACC.INV),wip0=await acct(ACC.WIP);
  const a=Y0=await cooked(10,[IN(I.sweet,'6'),IN(I.sweet,'4',{location_id:LAb})]);o.value=a.w;ok(Number(a.w)>0&&await pot(a.wo)==='0'&&(await job(a.wo)).s==='COMPLETED'&&await held(I.sweet)==='-:6','cooked, in two places');
  const q=await UQ(a.y.result_id),ik=key('undo');a.q=q;a.ik=ik;
  await refused(ok,o,{alone:[()=>undo('lead',A,q),'55000:HELD: YIELD_REVERSAL_APPROVAL_HELD']});
  a.ap=await agree(q);const x=await nw(async()=>{a.v=await undo('lead',A,q,ik);return 'OK';});o.changed=x.changed;const v=a.v;ok(x.out==='OK'&&x.changed['inv.movement']===2&&x.changed['fin.journal']===2&&x.changed['mfg.yield_reversal']===1&&!x.changed['mfg.yield']&&!x.changed['inv.lot_genealogy_edge'],'two movements, two journals, one row; the yield itself is not touched');
  o.lines=(await books(v)).map(m=>[m.inb?'+':'-',m.q,m.loc===LAb?'b':'a',m.v].join(' '));const was=(await books(a.y)).map(m=>['-',m.q,m.loc===LAb?'b':'a',m.v].join(' '));ok(o.lines.join()===was.join(),'every line leaves the place it was put in, at its own value');
  const [js,ys]=[await linesFor(v),await linesFor(a.y)];o.journals=js.map(j=>j.l);ok(js.length===2&&js.every((j,i)=>j.o===ys[i].id&&j.l[0][0]===ACC.WIP&&j.l[1][0]===ACC.INV&&j.l[0][1]===ys[i].l[0][1]&&j.l[1][2]===j.l[0][1]),'every journal names the one it reverses: the value goes back to WORK_IN_PROGRESS');
  ok(await pot(a.wo)===a.w&&await held(I.sweet)===''&&await held(I.sweet,LAb)==='','the shelf is empty, the pot is full again');
  o.job=await job(a.wo);ok(o.job.s==='IN_PROGRESS'&&o.job.v===4,'the order is open again');o.inv=[inv0,await acct(ACC.INV)];ok(Number(inv0)-Number(a.w)===Number(o.inv[1])&&Number(await acct(ACC.WIP))===Number(wip0)+Number(a.w),'the two accounts by exactly the materials');
  const [r]=await admin`SELECT x.*, trim_scale(x.value)::text val, o.actor_id FROM mfg.yield_reversal x JOIN ops.occurrence o ON o.id=x.occurrence_id WHERE x.id=${v.result_id}`;ok(r.yield_id===a.y.result_id&&r.work_order_id===a.wo&&r.reason===WHY&&r.evidence_id===q.evidence_id&&r.approval_request_id===a.ap&&r.val===a.w&&r.loss_journal_id===null&&r.actor_id===P.lead,'who, why, which paper, whose approval, how much');
  o.answer=await proj(v);ok(o.answer.state==='IN_PROGRESS'&&o.answer.value===a.w&&o.answer.movement_ids.length===2&&o.answer.journal_ids.length===2&&o.answer.approved_ceiling==='99999','the answer says it');
  const [au]=await admin`SELECT * FROM aud.audit_record WHERE seq=${v.audit_seq} AND tenant_id=${A.T}`;ok(au.action_key==='ReverseYield'&&au.subject_table==='mfg.yield_reversal'&&au.subject_id===v.result_id&&au.scope_id===SA.scope&&au.actor_id===P.lead,'one audit row, at the shop');
  o.when=(await admin`SELECT count(*)::int n, bool_and(m.occurred_at=x.created_at) moved, bool_and(j.posted_at>=x.created_at) posted FROM mfg.yield_reversal x JOIN inv.movement m ON m.occurrence_id=x.occurrence_id JOIN fin.journal j ON j.occurrence_id=x.occurrence_id WHERE x.id=${v.result_id}`)[0];ok(o.when.n===4&&o.when.moved&&o.when.posted,'the goods leave when the yield is taken back, not when it was made');
  const again=await nw(async()=>{const z=await undo('lead',A,q,ik);return z.replayed&&z.result_id===v.result_id&&z.command_receipt_id===v.command_receipt_id&&z.audit_seq===v.audit_seq?'SAME':'OTHER';});ok(again.out==='SAME'&&none(again.changed)&&!again.changed['aud.audit_record'],'again with its key gives the first answer, nothing new');
  await refused(ok,o,{key_other:[()=>undo('lead',A,{...q,reason:'another'},ik),'23505:idempotency_key_reused_with_different_payload'],key_person:[()=>undo('baker',A,q,ik),'23505:idempotency_key_reused_by_another_actor'],twice:[()=>undo('lead',A,q),'23505:yield_already_reversed']});
  const bad='23514:reverse_yield_request_invalid';
  await refused(ok,o,{no_reason:[()=>undo('lead',A,{...q,reason:' '}),bad],long_reason:[()=>undo('lead',A,{...q,reason:'x'.repeat(501)}),bad],line_break:[()=>undo('lead',A,{...q,reason:'a\nb'}),bad],no_paper:[()=>undo('lead',A,{yield_id:q.yield_id,reason:WHY}),bad],more:[()=>undo('lead',A,{...q,note:'x'}),bad],not_an_id:[()=>undo('lead',A,{...q,yield_id:'7'}),bad],a_list:[()=>undo('lead',A,[q]),bad],bad_key:[()=>undo('lead',A,q,'a b'),bad]});
  const b=await cooked(1);await refused(ok,o,{unknown_paper:[()=>undo('lead',A,{yield_id:b.y.result_id,evidence_id:uuid(),reason:WHY}),'23503:yield_reversal_evidence_unknown']});await undone(b.y.result_id);
});

// ======================================================================== the order is open again
await test('B5-2-UD-03',async(o,ok)=>{
  const {wo,c,v,w}=Y0,ls=await linesOf(c.result_id),[{at}]=await admin`SELECT created_at at FROM mfg.yield_reversal WHERE id=${v.result_id}`,early=new Date(at.getTime()-2).toISOString();
  await refused(ok,o,{use_before:[()=>pick(wo,[IN(I.sugar,'0.1')],{actual_at:early}),'23514:consume_before_the_order'],back_before:[()=>back(wo,c.result_id,[[ls[1],'0.1']],{actual_at:early}),'23514:input_return_before_its_issue'],yield_before:[()=>made(wo,[IN(I.sweet,'10')],[],{actual_at:early}),'23514:yield_before_its_materials']});
  const p=await pick(wo,[IN(I.milk,'0.8'),IN(I.sugar,'0.2')]);o.sugar=(await linesOf(p.result_id)).map(l=>l.q).join();await back(wo,p.result_id,[[(await linesOf(p.result_id))[1],'0.05']],{actual_at:iso()});
  const full=await pot(wo);ok(Number(full)>Number(w),'materials go in and come back as before');
  const y2=await made(wo,[IN(I.sweet,'11')]);o.second=await slim(y2);ok(o.second.join()==='+ 11 - '+full&&await pot(wo)==='0'&&(await job(wo)).s==='COMPLETED','the right yield: 11 kg carry everything');
  const row=async id=>(await admin`SELECT follows_reversal_id f FROM mfg.yield WHERE id=${id}`)[0].f;ok(await row(Y0.y.result_id)===null&&await row(y2.result_id)===v.result_id,'the second yield names the reversal it follows');
  await refused(ok,o,{a_third_while_it_stands:[()=>made(wo,[IN(I.sweet,'1')]),'23514:work_order_completed'],the_first_again:[()=>undo('lead',A,Y0.q),'23505:yield_already_reversed']});
  // the table itself allows no second standing yield, whatever the command would do
  o.table=await refusal(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;const occ=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${occ},${A.T},1,now(),now(),'mfg.yield',${occ},${'0'.repeat(64)},${P.lead},now(),now(),'RECORDED')`;
    const ev=await sheet('YIELD');await tx`SET LOCAL ROLE c10_definer`;await tx`INSERT INTO mfg.yield (id,tenant_id,version,created_at,updated_at,work_order_id,occurrence_id,output_qty,waste_qty,evidence_ref,sheet_no,actual_at,value,loss_journal_id,approval_request_id) VALUES (${uuid()},${A.T},1,now(),now(),${wo},${occ},0,0,${ev},'SH-X',now(),0,NULL,NULL)`;throw ROLL;}));ok(o.table.startsWith('23505:')&&o.table.includes('yield_one_per_order'),'and the table says no too: '+o.table);
  const u2=await undone(y2.result_id),y3=await made(wo,[IN(I.sweet,'11')]);ok(await row(y3.result_id)===u2.result_id&&await pot(wo)==='0','taken back a second time, and made a third time');Y0.last=y3;
  const r=(await read('baker',A,SA.id)).find(z=>z.work_order_id===wo);o.read={s:r.state,q:r.output_qty};ok(r.state==='COMPLETED'&&r.output_qty==='11','the list shows the yield that stands');
  await undone(y3.result_id);const r2=(await read('baker',A,SA.id)).find(z=>z.work_order_id===wo);ok(r2.state==='IN_PROGRESS'&&r2.output_qty===null,'and none when it was taken back');
  o.all=await undoings('baker',A,wo);ok(o.all.length===3&&o.all.every(z=>z.kind==='YIELD_REVERSED'&&z.undone_by===P.lead&&z.reason===WHY&&z.approval_request_id)&&o.all.map(z=>z.yield_id).join()===[Y0.y,y2,y3].map(z=>z.result_id).join(),'what was undone, oldest first');
});

// ======================================================================== the goods must still be there
await test('B5-2-UD-04',async(o,ok)=>{
  const CAKE=await cookbook(I.cake,1,[[I.sweet,1]]);await sleep(Math.max(0,Date.parse(CAKE.from)-Date.now()+50));
  const a=await cooked(10),cake=await start(CAKE,2),q=await UQ(a.y.result_id),u=await pick(cake,[IN(I.sweet,'2')]);await agree(q);
  await refused(ok,o,{some_used:[()=>undo('lead',A,q),'55000:HELD: STOCK_REVERSAL_REVALUE_HELD']});ok((await job(a.wo)).s==='COMPLETED'&&await held(I.sweet)==='-:8','the order stays finished');
  await back(cake,u.result_id,[[(await linesOf(u.result_id))[0],'2']]);o.back=okOr(await value(()=>undo('lead',A,q)));ok(o.back==='OK'&&await pot(a.wo)===a.w&&await held(I.sweet)==='','when everything is back on the shelf it can be taken back');
  // two lines in two places, one of them used, and goods of another order beside them: all or nothing
  const more=await cooked(10),b=await cooked(10,[IN(I.sweet,'5'),IN(I.sweet,'5',{location_id:LAb})]),u2=await pick(cake,[IN(I.sweet,'1',{location_id:LAb})]),q2=await UQ(b.y.result_id);await agree(q2);
  await refused(ok,o,{one_place:[()=>undo('lead',A,q2),'55000:HELD: STOCK_REVERSAL_REVALUE_HELD']});ok(await held(I.sweet)==='-:15'&&await held(I.sweet,LAb)==='-:4','nothing of it moved, the line that was still there included');
  await back(cake,u2.result_id,[[(await linesOf(u2.result_id))[0],'1']]);await undo('lead',A,q2);ok(await pot(b.wo)===b.w&&await held(I.sweet)==='-:10','then it goes, and the other order keeps its goods');await undone(more.y.result_id);
});

// ======================================================================== lots
await test('B5-2-UD-05',async(o,ok)=>{
  const KH=await cookbook(I.kheer,1,[[I.milk,1]]);await sleep(Math.max(0,Date.parse(KH.from)-Date.now()+50));const wo=await start(KH,3);await pick(wo,[IN(I.milk,'3')]);
  const edges=async y=>(await admin`SELECT count(*)::int n FROM inv.lot_genealogy_edge e JOIN mfg.yield y ON y.occurrence_id=e.occurrence_id WHERE y.id=${y.result_id}`)[0].n;
  const y=await made(wo,[IN(I.kheer,'1',{lot_code:'KH-1'}),IN(I.kheer,'2',{lot_code:'KH-2'})]),id=(await lotOf(I.kheer,'KH-1')).id;o.before=await held(I.kheer);const v=await undone(y.result_id);
  o.moves=(await slim(v)).map(x=>x.split(' ').slice(0,3).join(' '));ok(o.before==='KH-1:1 KH-2:2'&&o.moves.join()==='- 1 KH-1,- 2 KH-2'&&await held(I.kheer)==='','each lot is emptied by its own movement');
  o.links=await edges(y);ok(o.links>=2,'its links stay');
  const y2=await made(wo,[IN(I.kheer,'3',{lot_code:'KH-1'})]);ok(await held(I.kheer)==='KH-1:3'&&(await lotOf(I.kheer,'KH-1')).id===id&&await edges(y2)>=1,'the same lot is filled again');
  // goods of the same lot from two orders are the same goods; what is left covers the reversal of either
  const w2=await start(KH,1);await pick(w2,[IN(I.milk,'1')]);await made(w2,[IN(I.kheer,'1',{lot_code:'KH-1'})]);await undone(y2.result_id);ok(await held(I.kheer)==='KH-1:1','the other order keeps its goods');
});

// ======================================================================== nothing good had come out
await test('B5-2-UD-06',async(o,ok)=>{
  const wo=await start(SWEET,10);await pick(wo,[IN(I.milk,'8'),IN(I.sugar,'1.5')]);const w=await pot(wo),waste0=await acct(ACC.WASTE),y=await madeApproved(wo,[],[L(I.sweet,'10')]);ok(await pot(wo)==='0'&&Number(await acct(ACC.WASTE))===Number(waste0)+Number(w),'written off as waste');
  const v=await undone(y.result_id),js=await linesFor(v),[was]=await linesFor(y);o.j=js;ok(js.length===1&&js[0].o===was.id&&js[0].s==='mfg.yield_reversal.loss'&&js[0].l[0][0]===ACC.WIP&&js[0].l[1][0]===ACC.WASTE&&js[0].l[0][1]===w&&(await books(v)).length===0,'one journal back, no stock');
  ok(await pot(wo)===w&&await acct(ACC.WASTE)===waste0&&(await admin`SELECT loss_journal_id j FROM mfg.yield_reversal WHERE id=${v.result_id}`)[0].j===js[0].id,'the value waits again');await made(wo,[IN(I.sweet,'10')]);ok(await pot(wo)==='0','it was good after all');
  // an order that was never begun, closed without goods: its value is nothing, and it opens again as RELEASED
  const e=await start(SWEET,3),ye=await made(e,[]),qe=await UQ(ye.result_id);await agree(qe,'0');const x=await nw(async()=>{await undo('lead',A,qe);return 'OK';});o.empty=x.out;ok(x.out==='OK'&&!x.changed['fin.journal']&&!x.changed['inv.movement']&&(await job(e)).s==='RELEASED','nothing posted; an approval of 0 is enough');
});

// ======================================================================== the second person
await test('B5-2-UD-07',async(o,ok)=>{
  const a=await cooked(10),q=await UQ(a.y.result_id),none1='55000:HELD: YIELD_REVERSAL_APPROVAL_HELD';
  await agree({...q,reason:'something else'});await refused(ok,o,{another_reason:[()=>undo('lead',A,q),none1]});await agree({...q,evidence_id:await sheet('YIELD')});await refused(ok,o,{another_paper:[()=>undo('lead',A,q),none1]});
  await agree(q,'1');await refused(ok,o,{above_the_ceiling:[()=>undo('lead',A,q),'55000:HELD: YIELD_REVERSAL_ABOVE_APPROVAL_HELD']});
  await agree(q);await refused(ok,o,{shop_only:[()=>undo('baker',A,q),'42501:']});
  o.plan=await uplan(q);ok(o.plan.value===a.w&&o.plan.goods.length===1&&o.plan.goods[0].base_qty==='10'&&o.plan.reason===WHY&&o.plan.work_order_id===a.wo,'what is approved says the goods, the value and why');
  const p=await undo('lead',A,q);o.spent=(await admin`SELECT outcome x FROM pol.effect_enforcement WHERE id=${(await proj(p)).enforcement_id}`)[0].x;ok(o.spent==='PERMITTED_WITH_APPROVAL','the approval is used');
  // whoever wrote the yield down does not approve that it was wrong
  await grantAt(A,'rev2','RecordYield',SA.scope);const wo=await start(SWEET,1);await pick(wo,[IN(I.milk,'0.8'),IN(I.sugar,'0.15')]);const y=await made(wo,[IN(I.sweet,'1')],[],{},'rev2'),q2=await UQ(y.result_id);
  await agree(q2,'99999','rev2');await refused(ok,o,{by_its_writer:[()=>undo('lead',A,q2),'23514:yield_reversal_approved_by_its_writer']});
  const own=(await uplan(q2)).effect_digest,id=one(await as('lead',tx=>tx`SELECT * FROM api.request_effect_approval(${S('lead')},${A.T}::uuid,${A.R}::uuid,'ReverseYield','99999','XTS',${own},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  o.self=await refusal(()=>vote('lead',A,id));ok(o.self!=='OK','nobody approves what they asked for: '+o.self);await agree(q2);o.after=okOr(await value(()=>undo('lead',A,q2)));ok(o.after==='OK','another reviewer may');
});

// ======================================================================== an order cancelled
await test('B5-2-UD-08',async(o,ok)=>{
  const a=await start(SWEET,10);await refused(ok,o,{alone:[()=>cancel('clerk',A,XQ(a)),'55000:HELD: WORK_ORDER_CANCELLATION_NEEDS_REVIEW']});
  const q=await reviewed(XQ(a)),ik=key('cancel');let v;const x=await nw(async()=>{v=await cancel('clerk',A,q,ik);return 'OK';});o.changed=x.changed;ok(x.out==='OK'&&x.changed['mfg.work_order_cancellation']===1&&!x.changed['inv.movement']&&!x.changed['fin.journal']&&!x.changed['pol.effect_enforcement'],'one row; no goods, no money');
  o.job=await job(a);ok(o.job.s==='CANCELLED'&&o.job.v===2,'the order is closed');const [r]=await admin`SELECT x.*, c.actor_id FROM mfg.work_order_cancellation x JOIN ops.command_receipt c ON c.id=x.command_receipt_id WHERE x.id=${v.result_id}`;ok(r.work_order_id===a&&r.reason===q.reason&&r.command_receipt_id===v.command_receipt_id&&r.actor_id===P.clerk&&r.approval_request_id,'who, why, whose approval');
  const [au]=await admin`SELECT * FROM aud.audit_record WHERE seq=${v.audit_seq} AND tenant_id=${A.T}`;ok(au.action_key===ACT&&au.subject_table==='mfg.work_order_cancellation'&&au.subject_id===v.result_id&&au.actor_id===P.clerk,'one audit row');
  const again=await nw(async()=>{const z=await cancel('clerk',A,q,ik);return z.replayed&&z.result_id===v.result_id&&z.command_receipt_id===v.command_receipt_id&&z.audit_seq===v.audit_seq?'SAME':'OTHER';});ok(again.out==='SAME'&&none(again.changed)&&!again.changed['aud.audit_record'],'again with its key gives the first answer');
  await refused(ok,o,{key_other:[()=>cancel('clerk',A,{...q,reason:'another'},ik),'23505:idempotency_key_reused_with_different_payload'],key_person:[()=>cancel('lead',A,q,ik),'23505:idempotency_key_reused_by_another_actor'],twice:[()=>cancel('clerk',A,q),'23514:work_order_cancelled'],
    use:[()=>pick(a,[IN(I.sugar,'0.1')]),'23514:work_order_cancelled'],yield:[()=>made(a,[]),'23514:work_order_cancelled']});
  // everything came back; not a gram less
  const b=await start(SWEET,10),c=await pick(b,[IN(I.milk,'8'),IN(I.sugar,'1.5')]),ls=await linesOf(c.result_id);await refused(ok,o,{in_the_pot:[()=>cancel('clerk',A,XQ(b)),'23514:work_order_has_materials']});
  await back(b,c.result_id,[[ls[0],'8'],[ls[1],'1.499']]);await refused(ok,o,{a_gram_left:[()=>cancel('clerk',A,XQ(b)),'23514:work_order_has_materials']});await back(b,c.result_id,[[ls[1],'0.001']]);await cancelled(b);ok((await job(b)).s==='CANCELLED'&&await pot(b)==='0','cancelled with an empty pot');
  await refused(ok,o,{return:[()=>back(b,c.result_id,[[ls[0],'1']]),'23514:work_order_cancelled']});
  // a finished order: first its yield, then its materials, then the order
  const d=await cooked(10);await refused(ok,o,{finished:[()=>cancel('clerk',A,XQ(d.wo)),'23514:work_order_completed']});await undone(d.y.result_id);await refused(ok,o,{yield_back_only:[()=>cancel('clerk',A,XQ(d.wo)),'23514:work_order_has_materials']});
  const dl=await linesOf(d.c.result_id);await back(d.wo,d.c.result_id,dl.map(l=>[l,l.q]),{actual_at:iso()});await cancelled(d.wo);o.whole=await undoings('baker',A,d.wo);ok((await job(d.wo)).s==='CANCELLED'&&o.whole.map(z=>z.kind).join()==='YIELD_REVERSED,CANCELLED'&&o.whole[1].undone_by===P.clerk&&o.whole[1].yield_id===null,'all the way back');
  const s=(await read('baker',A,SA.id)).find(z=>z.work_order_id===a);ok(s.state==='CANCELLED'&&s.output_qty===null,'the list says so');
  const bad='23514:cancel_work_order_request_invalid';await refused(ok,o,{no_reason:[()=>cancel('clerk',A,XQ(b,{reason:''})),bad],long_reason:[()=>cancel('clerk',A,XQ(b,{reason:'x'.repeat(501)})),bad],line_break:[()=>cancel('clerk',A,XQ(b,{reason:'a\nb'})),bad],more:[()=>cancel('clerk',A,XQ(b,{note:'x'})),bad],not_an_id:[()=>cancel('clerk',A,XQ('7')),bad],bad_review:[()=>cancel('clerk',A,XQ(b,{review_id:'7'})),bad],bad_key:[()=>cancel('clerk',A,XQ(b),'a b'),bad],unknown:[()=>cancel('clerk',A,XQ(uuid())),'23503:work_order_unknown']});
});

// ======================================================================== the review of a cancellation
await test('B5-2-UD-09',async(o,ok)=>{
  const a=await start(SWEET,10),b=await start(SWEET,10),q=await reviewed(XQ(a));
  await refused(ok,o,{another_order:[()=>cancel('clerk',A,{...XQ(b),review_id:q.review_id}),'23514:'],another_reason:[()=>cancel('clerk',A,{...q,reason:'another reason'}),'23514:'],another_person:[()=>cancel('lead',A,q),'42501:'],unknown_review:[()=>cancel('clerk',A,XQ(a,{review_id:uuid()})),'23503:work_order_cancellation_review_unknown']});
  const no=await reviewed(XQ(b),'clerk','REJECT');await refused(ok,o,{rejected:[()=>cancel('clerk',A,no),'23514:review_not_an_approval']});
  const half=await askRecipe('clerk',A,XQ(b,{reason:'half'}),A.R,ACT),h1=await voteRecipe('rev1',A,half.request_id);await refused(ok,o,{one_of_two:[()=>cancel('clerk',A,XQ(b,{reason:'half',review_id:h1.review_id})),'23514:']});
  const other=await askRecipe('cook',A,await RQ(I.bread,1,[[I.flour,1]]));await voteRecipe('rev1',A,other.request_id);const od=await voteRecipe('rev2',A,other.request_id);await refused(ok,o,{review_of_another_act:[()=>cancel('clerk',A,XQ(b,{review_id:od.review_id})),'23503:work_order_cancellation_review_unknown']});
  await cancel('clerk',A,q);ok((await job(a)).s==='CANCELLED'&&(await job(b)).s==='RELEASED','the right one goes, the other stays');
  // a workspace without any approval setting: one independent reviewer, on the default route; rolled back
  const serves=async z=>(await z`SELECT pol.default_route_serves(${A.T}::uuid,${A.R}::uuid,'CancelWorkOrder','{"family_key":"NONMONETARY_REQUEST"}'::jsonb) s`)[0].s;o.serves=[await serves(admin)];
  await admin.begin(async tx=>{const on=(who,f)=>as(who,f,{begin:g=>tx.savepoint(g)});await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pol.settings_adoption WHERE tenant_id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;o.serves.push(await serves(tx));ok(o.serves.join()==='false,true','the default route only while the workspace has no setting of its own');
    const put=v=>on('clerk',z=>z`SELECT * FROM api.cancel_work_order(${S('clerk')},${A.T}::uuid,${z.json(v)},${key('def')})`.then(one)),dq=XQ(b);
    o.alone=await refusal(()=>put(dq));ok(o.alone.startsWith('55000:HELD: WORK_ORDER_CANCELLATION_NEEDS_REVIEW'),'alone: HELD');
    const r=await on('clerk',z=>z`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT}::text,${z.json(dq)}::jsonb,'synthetic'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('def-ask')}::text)`.then(one));
    const i=one(await tx`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.default_route_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${r.request_id}`);ok(r.required_reviewers===1&&i.route!==null&&i.route===r.route_version_id,'one reviewer, on the default route');
    const cast=who=>on(who,z=>z`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${r.request_id}::uuid,'APPROVE','synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('def-rv')})`.then(one));
    o.self=await refusal(()=>cast('clerk'));ok(o.self!=='OK','not the person who asked');const d=await cast('rev1');await put({...dq,review_id:d.review_id});o.def=(await tx`SELECT state s FROM mfg.work_order WHERE id=${b}`)[0].s;ok(o.def==='CANCELLED','one approval, and the order is cancelled');throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  ok((await job(b)).s==='RELEASED','nothing of it stays');
});

// ======================================================================== at once
const together=async(...fs)=>{const c=fs.map(()=>session());try{return (await Promise.all(fs.map((f,i)=>value(()=>f(c[i]))))).map(okOr);}finally{await Promise.all(c.map(x=>x.end()));}};
await test('B5-2-UD-10',async(o,ok)=>{
  const a=await cooked(1),q=await UQ(a.y.result_id);await agree(q);o.two=(await together(c=>undo('lead',A,q,undefined,c),c=>undo('lead',A,q,undefined,c))).sort();ok(o.two.join()==='23505:yield_already_reversed,OK','two reversals of one yield: one');
  const b=await cooked(1),qb=await UQ(b.y.result_id),ik=key('one');await agree(qb);o.key=await together(c=>undo('lead',A,qb,ik,c),c=>undo('lead',A,qb,ik,c));const [{n}]=await admin`SELECT count(*)::int n FROM mfg.yield_reversal WHERE yield_id=${b.y.result_id}`;ok(o.key.join()==='OK,OK'&&n===1,'one key at once: one reversal');
  const CAKE2=await cookbook(I.cake,1,[[I.sweet,1]],{revision:2});await sleep(Math.max(0,Date.parse(CAKE2.from)-Date.now()+50));const left=await held(I.sweet);const d=await cooked(1),cake=await start(CAKE2,1),total=(await held(I.sweet)).split(':')[1]??'0',qd=await UQ(d.y.result_id),cq=await CQ(cake,[IN(I.sweet,total)]);await agree(qd);
  o.use=await together(c=>undo('lead',A,qd,undefined,c),c=>consume('baker',A,cq,undefined,c));o.left=[left,total];ok(o.use.filter(x=>x==='OK').length===1&&o.use.some(x=>/^(23514:stock_negative_not_allowed|55000:HELD: STOCK_REVERSAL_REVALUE_HELD)/.test(x)),'a reversal against the use of all the goods: one of them');
  const e=await start(SWEET,1),xe=await reviewed(XQ(e)),ce=await CQ(e,[IN(I.sugar,'0.1')]);o.cancel=await together(c=>cancel('clerk',A,xe,undefined,c),c=>consume('baker',A,ce,undefined,c));
  ok(['OK|23514:work_order_cancelled','23514:work_order_has_materials|OK'].includes(o.cancel.join('|')),'a cancellation against a consumption: never a cancelled order with materials');
  const f=await start(SWEET,1),xf=await reviewed(XQ(f)),g=await cooked(1),qg=await UQ(g.y.result_id);await agree(qg);
  o.w1=await waits('mfg.work_order:'+A.T+':'+f,()=>cancel('clerk',A,xf));o.w2=await waits('mfg.work_order:'+A.T+':'+g.wo,()=>undo('lead',A,qg));ok([o.w1,o.w2].every(z=>z.early===false&&z.after==='OK'),'both wait for whoever holds the order');
});

// ======================================================================== nothing stays of what failed
await test('B5-2-UD-11',async(o,ok)=>{
  const fail=async(table,cond,f)=>{await admin.unsafe(`CREATE FUNCTION public.b05un_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${cond} THEN RAISE EXCEPTION 'planted failure' USING ERRCODE='58000'; END IF; RETURN NEW; END $$; CREATE TRIGGER z_fail BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION public.b05un_fail()`);try{return await nw(f);}finally{await admin.unsafe(`DROP TRIGGER z_fail ON ${table}; DROP FUNCTION public.b05un_fail()`);}};
  const a=await cooked(10,[IN(I.sweet,'5'),IN(I.sweet,'5',{location_id:LAb})]),q=await UQ(a.y.result_id);await agree(q);
  o.second=await fail('inv.movement',"NEW.movement_slot='mfg.yield_output_line:2'",()=>undo('lead',A,q));o.end=await fail('aud.audit_record',"NEW.action_key='ReverseYield'",()=>undo('lead',A,q));
  ok([o.second,o.end].every(z=>z.out.startsWith('58000:planted failure')&&empty(z.changed))&&(await job(a.wo)).s==='COMPLETED','a failure at the second line or at the end: the yield stands whole');
  const move=k=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET starts_on=(starts_on+make_interval(months=>${k}))::date, ends_on=(starts_on+make_interval(months=>${k+1})-interval '1 day')::date WHERE entity_id=${EA.E}`;});
  await move(-3);try{await refused(ok,o,{closed:[()=>undo('lead',A,q),'23514:']});ok(/period/.test(o.closed),'outside an open period nothing is posted');}finally{await move(3);}
  o.after=await refusal(()=>undo('lead',A,q));ok(o.after==='OK','then it is written');
  const b=await start(SWEET,1),xq=await reviewed(XQ(b));o.cancel=await fail('aud.audit_record',"NEW.action_key='CancelWorkOrder'",()=>cancel('clerk',A,xq));ok(o.cancel.out.startsWith('58000:planted failure')&&empty(o.cancel.changed)&&(await job(b)).s==='RELEASED','a cancellation that fails at the end leaves the order and its approval');o.then=await refusal(()=>cancel('clerk',A,xq));ok(o.then==='OK','the same request then goes');
  for(const t of NEW){o[t]=await refusal(()=>admin.begin(tx=>tx.unsafe(`INSERT INTO ${t} SELECT * FROM ${t} LIMIT 1`)));ok(o[t].startsWith('55000:HELD: '+t+' is produced only by its B0'),t+': no direct row');
    for(const s of [`UPDATE ${t} SET reason='x'`,`DELETE FROM ${t}`,`TRUNCATE ${t} CASCADE`]){const r=await refusal(()=>admin.begin(async tx=>{await tx.unsafe(s);throw ROLL;}));ok(r!=='rollback'&&r!=='OK',s+': refused');}}
});

// ======================================================================== who may
await test('B5-2-UD-12',async(o,ok)=>{
  const a=await cooked(1),q=await UQ(a.y.result_id),e=await start(SWEET,1);await agree(q);
  const late=f=>as('lead',f,{begin:g=>w.begin('ISOLATION LEVEL REPEATABLE READ',g)});await refused(ok,o,{old_snapshot:[()=>late(tx=>tx`SELECT * FROM api.reverse_yield(${S('lead')},${A.T}::uuid,${tx.json(q)},${key('uy')})`),'C1E03:'],old_snapshot_cancel:[()=>late(tx=>tx`SELECT * FROM api.cancel_work_order(${S('lead')},${A.T}::uuid,${tx.json(XQ(e))},${key('cw')})`),'C1E03:']});
  await refused(ok,o,{nobody:[()=>undo('nobody',A,q),AUTH],another_act:[()=>undo('picker',A,q),'42501:'],unknown:[()=>undo('lead',A,{...q,yield_id:uuid()}),AUTH],other_tenant:[()=>undo('other',B,q),AUTH],in_it:[()=>undo('other',A,q),'42501:'],cancel_nobody:[()=>cancel('nobody',A,XQ(e)),'42501:'],cancel_baker:[()=>cancel('baker',A,XQ(e)),'42501:'],cancel_other_tenant:[()=>cancel('other',B,XQ(e)),'42501:']});
  await B.grant('other',ACT);await refused(ok,o,{cancel_across:[()=>cancel('other',B,XQ(e)),'23503:work_order_unknown']});
  o.at_its_shop=await refusal(async()=>{const wo=(await release('baker',A,WQ(SWEET,1,{site_id:SA2.id}))).result_id,y=await finishOrder('baker',A,await YQ(wo,[],[],{cost_evidence_ids:[await sheet('YIELD',SA2)]}));await grantAt(A,'picker','ReverseYield',SA.scope);return undo('picker',A,await UQ(y.result_id));});ok(o.at_its_shop.startsWith('42501:'),'the right at one shop is no right at another');
  o.none=(await undoings('baker',A,e)).length;ok(o.none===0,'an order nobody undid');for(const [k,f] of [['r_nobody',()=>undoings('nobody',A,a.wo)],['r_unknown',()=>undoings('baker',A,uuid())],['r_across',()=>undoings('other',B,a.wo)],['r_null',()=>undoings('baker',A,null)],['r_reviewer',async()=>{await grantAt(A,'nobody','ReviewAction',SA.scope);return undoings('nobody',A,a.wo);}]]){o[k]=await refusal(f);ok(o[k].startsWith(AUTH),k+': reads as no right');}
  o.before=await refusal(()=>undoings('owner',A,a.wo));await admin`SELECT iam.record_workspace_owner(${A.T}::uuid,${P.owner}::uuid,'synthetic test')`;o.owner=await refusal(()=>undoings('owner',A,a.wo));ok(o.before.startsWith('42501:')&&o.owner==='OK','the Owner reads it');
  const seen=async T=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;const r=[];for(const t of NEW)r.push((await tx.unsafe(`SELECT count(*)::int n FROM ${t}`))[0].n);return r;});o.seen=[await seen(A.T),await seen(B.T),await seen('')];ok(o.seen[0].every(n=>n>0)&&[...o.seen[1],...o.seen[2]].every(n=>n===0),'every row in its own tenant only');
});

// ======================================================================== everything agrees
await test('B5-2-UD-13',async(o,ok)=>{
  const [b]=await admin`WITH st AS (SELECT o.id, o.state, coalesce((SELECT sum(l.value) FROM mfg.wip_record r JOIN mfg.wip_input_line l ON l.parent_id=r.id WHERE r.work_order_id=o.id),0) - coalesce((SELECT sum((z->>'value')::numeric) FROM mfg.input_return r, jsonb_array_elements(r.lines) z WHERE r.work_order_id=o.id),0)
        - coalesce((SELECT sum(y.value) FROM mfg.yield y WHERE y.work_order_id=o.id),0) + coalesce((SELECT sum(x.value) FROM mfg.yield_reversal x WHERE x.work_order_id=o.id),0) AS open FROM mfg.work_order o)
    SELECT (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.WIP}) wip, (SELECT trim_scale(sum(open))::text FROM st) orders, (SELECT count(*)::int FROM st WHERE state IN ('COMPLETED','CANCELLED','RELEASED') AND open<>0) closed_with_value, (SELECT count(*)::int FROM st WHERE open<0) below,
      (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${ACC.INV}) inv, (SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id) stock,
      (SELECT count(*)::int FROM mfg.yield_reversal x WHERE (SELECT count(*) FROM mfg.yield_output_line l WHERE l.parent_id=x.yield_id)<>(SELECT count(*) FROM inv.movement m JOIN mfg.yield_output_line l ON l.movement_id=m.original_movement_id AND l.parent_id=x.yield_id WHERE m.occurrence_id=x.occurrence_id AND m.qty=l.base_qty)) unmatched,
      (SELECT count(*)::int FROM (SELECT y.work_order_id FROM mfg.yield y WHERE NOT EXISTS (SELECT FROM mfg.yield_reversal x WHERE x.yield_id=y.id) GROUP BY 1 HAVING count(*)>1) z) standing,
      (SELECT count(*)::int FROM mfg.work_order o WHERE o.state<>CASE WHEN EXISTS (SELECT FROM mfg.work_order_cancellation x WHERE x.work_order_id=o.id) THEN 'CANCELLED' WHEN EXISTS (SELECT FROM mfg.yield y WHERE y.work_order_id=o.id AND NOT EXISTS (SELECT FROM mfg.yield_reversal x WHERE x.yield_id=y.id)) THEN 'COMPLETED' WHEN EXISTS (SELECT FROM mfg.wip_record r WHERE r.work_order_id=o.id) THEN 'IN_PROGRESS' ELSE 'RELEASED' END) states`;
  o.fit=b;ok(b.wip===b.orders,'the account WORK_IN_PROGRESS holds exactly what the open orders hold');ok(b.inv===b.stock,'the inventory account equals the value of the stock');ok(['closed_with_value','below','unmatched','standing','states'].every(k=>b[k]===0),'no closed order with a value, every reversal whole, one standing yield at most, every state derived');
  // at no moment was more taken out of the pot than was in it, by the dates of the entries
  o.dips=(await admin`SELECT count(*)::int n FROM (SELECT sum(CASE WHEN e.d THEN e.v ELSE -e.v END) OVER (PARTITION BY e.o ORDER BY e.at, e.d DESC) s FROM (SELECT r.work_order_id o, r.actual_at at, true d, l.value v FROM mfg.wip_record r JOIN mfg.wip_input_line l ON l.parent_id=r.id
      UNION ALL SELECT r.work_order_id, r.actual_at, false, (z->>'value')::numeric FROM mfg.input_return r, jsonb_array_elements(r.lines) z UNION ALL SELECT y.work_order_id, y.actual_at, false, y.value FROM mfg.yield y UNION ALL SELECT x.work_order_id, x.created_at, true, x.value FROM mfg.yield_reversal x) e) z WHERE z.s<0`)[0].n;ok(o.dips===0,'on no day does an order hold less than nothing');
});

await finish('b05_undo_postgres');
