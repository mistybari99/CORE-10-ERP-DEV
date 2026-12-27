// B04 engine, card K-204 (6)(7): goods that were made and written down after a settled count, and a delivery that is taken back after one (migration 255),
// receipt key b04_cr_postgres. Center K-204, K-215, K-194, H-20.3, H-21.5, H-21.34. Real PostgreSQL, SYNTHETIC data only, a throwaway database
// migrated through the whole chain (tests/postgres.py B04 loop, key cr).
//   CR-01  structure: the replaced functions keep signature, owner and ACL; the plan says whether somebody has to agree.
//   CR-02  the example: 10 are made, counted, and written down after it: HELD without an approval; with one the order is finished and the books stay on the count.
//   CR-03  the approval: of exactly this yield, given after the count; the page that asks and the page that shows it.
//   CR-04  several lines, another place, lots, spoiled goods, nothing good at all.
//   CR-05  a repeated request; a yield beside a count that is being settled.
//   CR-06  the engine: the new ways by their names only.
//   CR-07  a delivery with a wrong price is taken back after the count and entered again: nothing is counted twice, the stock has the right price.
//   CR-08  a delivery that was recorded after the count (231) is taken back.
//   CR-09  a delivery whose goods were used since; a part of them; the whole of the stock is that delivery.
//   CR-10  the request names the count: wrong, missing, not needed, another count since the approval; a repeated request; once only.
//   CR-11  what stays HELD: an issue, a delivery that is billed, a yield taken back.
//   CR-12  a lot; an item set aside; two at once; beside a count that is being settled.
//   CR-13  another tenant; the books of everything above.
//   CR-14  NOT_RUN: what this card leaves, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, time zone, valuation and recipe method) are direct synthetic
// rows; engine cases call the private engine as the administrator, disclosed.
// Usage: node tests/b04-eng-counted-rest-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04cr',['buyer','shop','head','clerk','setter','other','cook','baker','lead']);
const {admin,w,P,S,key,as,test,notRun,setup,finish}=H;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const nw=async f=>{let v;const x=await H.nw(async()=>(v=await f()));return {...x,v};};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement','mfg.yield','mfg.yield_output_line','inv.movement_reversal'];
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','head','clerk','setter','cook','baker','lead'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','RecordDirectPurchase','IssueStock','ApproveCountAdjustment'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
for(const X of [worlds.a])await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${X.T}::uuid,${X.R}::uuid,'PublishRecipeBOM'::text,'NONMONETARY'::text)`);
const A=worlds.a,B=worlds.b,POL=worlds.extra.IssueStock.policyVersionId;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad'),release=call('release_work_order','wo'),consume=call('consume_inputs','ci'),finishOrder=call('record_yield','ry'),undoYield=call('reverse_yield','yr'),publish=call('publish_recipe_bom','rb');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04cr-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04cr-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04cr-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'cr-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-cr-'+SI.slice(0,8)},${'0'.repeat(64)})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to) VALUES (${SC},${X.T},'SITE',${Bz.E},${Bz.id},${SI},now()-interval '10 minutes',NULL)`;return {id:SI,scope:SC};};
const location=async(X,who,SI)=>{const L=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation');
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.location',${O},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI.id},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d},${O})`;return L;};
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const BASE=['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RegisterStockSheetEvidence','RecordReceiptEvidence','IssueStock'];
const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
const BA=await business(A,EA.E),BA2=await business(A,EA.E),BX=await business(A,EA2.E),BB=await business(B,EB.E);
const SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA),SB2=await site(A,'owner',BA2),SX=await site(A,'owner',BX),SB=await site(B,'other',BB);
const LA=await location(A,'owner',SA),LAb=await location(A,'owner',SA),LA2=await location(A,'owner',SA2),LB2=await location(A,'owner',SB2),LX=await location(A,'owner',SX),LB=await location(B,'other',SB);
for(const s of [SA,SA2,SB2,SX])for(const a of BASE)await grantAt(A,'head',a,s.scope);for(const a of BASE)await grantAt(B,'other',a,SB.scope);await grantAt(A,'shop','RecordCount',SA.scope);
for(const a of ['RecordReceiptEvidence','RecordDisposition','ApproveCountAdjustment'])for(const k of ['head','clerk'])await A.grant(k,a);
await A.grant('buyer','AuthorizePurchase');for(const k of ['other','owner'])await B.grant(k,'AuthorizePurchase');

// ---------------------------------------------------------------- time zones of the businesses (direct rows, disclosed above)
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
const ZA=await zone(A,BA,WEST,'owner');await zone(A,BA2,EAST,'owner');await zone(B,BB,WEST,'other');   // BX has none

for(const a of ['ReleaseWorkOrder','ConsumeInputs','RecordYield','ReverseYield'])await grantAt(A,'baker',a,SA.scope);for(const a of ['RecordYield','ReverseYield'])await grantAt(A,'lead',a,SA.scope);
for(const k of ['lead','clerk'])for(const a of ['RecordYield','ReverseYield'])await A.grant(k,a);await A.grant('cook','PublishRecipeBOM');await grantAt(A,'cook','PublishRecipeBOM',BA.scope);

await H.normalMode();

// ---------------------------------------------------------------- items, profiles, accounts, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','rice','ghee','oil','tea','salt','sugar','milk','curd','paint','nuts','sweet','bread','cake','laddu','toast','kheer'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
const LOT={tracking_mode:'LOT'},MADE=['sweet','bread','cake','laddu','toast','kheer'];
await grantAt(A,'setter','SetBusinessOption',EA.L);await A.grant('setter','SetBusinessOption');
await as('setter',tx=>tx`SELECT * FROM api.set_business_option(${S('setter')},${A.T}::uuid,${tx.json({entity_id:EA.E,business_id:BA.id,option_key:'pack.production',mode:'VALUE',value:'true',reason:'synthetic option',expected_revision:0})},${key('op')})`);
for(const k of Object.keys(I))await profile(BA,I[k],{...(k==='milk'||k==='kheer'?LOT:{}),...(MADE.includes(k)?{can_manufacture:true}:{})});
await profile(BB,IB,{},'other',B.T,UB);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const acc=async(X,E)=>({INV:await account(X.T,E.E,'1300'),GRNI:await account(X.T,E.E,'2100','LIABILITY'),COGS:await account(X.T,E.E,'5100','EXPENSE'),WASTE:await account(X.T,E.E,'5200','EXPENSE'),DIFF:await account(X.T,E.E,'5300','EXPENSE'),WIP:await account(X.T,E.E,'1350')});
const ACC=await acc(A,EA),ACCX=await acc(A,EA2),ACCB=await acc(B,EB);
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
for(const [who,X,E,a] of [['setter',A,EA,ACC],['setter',A,EA2,ACCX],['other',B,EB,ACCB]])for(const [r,k] of [['INVENTORY','INV'],['GOODS_RECEIVED_NOT_INVOICED','GRNI'],['COST_OF_GOODS','COGS'],['STOCK_WASTE','WASTE'],['STOCK_COUNT_DIFFERENCE','DIFF'],['WORK_IN_PROGRESS','WIP']])await role(who,X,E,r,a[k]);
const method=async(X,version,schema='c10.stock-valuation-method.r1',from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},${schema},${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
const MREF=await method(A,'ApproveOpening/1');await method(B,'ApproveOpening/1');await method(A,'PublishRecipeBOM/1','c10.recipe-method/1');
const party=(who,X)=>as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)},${X.T}::uuid,${tx.json({party_name:'Synthetic mill',party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})},${key('party')})`).then(r=>r[0].party_id);
const SUP=await party('setter',A),SUPB=await party('other',B);
await sleep(900);

const vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
const order=async(lines,{X=A,who='buyer',E=EA,sup=SUP,uom=U.kg}={})=>{let n=0;const ls=lines.map(([item,qty,price,u])=>({line_key:'L'+(++n),item_id:item,uom_id:u??uom,qty:String(qty),unit_price:String(price)}));
  const limit=[...lines].reduce((a,[,q,p])=>a+Math.ceil(Number(q)*Number(p)+1),0),q={entity_id:E.E,supplier_id:sup,currency:'XTS',approved_limit:String(limit),lines:ls};
  const [{p}]=await admin`SELECT api._purchase_order_plan(${X.T}::uuid,api._purchase_order_request(${admin.json(q)}::jsonb)) AS p`;const asker=X===A?'buyer':'owner';
  const id=one(await as(asker,tx=>tx`SELECT * FROM api.request_effect_approval(${S(asker)},${X.T}::uuid,${X.R}::uuid,'AuthorizePurchase',${p.approved_limit},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of ['rev1','rev2'])await vote(r,X,id);const v=await as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('po')})`.then(one));
  const l=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,l:l.map(x=>x.id)};};
// ---------------------------------------------------------------- places, papers, requests
const PL={LA:{X:A,E:EA,s:SA,who:'head'},LAb:{X:A,E:EA,s:SA,who:'head'},LA2:{X:A,E:EA,s:SA2,who:'head'},LB2:{X:A,E:EA,s:SB2,who:'head'},LX:{X:A,E:EA2,s:SX,who:'head'},LB:{X:B,E:EB,s:SB,who:'other'}},LOC={LA,LAb,LA2,LB2,LX,LB};
let nn=0;
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'cr-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
  return (await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind,subject_kind:intent+'_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:sha(text),captured_at:iso(-1000),
    source_description:'SYNTHETIC paper (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64')})}::jsonb,${key('art')})`.then(one))).artifact_id;};
const note=(po,p=PL.LA)=>paper(p.X,p.s,p.who,'GOODS_RECEIPT_NOTE','GOODS_RECEIPT','goods_receipt','c25-r1',{schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',note_no:'DN-'+(++nn),po_id:po});
const sheet=(kind,p=PL.LA)=>paper(p.X,p.s,p.who,'STOCK_SHEET','STOCK_SHEET','stock_sheet','e5-r1',{schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:'SH-'+(++nn),sheet_kind:kind});
// one standing order of 100000 per entity, item and price; [item, qty, price, lot_code, expiry_date, over] makes one receipt line
const ORD={};const orderOf=async(item,price,p)=>ORD[p.E.E+item+price]??=await order([[item,100000,price,p.X===B?UB:U.kg]],p.X===B?{X:B,who:'other',E:EB,sup:SUPB,uom:UB}:{E:p.E});
const RQ=async(at,item,price,lines,over={})=>{const p=PL[at],o=await orderOf(item,price,p);return {po_id:o.id,actual_at:iso(-200),evidence_ids:[await note(o.id,p)],...over,
  receipt_lines:lines.map(([qty,lot_code,expiry_date,x={}])=>({po_line_id:o.l[0],qty_received:String(qty),uom_id:p.X===B?UB:U.kg,location_id:LOC[at],condition:'ACCEPTED',...(lot_code===undefined?{}:{lot_code}),...(expiry_date===undefined?{}:{expiry_date}),...x}))};};
const take=async(at,item,price,lines,over)=>receive(PL[at].who,PL[at].X,await RQ(at,item,price,lines,over));
const L=(item_id,qty,over={})=>({line_key:'L'+(++nn),item_id,qty:String(qty),uom_id:U.kg,...over});
const IQ=async(lines,{at='LA',...over}={})=>({location_id:LOC[at],purpose_ref:PL[at].s.id,lines,actual_at:iso(-20),evidence_id:await sheet('ISSUE',PL[at]),...over});
const use=async(lines,over={})=>issue(PL[over.at??'LA'].who,PL[over.at??'LA'].X,await IQ(lines,over));

const accAt=async(item,loc=LA,lot=null)=>(await admin`SELECT id FROM inv.stock_account WHERE item_id=${item} AND location_id=${loc} AND lot_id IS NOT DISTINCT FROM ${lot}::uuid`)[0]?.id;
const onBooks=async(item,loc=LA,lot=null)=>{const a=await accAt(item,loc,lot);return (await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=${a}::uuid THEN m.qty ELSE -m.qty END),0))::text q FROM inv.movement m WHERE ${a}::uuid IN (m.to_account_id,m.from_account_id)`)[0].q;};
const discs=async v=>(await admin`SELECT d.id FROM inv.count_discrepancy d JOIN inv.count_observation o ON o.id=d.observation_id WHERE o.parent_id=${v.result_id} ORDER BY o.line_no`).map(r=>r.id);
// counts goods at a place: [account, quantity]; the moment is now unless it is given
const tally=async(obs,{at='LA',snap=iso(-3)}={})=>{const v=await count('head',A,{location_id:LOC[at],snapshot_at:snap,observations:obs.map(([account_id,q])=>({account_id,observed_qty:String(q),uom_id:U.kg})),evidence_ids:[await sheet('COUNT',PL[at])]});return {v,d:await discs(v),snap};};
const plan=q=>admin`SELECT api._count_adjustment_plan(${A.T}::uuid,api._count_adjustment_request(${admin.json(q)}::jsonb)) AS p`.then(r=>r[0].p);
const allowed=async c=>{const q={count_id:c.v.result_id,discrepancy_ids:c.d,review_id:uuid(),reason:'synthetic: counted twice'},g=(await plan(q)).effect_digest;
  const id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ApproveCountAdjustment','99999','XTS',${g},${new Date(Date.now()+DAY)},NULL)`)).request_id;let d;for(const r of ['rev1','rev2'])d=one(await vote(r,A,id));return {...q,review_id:d.decision_id};};
const settle=async c=>adjust('clerk',A,await allowed(c));
const HOLD='55000:HELD: STOCK_BEFORE_COUNT_HELD: ',shelf=c=>!WRITES.some(t=>c[t]&&!/^(ops|aud)\./.test(t));
await grantAt(A,'head','RecordCount',SA.scope);
for(const [i,q] of [[I.flour,40],[I.rice,30],[I.ghee,10],[I.oil,20],[I.tea,50],[I.salt,60],[I.sugar,1000],[I.sweet,20],[I.bread,20],[I.cake,20],[I.laddu,20],[I.toast,20],[I.curd,20],[I.paint,20],[I.nuts,20]])await take('LA',i,50,[[q]]);
await take('LAb',I.flour,50,[[15]]);await take('LA',I.milk,20,[[10,'M-1',day(30)],[10,'M-2']]);await take('LA',I.kheer,20,[[10,'K-1']]);
const M1=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='M-1'`)[0].id,M2=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='M-2'`)[0].id;
await sleep(250);const BEFORE=iso();await sleep(250);   // the day of every forgotten sheet: the goods were there, nothing was counted yet

await A.grant('clerk','ReverseStockMovement');await A.grant('head','RecordDirectPurchase');await grantAt(A,'clerk','MatchSupplierInvoice',EA.L);
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
ACC.AP=await account(A.T,EA.E,'2000','LIABILITY');await role('setter',A,EA,'SUPPLIER_PAYABLE',ACC.AP);await sleep(300);
const WAY='55000:HELD: RECEIPT_BEFORE_COUNT_HELD: ',still=c=>!Object.keys(c).some(t=>WRITES.includes(t));
const gplan=(q,X=A)=>admin`SELECT api._goods_receipt_plan(${X.T}::uuid,api._goods_receipt_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const dplan=q=>admin`SELECT api._direct_purchase_plan(${A.T}::uuid,api._direct_purchase_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const approve=async(action,p,{who='head',by=['rev1','rev2']}={})=>{const id=one(await as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${A.T}::uuid,${A.R}::uuid,${action},${p.total},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of by)await vote(r,A,id);return id;};
const projection=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const balance=async a=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${a}`)[0].b;
const pool=async item=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0))::text q, trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0))::text v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location l ON l.id=a.location_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE a.item_id=${item} AND l.site_id=${SA.id}`)[0];
const moves=async v=>admin`SELECT m.id, m.movement_slot slot, trim_scale(m.qty)::text q, m.to_account_id IS NOT NULL inb, m.occurred_at at, trim_scale(c.base_value)::text val FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE r.id=${v.command_receipt_id} ORDER BY m.created_at`;
const engine=(slot,item,direction,when,over={},more=[])=>nw(async()=>{const id=uuid();await admin.begin(async tx=>{await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  for(const [s,i,d,t,o] of [...more,[slot,item,direction,when,over]])await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,${s},${POL}::uuid,${t}::timestamptz,${tx.json({direction:d,entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:i,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.COGS,method_version_ref:MREF,...(d==='RECEIPT'?{value:'50'}:{}),...o})}::jsonb,NULL::uuid)`;});});
const counted=async(item,n,lot=null)=>{const c=await tally([[await accAt(item,LA,lot),n]]);if(c.d.length)await settle(c);await sleep(15);return c;};


// ---------------------------------------------------------------- making goods
const askRecipe=(X,payload)=>as('cook',tx=>tx`SELECT * FROM api.request_action(${S('cook')},${X.T}::uuid,${X.R}::uuid,'PublishRecipeBOM'::text,${tx.json(payload)}::jsonb,'synthetic recipe'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ra')}::text)`.then(one));
const review=async(who,id)=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.policy_version_id,s.default_route_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`;
  return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));};
const cookbook=async(item,batch,lines)=>{const q={business_id:BA.id,output_item_id:item,revision:1,input_lines:lines.map(([i,n])=>({line_key:'R'+(++nn),item_id:i,qty:String(n),uom_id:U.kg})),planned_yield:String(batch),routing_ref:null,effective_from:iso(400)},r=await askRecipe(A,q);await review('rev1',r.request_id);
  const v=await publish('cook',A,{...q,review_id:(await review('rev2',r.request_id)).review_id}),[b]=await admin`SELECT id FROM mfg.bom WHERE recipe_version_id=${v.subject_ref}`;return {id:b.id,from:q.effective_from,item};};
const BOOK={};for(const k of MADE)BOOK[k]=await cookbook(I[k],10,[[I.sugar,8]]);await sleep(500);
// an order of n with its materials taken: sugar at 50, eight for ten
const pot=async(k,n,used=n*0.8)=>{const r=BOOK[k],v=await release('baker',A,{bom_version_id:r.id,site_id:SA.id,output_item_id:r.item,planned_qty:String(n),planned_start:new Date(Math.max(Date.now(),Date.parse(r.from))).toISOString()});await sleep(5);
  await consume('baker',A,{work_order_id:v.result_id,input_lines:[{line_key:'C'+(++nn),item_id:I.sugar,qty:String(Math.round(used*1000)/1000),uom_id:U.kg,location_id:LA}],evidence_ids:[await sheet('INPUT_USE')]});await sleep(5);return {wo:v.result_id,at:iso()};};
const O=(item,qty,over={})=>({line_key:'O'+(++nn),item_id:item,qty:String(qty),uom_id:U.kg,location_id:LA,...over});
const YQ=async(p,outs,waste=[],over={})=>({work_order_id:p.wo,output_lines:outs,waste_lines:waste,cost_evidence_ids:[await sheet('YIELD')],final:true,actual_at:p.at,...over});
const yplan=q=>admin`SELECT api._record_yield_plan(${A.T}::uuid,api._record_yield_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const agree=async(q,{by='rev1',amount}={})=>{const p=await yplan(q),id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'RecordYield',${amount??p.value},'XTS',${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;await vote(by,A,id);return id;};
const HELDY='55000:HELD: YIELD_APPROVAL_HELD: ',detail=async f=>{try{await f();return 'OK';}catch(e){return e.detail??null;}};
const job=async id=>(await admin`SELECT state s FROM mfg.work_order WHERE id=${id}`)[0].s;
// ---------------------------------------------------------------- taking back
const askBack=async(m,ev,more={})=>{const pl={movement_id:m,reason:'synthetic: written wrongly',evidence_id:ev,...more},ask=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2'])d=await review(who,ask.request_id);const q={...pl,review_id:d.review_id};return Object.assign((ik=key('rev'),conn=w)=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q)},${ik})`.then(one),conn),{q});};
const moment=async(item,when,lot=null)=>{const a=await accAt(item,LA,lot);let r;await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;r=(await tx`SELECT to_char(api._stock_first_count(${A.T}::uuid,${a}::uuid,${when}::timestamptz) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') x`)[0].x;});return r;};
const diff=()=>balance(ACC.DIFF),less=(a,b)=>String(Math.round((Number(a)-Number(b))*1e8)/1e8);

// ======================================================================== structure
await test('CR-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, p.provolatile vol, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') wr, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const [sig,def,wr] of [['api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)',true,false],['api._record_yield_plan(uuid,jsonb,timestamptz)',true,false],['api.record_yield(text,uuid,jsonb,text)',true,true],
    ['api.reverse_stock_movement(text,uuid,jsonb,text)',true,true],['api._ui_production_refusal(uuid,text,jsonb,text)',false,false],['api._ui_counted_before(uuid,text,jsonb)',false,false]]){const f=o[sig]=await fn(sig);
    ok(f.def===def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.wr===wr&&!f.rd&&!f.pub&&f.vol==='v',sig+': '+(wr?'the writer only':'private'));}
  const f=o.basis=await fn('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)');ok(f.def&&f.owner==='c10_definer'&&!f.pub,'the page that asks: owner and ACL stay');
});

// ======================================================================== made goods
let P1;
await test('CR-02',async(o,ok)=>{
  // 20 on the books at 50; 10 more are baked from 8 sugar (400) and nobody writes it down; 30 are counted and the difference is posted; then the yield is entered
  P1=await pot('sweet',10);const free=await yplan(await YQ(P1,[O(I.sweet,10)]));ok(free.recipe_followed===true&&free.needs_approval===false&&!('counted_before' in free),'before the count: the recipe was followed, nobody has to agree');
  await sleep(20);await counted(I.sweet,30);const d0=await diff(),q=P1.q=await YQ(P1,[O(I.sweet,10)]),p=o.paper=await yplan(q);
  ok(p.recipe_followed===true&&p.needs_approval===true&&p.counted_before.length===1&&p.counted_before[0].line_no===1&&p.counted_before[0].item_id===I.sweet,'after it: the paper names the line, the goods and the moment, and somebody has to agree');
  let x=await nw(()=>finishOrder('lead',A,q));o.alone=x.out;ok(x.out.startsWith(HELDY)&&x.out.includes('counted')&&still(x.changed)&&await detail(()=>finishOrder('lead',A,q))==='1'&&await job(P1.wo)==='IN_PROGRESS','without an approval: HELD, with the line; nothing moves');
  await agree(q);x=await nw(()=>finishOrder('lead',A,q));P1.v=x.v;o.done=x.out;ok(x.out==='OK'&&await job(P1.wo)==='COMPLETED'&&await onBooks(I.sweet)==='30','with one: the order is finished and the books stay at 30');
  const m=o.moves=await moves(x.v);ok(m.length===2&&m[0].slot==='mfg.yield_output_line:1'&&m[0].inb&&m[0].q==='10'&&m[0].val==='400'&&m[0].at.toISOString()===P1.at&&m[1].slot==='mfg.yield_counted:1'&&!m[1].inb&&m[1].q==='10','in whole on its day, out again at the count');
  ok(Math.abs(m[1].at.getTime()-Number(p.counted_before[0].counted_at)/1000)<1,'the way out stands at the moment of the count');
  // 30 at 50 = 1500, and 400 for 10 more: 1900 for 40, so 475 go out and 1425 stay
  const s=o.pool=await pool(I.sweet);ok(m[1].val==='475'&&s.q==='30'&&s.v==='1425'&&less(await diff(),d0)==='475','at the average of the stock, to the count difference');
  ok(await balance(ACC.WIP)==='0','nothing waits in the order any more');
  const r=o.stored=await projection(x.v);ok(r.counted_before.length===1&&r.count_movement_ids.join()===m[1].id&&r.movement_ids.join()===m[0].id&&r.count_journal_ids.length===1&&r.recipe_followed===true&&r.approval_request_id!==null,'the stored result says it');
});

const basis=q=>as('clerk',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'RecordYield',${tx.json(q)})`.then(one));
const inside=f=>{let r;return admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;r=await f(tx);}).then(()=>r);};
await test('CR-03',async(o,ok)=>{
  const p=await pot('bread',10),q=await YQ(p,[O(I.bread,10)]);o.before=await value(()=>basis(q));ok(o.before==='23514:yield_needs_no_approval','before the count nobody is asked');
  const old=await yplan(q);await sleep(20);await counted(I.bread,30);const now=await yplan(q),b=o.asked=await value(()=>basis(q));ok(b.effect_digest===now.effect_digest&&b.amount==='400'&&now.effect_digest!==old.effect_digest,'after it the page asks, for the paper that names the count');
  const seen=await inside(tx=>tx`SELECT api._ui_counted_before(${A.T}::uuid,'RecordYield',${tx.json(q)}) x`.then(r=>r[0].x));o.seen=seen;ok(seen.length===1&&seen[0].item_label==='Synthetic bread'&&seen[0].line_no===1&&!!seen[0].counted_at,'whoever approves reads what was counted');
  const stale=g=>inside(tx=>tx`SELECT api._ui_production_refusal(${A.T}::uuid,'RecordYield',${tx.json(q)},${g}) x`.then(r=>r[0].x));ok(await stale(old.effect_digest)==='YIELD_APPROVAL_HELD'&&await stale(now.effect_digest)===null,'an approval of before the count is shown as useless, the right one is not');
  // an approval for the paper of before the count: given in the ledger of approvals, and no use
  const id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'RecordYield','400','XTS',${old.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;await vote('rev1',A,id);
  let x=await nw(()=>finishOrder('lead',A,q));o.old=x.out;ok(x.out.startsWith(HELDY)&&still(x.changed),'an approval of before the count does not serve');
  await agree(q,{amount:'399'});x=await nw(()=>finishOrder('lead',A,q));o.low=x.out;ok(x.out.startsWith('55000:HELD: YIELD_ABOVE_APPROVAL_HELD')&&still(x.changed),'more than the approved value');
  const q2=await YQ(p,[O(I.bread,9)]);await agree(q2);const q3=await YQ(p,[O(I.bread,10)]);x=await nw(()=>finishOrder('lead',A,q3));o.other=x.out;ok(x.out.startsWith(HELDY)&&still(x.changed),'an approval of another yield');
  // two yields wait beside each other
  const c=await pot('laddu',5);await sleep(20);await counted(I.laddu,25);const qc=await YQ(c,[O(I.laddu,5)]);
  await agree(q,{amount:'500'});x=await nw(()=>finishOrder('lead',A,q));o.right=x.out;ok(x.out==='OK'&&await onBooks(I.bread)==='30','the right approval: written, the books stay at 30');
  await agree(qc);x=await nw(()=>finishOrder('lead',A,qc));ok(x.out==='OK'&&await onBooks(I.laddu)==='25','and the other one');
});

await test('CR-04',async(o,ok)=>{
  // 12 made: 6 at the counted place, 6 at another one where cake was never counted; nothing spoiled
  const p=await pot('cake',12);await sleep(20);await counted(I.cake,26);const q=await YQ(p,[O(I.cake,6),O(I.cake,6,{location_id:LAb})]),pl=await yplan(q);ok(pl.counted_before.map(z=>z.line_no).join()==='1','only the line of the counted place');
  await agree(q);let v=await finishOrder('lead',A,q);o.places=(await moves(v)).map(m=>m.slot);ok(o.places.join()==='mfg.yield_output_line:1,mfg.yield_counted:1,mfg.yield_output_line:2'&&await onBooks(I.cake)==='26'&&await onBooks(I.cake,LAb)==='6','the counted place stays, the other one gets its goods');
  // spoiled goods beside it: one approval for both reasons
  const s=await pot('cake',10);await sleep(20);await counted(I.cake,35);const qs=await YQ(s,[O(I.cake,9)],[{line_key:'W1',item_id:I.cake,qty:'1',uom_id:U.kg}]),ps=await yplan(qs);ok(ps.recipe_followed===false&&ps.needs_approval&&ps.counted_before.length===1,'spoiled and counted');
  await agree(qs);v=await finishOrder('lead',A,qs);ok(await onBooks(I.cake)==='35'&&await balance(ACC.WIP)==='0','one approval serves both');
  // nothing good came out: nothing to count
  const z=await pot('cake',10),qz=await YQ(z,[],[{line_key:'W2',item_id:I.cake,qty:'10',uom_id:U.kg}]);await sleep(20);await counted(I.cake,35);const pz=await yplan(qz);ok(pz.needs_approval&&!('counted_before' in pz),'nothing good: only the loss is agreed to');await agree(qz);await finishOrder('lead',A,qz);
  // lots: K-1 was counted, K-9 is new
  const K1=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.kheer} AND lot_code='K-1'`)[0].id,k=await pot('kheer',10);await sleep(20);await counted(I.kheer,14,K1);const qk=await YQ(k,[O(I.kheer,4,{lot_code:'K-1'}),O(I.kheer,6,{lot_code:'K-9'})]);
  await agree(qk);v=await finishOrder('lead',A,qk);const K9=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.kheer} AND lot_code='K-9'`)[0].id;o.lots=[await onBooks(I.kheer,LA,K1),await onBooks(I.kheer,LA,K9)];ok(o.lots.join()==='14,6','the counted lot stays, the new one comes in');
  // the count agreed with the books, so nobody posted a difference: the goods were not on the shelf, or were counted under it. The count still decides
  const e=await pot('toast',5);await sleep(20);const c=await counted(I.toast,20);ok(c.d.length===0,'20 on the books and 20 counted');const qe=await YQ(e,[O(I.toast,5)]);let x=await nw(()=>finishOrder('lead',A,qe));ok(x.out.startsWith(HELDY)&&still(x.changed),'a count that agreed counts too');
  // a yield of after the count comes in as always
  x=await nw(async()=>finishOrder('lead',A,await YQ(e,[O(I.toast,5)],[],{actual_at:iso()})));o.after=x.out;ok(x.out==='OK'&&await onBooks(I.toast)==='25'&&!('counted_before' in await projection(x.v)),'dated after it: nobody is asked and the goods come in');
});

await test('CR-05',async(o,ok)=>{
  const p=await pot('sweet',10);await sleep(20);const c=await tally([[await accAt(I.sweet),40]]),aq=await allowed(c),q=await YQ(p,[O(I.sweet,10)]);
  const s1=session(),s2=session();let go,first,waiting=true;const hold=new Promise(r=>{go=r;});
  try{
    let booked;const ready=new Promise(r=>{booked=r;});
    first=as('clerk',async tx=>{await tx`SELECT * FROM api.approve_count_adjustment(${S('clerk')},${A.T}::uuid,${tx.json(aq)},${key('ad')})`;booked();await hold;},s1).then(()=>'OK',e=>{booked();return fmt(e);});await ready;
    const second=refusal(()=>finishOrder('lead',A,q,key('ry'),s2)).then(r=>{waiting=false;return r;});
    await sleep(700);o.waited=waiting;ok(waiting,'the yield waits while the difference is being posted');go();o.first=await first;o.second=await second;
    ok(o.first==='OK'&&o.second.startsWith(HOLD)&&await onBooks(I.sweet)==='40'&&await job(p.wo)==='IN_PROGRESS','then the goods are counted, and the yield that did not know it is HELD');
  }finally{go();await s1.end();await s2.end();}
  await agree(q);const ik=key('ry'),v=await finishOrder('lead',A,q,ik);let x=await nw(()=>finishOrder('lead',A,q,ik));o.again=x.v?.replayed;ok(x.v?.replayed===true&&x.v.result_id===v.result_id&&still(x.changed)&&await onBooks(I.sweet)==='40','sent again: the same answer, nothing twice');
  x=await nw(()=>finishOrder('lead',A,q));o.other_key=x.out;ok(!x.out.startsWith('OK')&&still(x.changed),'another key: the order is finished already');
});

await test('CR-06',async(o,ok)=>{
  await counted(I.nuts,20);
  const C={counted:true},bad='23514:stock_counted_line_invalid',shape='23514:stock_request_invalid',off={offset_account_id:ACC.DIFF,...C},inn=['mfg.yield_output_line:1',I.nuts,'RECEIPT',BEFORE,C];
  const cases={'made goods that were not counted':[['mfg.yield_output_line:1',I.nuts,'RECEIPT',iso(),C],bad],'without the word':[['mfg.yield_output_line:1',I.nuts,'RECEIPT',BEFORE,{}],HOLD],'out without its line':[['mfg.yield_counted:1',I.nuts,'ISSUE',BEFORE,off],bad],
    'out for another line':[['mfg.yield_counted:2',I.nuts,'ISSUE',BEFORE,off],bad,[inn]],'more out than in':[['mfg.yield_counted:1',I.nuts,'ISSUE',BEFORE,{...off,qty:'2'}],bad,[inn]],'other goods out':[['mfg.yield_counted:1',I.salt,'ISSUE',BEFORE,off],bad,[inn]],
    'the way of a delivery for made goods':[['pur.receipt_counted:1',I.nuts,'ISSUE',BEFORE,off],bad,[inn]],'the way of made goods for a delivery':[['mfg.yield_counted:1',I.nuts,'ISSUE',BEFORE,off],bad,[['pur.receipt_line:1',I.nuts,'RECEIPT',BEFORE,C]]],
    'in under the name of the way out':[['mfg.yield_counted:1',I.nuts,'RECEIPT',BEFORE,C],shape],'out under the name of the line':[['mfg.yield_output_line:1',I.nuts,'ISSUE',BEFORE,off],shape],'returned materials':[['mfg.input_return:1',I.nuts,'RECEIPT',BEFORE,C],shape],
    'counted goods of a reversal with a date before the count':[['inv.reversal_counted',I.nuts,'RECEIPT',BEFORE,{offset_account_id:ACC.DIFF}],HOLD],'the word on a reversal':[['inv.reversal_counted',I.nuts,'RECEIPT',BEFORE,off],shape]};
  for(const [k,[a,want,more]] of Object.entries(cases)){const x=await engine(...a,more);o[k]=x.out;ok(x.out.startsWith(want)&&still(x.changed),k+': '+want+' | '+x.out.slice(0,90));}
  const n=await onBooks(I.nuts),x=await engine('mfg.yield_counted:1',I.nuts,'ISSUE',BEFORE,off,[inn]);o.pair=x.out;ok(x.out==='OK'&&await onBooks(I.nuts)===n,'the pair is taken and changes no quantity');
});

// ======================================================================== a delivery taken back
const RATE=async(item,price,qty,over={})=>{const q=await RQ('LA',item,price,[[qty]],over),v=await receive('head',A,q);return {q,v,ev:q.evidence_ids[0],m:(await moves(v))};};
let TEA;
// the entry of a reversal: its movements in their order
const undone=async v=>admin`SELECT m.id, m.movement_slot slot, trim_scale(m.qty)::text q, m.to_account_id IS NOT NULL inb, trim_scale(c.base_value)::text val FROM inv.movement_reversal r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE r.id=${v.result_id} ORDER BY m.created_at`;
await test('CR-07',async(o,ok)=>{
  // 50 at 50; then 10 at 560 instead of 56; then 60 are counted
  const d=TEA=await RATE(I.tea,560,10);await sleep(15);await counted(I.tea,60);const at=await moment(I.tea,d.m[0].at),g0=await balance(ACC.GRNI),d0=await diff(),was=await pool(I.tea);ok(was.q==='60'&&was.v==='8100','60 at far too much');
  const blind=await askBack(d.m[0].id,d.ev);let x=await nw(()=>blind());o.blind=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed)&&await detail(()=>blind())===at,'the request does not name the count: HELD, and the answer says its moment');
  const back=await askBack(d.m[0].id,d.ev,{counted_at:at});x=await nw(()=>back());o.back=x.out;d.back=x.v;ok(x.out==='OK','named and approved: taken back');
  const m=o.moves=await undone(x.v),s=o.pool=await pool(I.tea);ok(m.length===2&&m[0].slot==='inv.reversal_counted'&&m[0].inb&&m[0].q==='10'&&m[0].val==='500'&&m[1].slot==='reversal'&&!m[1].inb&&m[1].q==='10'&&m[1].val==='5600','the counted goods in at the average without the delivery, the delivery out at its own value');
  ok(s.q==='60'&&s.v==='3000'&&less(await balance(ACC.GRNI),g0)==='5600'&&less(await diff(),d0)==='-500','60 stay, at 50 each; nothing is owed for it any more');
  const [r]=await admin`SELECT z.reason, z.state, m.original_movement_id om, (SELECT count(*)::int FROM fin.journal j WHERE j.occurrence_id=z.occurrence_id) j, (SELECT count(*)::int FROM fin.journal j WHERE j.occurrence_id=z.occurrence_id AND j.original_journal_id IS NOT NULL) oj FROM inv.movement_reversal z JOIN inv.movement m ON m.occurrence_id=z.occurrence_id AND m.original_movement_id IS NOT NULL WHERE z.id=${x.v.result_id}`;
  o.row=r;ok(r.state==='REVERSED'&&r.om===d.m[0].id&&r.j===2&&r.oj===1,'linked to the delivery, with its journal');
  const pr=o.stored=await projection(x.v);ok(Math.abs(Number(pr.counted_at)/1000-Date.parse(at))<1,'the stored result names the count');
  // the right delivery, on its own day: as 231 has it
  const q=await RQ('LA',I.tea,56,[[10]],{actual_at:d.q.actual_at}),p=await gplan(q);ok(p.counted_before?.length===1,'entered again it was counted too');await approve('RecordReceiptEvidence',p);x=await nw(()=>receive('head',A,q));
  const e=o.right=await pool(I.tea);ok(x.out==='OK'&&e.q==='60'&&Number(e.v)>3000&&Number(e.v)<3060&&less(await balance(ACC.GRNI),g0)==='5040','60 stay; 560 are owed instead of 5600');
  ok(less(await diff(),d0)===less(560,less(e.v,2500)>=0?less(e.v,2500):0),'what is left on the count difference is only what the average moved: '+less(await diff(),d0));
});

await test('CR-08',async(o,ok)=>{
  await counted(I.salt,64);const q=await RQ('LA',I.salt,50,[[4]],{actual_at:BEFORE});await approve('RecordReceiptEvidence',await gplan(q));const v=await receive('head',A,q),m=await moves(v);ok(m.length===2&&await onBooks(I.salt)==='64','written down after the count: 64 stay');
  const at=await moment(I.salt,m[0].at),g0=await balance(ACC.GRNI);let x=await nw(await askBack(m[1].id,q.evidence_ids[0],{counted_at:at}));o.out=x.out;ok(x.out==='23514:stock_reversal_not_counted'&&still(x.changed),'the way out alone has no count to name');
  x=await nw(await askBack(m[1].id,q.evidence_ids[0]));o.out2=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed),'and stays HELD');
  x=await nw(await askBack(m[0].id,q.evidence_ids[0],{counted_at:at}));o.back=x.out;const s=o.pool=await pool(I.salt);ok(x.out==='OK'&&s.q==='64'&&s.v==='3200'&&less(await balance(ACC.GRNI),g0)==='200','the line in: taken back whole, 64 stay at 50');
});

await test('CR-09',async(o,ok)=>{
  // all of it used since: the stock bears nothing, so the value of the delivery itself
  let d=await RATE(I.rice,80,10);await sleep(15);await counted(I.rice,40);await use([L(I.rice,40)]);let at=await moment(I.rice,d.m[0].at),d0=await diff(),x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:at})),m=await undone(x.v),s=o.empty=await pool(I.rice);
  ok(x.out==='OK'&&m[0].val==='800'&&m[1].val==='800'&&s.q==='0'&&s.v==='0'&&less(await diff(),d0)==='-800','an empty shelf stays empty; the price lands on the count difference');
  // three left of forty: fewer than the delivery
  d=await RATE(I.ghee,50,10);await sleep(15);await counted(I.ghee,20);await use([L(I.ghee,17)]);at=await moment(I.ghee,d.m[0].at);x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:at}));s=o.few=await pool(I.ghee);ok(x.out==='OK'&&s.q==='3'&&s.v==='150','three are left, and stay at their value');
  // more are left than were delivered, but they are worth less than the delivery
  d=await RATE(I.curd,560,10);await sleep(15);await counted(I.curd,30);await use([L(I.curd,15)]);const was=await pool(I.curd);at=await moment(I.curd,d.m[0].at);x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:at}));s=o.worth=await pool(I.curd);ok(was.q==='15'&&Number(was.v)<5600&&x.out==='OK'&&s.q==='15'&&s.v===was.v,'the stock does not bear it: it keeps its value');
  // everything on the shelf is this delivery
  d=await RATE(I.rice,70,10);await sleep(15);await counted(I.rice,10);at=await moment(I.rice,d.m[0].at);x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:at}));s=o.only=await pool(I.rice);ok(x.out==='OK'&&s.q==='10'&&s.v==='700','the only goods there: they stay, at the value they have');
  // a value that does not come out even: 8 places, half up
  d=await RATE(I.flour,33.33,3);await sleep(15);await use([L(I.flour,7)]);await sleep(5);await counted(I.flour,40);const w0=await pool(I.flour);at=await moment(I.flour,d.m[0].at);x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:at}));m=await undone(x.v);
  const all=(await admin`SELECT trim_scale(round((${w0.v}::numeric-99.99)*3/(${w0.q}::numeric-3),8))::text v`)[0].v,cut=(await admin`SELECT trim_scale(trunc((${w0.v}::numeric-99.99)*3/(${w0.q}::numeric-3),8))::text v`)[0].v;o.even=[m[0].val,all,cut];ok(all!==cut&&x.out==='OK'&&m[0].val===all&&(await pool(I.flour)).q===w0.q,'half up at 8 places');
});

await test('CR-10',async(o,ok)=>{
  const d=await RATE(I.oil,50,5);let x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:iso()}));o.none=x.out;ok(x.out==='23514:stock_reversal_not_counted'&&still(x.changed),'not counted: a request that names a count is wrong');
  const early=await askBack(d.m[0].id,d.ev);await sleep(15);await counted(I.oil,25);const at=await moment(I.oil,d.m[0].at);
  x=await nw(()=>early());o.early=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed),'approved before the count: HELD, and the approval is not spent');
  for(const [k,bad] of Object.entries({text:'yesterday',day:at.slice(0,10),number:5,nothing:null,no_zone:at.slice(0,-1)})){const f=await askBack(d.m[0].id,d.ev,{counted_at:bad});x=await nw(()=>f());o[k]=x.out;ok(x.out==='23514:reverse_stock_movement_request_invalid'&&still(x.changed),'not a moment: '+k);}
  x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:new Date(Date.parse(at)+1).toISOString()}));o.wrong=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed),'another moment than that of the count');
  const f=await askBack(d.m[0].id,d.ev,{counted_at:at}),two=await askBack(d.m[0].id,d.ev,{counted_at:at,reason:'synthetic: asked twice'}),other=await refusal(()=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json({...early.q,counted_at:at})},${key('rev')})`));
  o.smuggled=other;ok(other!=='OK'&&await onBooks(I.oil)==='25','a count that the approval did not name: refused');
  // a later count changes nothing: the first count that saw the goods is the one
  await counted(I.oil,24);ok(await moment(I.oil,d.m[0].at)===at,'still the first count');
  const ik=key('rev'),v=await f(ik);x=await nw(()=>f(ik));o.again=x.v?.replayed;ok(x.v?.replayed===true&&x.v.result_id===v.result_id&&still(x.changed)&&await onBooks(I.oil)==='24','sent again: the same answer');
  x=await nw(()=>two());o.twice=x.out;ok(x.out==='23505:stock_movement_already_reversed'&&still(x.changed),'once only');
  x=await nw(await askBack((await undone(v))[1].id,d.ev,{counted_at:at}));o.of_reversal=x.out;ok(x.out==='23514:stock_reversal_of_reversal'&&still(x.changed),'not a reversal of a reversal');
  x=await nw(await askBack((await undone(v))[0].id,d.ev));o.of_counted=x.out;ok(x.out==='23514:stock_reversal_of_reversal'&&still(x.changed),'nor the counted goods of one');
});

await test('CR-11',async(o,ok)=>{
  const q=await IQ([L(I.paint,2)]),v=await issue('head',A,q),[m]=await moves(v);await sleep(15);await counted(I.paint,17);let x=await nw(await askBack(m.id,q.evidence_id));o.issue=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed),'an issue of before the count');
  x=await nw(await askBack(m.id,q.evidence_id,{counted_at:await moment(I.paint,m.at)}));o.issue_named=x.out;ok(x.out==='23514:stock_reversal_not_counted'&&still(x.changed),'also when it names the count: this is for deliveries');
  // the supplier's bill is matched with it: it goes back through a return, not through this
  const d=await RATE(I.salt,50,5),[l]=await admin`SELECT rl.id, rl.po_line_id FROM pur.receipt_line rl WHERE rl.parent_id=${d.v.result_id}`;await as('clerk',tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json({po_id:d.q.po_id,supplier_id:SUP,invoice_number:'INV-CR-1',invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[d.v.result_id],
    invoice_lines:[{po_line_id:l.po_line_id,qty:'5',unit_price:'50',tax_amount:'0',receipt_allocations:[{receipt_line_id:l.id,quantity:'5',uom_id:U.kg}]}]})},${key('inv')})`);
  await sleep(15);await counted(I.salt,69);x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:await moment(I.salt,d.m[0].at)}));o.billed=x.out;ok(x.out.startsWith('55000:HELD: INVOICED_RECEIPT_REVERSAL_HELD')&&still(x.changed)&&await onBooks(I.salt)==='69','a delivery that is billed');
  const uq={yield_id:P1.v.result_id,reason:'synthetic: wrong yield',evidence_id:await sheet('YIELD')},[{p}]=await admin`SELECT api._reverse_yield_plan(${A.T}::uuid,api._reverse_yield_request(${admin.json(uq)}::jsonb)) AS p`;
  const id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseYield','400','XTS',${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;await vote('rev1',A,id);
  x=await nw(()=>undoYield('baker',A,uq));o.yield=x.out;ok(!x.out.startsWith('OK')&&still(x.changed)&&await onBooks(I.sweet)==='40','a yield of before the count is not taken back: '+x.out.slice(0,60));
  x=await nw(()=>undoYield('lead',A,uq));o.yield_lead=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed),'also by somebody who may');
  // the engine by itself: a line goes back only beside exactly its own counted goods, in the same entry
  const e=await RATE(I.sugar,50,4);await sleep(15);await counted(I.sugar,Number(await onBooks(I.sugar)));const made=(await moves(P1.v))[0],n=await onBooks(I.sugar);
  const engineBack=(orig,slot,item,qty)=>nw(async()=>{const id=uuid();await admin.begin(async tx=>{await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement_reversal',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    if(slot)await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,${slot},${POL}::uuid,clock_timestamp(),${tx.json({direction:'RECEIPT',entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:item,qty:String(qty),uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.DIFF,method_version_ref:MREF,value:'200'})}::jsonb,NULL::uuid)`;
    await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,'reversal',${POL}::uuid,clock_timestamp(),NULL,${orig}::uuid)`;});});
  for(const [k,c] of Object.entries({alone:[e.m[0].id],'beside fewer':[e.m[0].id,'inv.reversal_counted',I.sugar,3],'beside more':[e.m[0].id,'inv.reversal_counted',I.sugar,5],'beside other goods':[e.m[0].id,'inv.reversal_counted',I.oil,4],'beside goods by another name':[e.m[0].id,'inv.reversal_other',I.sugar,4],
    'a line of made goods':[made.id,'inv.reversal_counted',I.sweet,10],'an issue':[m.id,'inv.reversal_counted',I.paint,2]})){const y=await engineBack(...c);o['engine: '+k]=y.out;ok(y.out.startsWith(HOLD)&&still(y.changed),'the engine, '+k+': HELD | '+y.out.slice(0,60));}
  x=await engineBack(e.m[0].id,'inv.reversal_counted',I.sugar,4);o['engine: right']=x.out;ok(x.out==='OK'&&await onBooks(I.sugar)===n,'the engine, beside its own counted goods: taken, no quantity changes');
});

await test('CR-12',async(o,ok)=>{
  // a lot
  let q=await RQ('LA',I.milk,20,[[4,'M-1',day(30)],[3,'M-2']]),v=await receive('head',A,q),m=await moves(v);await sleep(15);await counted(I.milk,14,M1);let at=await moment(I.milk,m[0].at,M1),x=await nw(await askBack(m[0].id,q.evidence_ids[0],{counted_at:at}));o.lot=x.out;
  ok(x.out==='OK'&&await onBooks(I.milk,LA,M1)==='14'&&await onBooks(I.milk,LA,M2)==='13','the counted lot stays');x=await nw(await askBack(m[1].id,q.evidence_ids[0]));o.lot2=x.out;ok(x.out==='OK'&&await onBooks(I.milk,LA,M2)==='10','the lot that was not counted goes back as always');
  // two at once: one of them
  let d=await RATE(I.sugar,50,3);await sleep(15);await counted(I.sugar,Number(await onBooks(I.sugar)));at=await moment(I.sugar,d.m[0].at);const f=await askBack(d.m[0].id,d.ev,{counted_at:at}),g=await askBack(d.m[0].id,d.ev,{counted_at:at,reason:'synthetic: the other one'}),s1=session(),s2=session(),n=await onBooks(I.sugar);
  try{const r=await Promise.all([refusal(()=>f(key('rev'),s1)),refusal(()=>g(key('rev'),s2))]);o.race=r.sort();ok(r.filter(z=>z==='OK').length===1&&r.some(z=>z==='23505:stock_movement_already_reversed')&&await onBooks(I.sugar)===n,'two at once: one');}finally{await s1.end();await s2.end();}
  // beside goods that are leaving (the engine alone, so that only the lock of the stock is held): it waits, and the counted goods are worth what the stock is worth after that
  d=await RATE(I.curd,900,5);await sleep(15);await counted(I.curd,40);at=await moment(I.curd,d.m[0].at);const h=await askBack(d.m[0].id,d.ev,{counted_at:at}),s5=session(),s6=session();{let go,first,waiting=true;const hold=new Promise(r=>{go=r;});
  try{
    let gone;const ready=new Promise(r=>{gone=r;});first=s5.begin(async tx=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
      await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,'line:1',${POL}::uuid,clock_timestamp(),${tx.json({direction:'ISSUE',entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.curd,qty:'20',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.COGS,method_version_ref:MREF})}::jsonb,NULL::uuid)`;gone();await hold;}).then(()=>'OK',e=>{gone();return fmt(e);});await ready;
    const second=h(key('rev'),s6).then(v=>{waiting=false;return v;});await sleep(700);ok(waiting,'the reversal waits while goods are leaving');go();o.left=await first;const m2=await undone(await second),b=await pool(I.curd),want=(await admin`SELECT trim_scale(round(${b.v}::numeric*5/${b.q}::numeric,8))::text v`)[0].v;
    o.worth=[b,m2[0].val,want];ok(o.left==='OK'&&b.q==='20'&&Math.abs(Number(m2[0].val)-Number(want))<0.0001,'the average of the stock that is left | '+JSON.stringify(o.worth));
  }finally{go();await s5.end();await s6.end();}}
  // beside a count that is being settled: it waits, and then the approval does not know the count
  d=await RATE(I.nuts,50,5);const plain=await askBack(d.m[0].id,d.ev);await sleep(15);const c=await tally([[await accAt(I.nuts),26]]),aq=await allowed(c),s3=session(),s4=session();let go,first,waiting=true;const hold=new Promise(r=>{go=r;});
  try{
    let booked;const ready=new Promise(r=>{booked=r;});first=as('clerk',async tx=>{await tx`SELECT * FROM api.approve_count_adjustment(${S('clerk')},${A.T}::uuid,${tx.json(aq)},${key('ad')})`;booked();await hold;},s3).then(()=>'OK',e=>{booked();return fmt(e);});await ready;
    const second=refusal(()=>plain(key('rev'),s4)).then(r=>{waiting=false;return r;});await sleep(700);ok(waiting,'the reversal waits while the difference is being posted');go();o.first=await first;o.second=await second;
    ok(o.first==='OK'&&o.second.startsWith(HOLD)&&await onBooks(I.nuts)==='26','then the goods are counted, and the reversal that did not know it is HELD');
  }finally{go();await s3.end();await s4.end();}
  // the item is set aside in this business: a correction stays possible
  d=await RATE(I.paint,50,3);await sleep(15);await counted(I.paint,20);at=await moment(I.paint,d.m[0].at);const [r]=await admin`SELECT max(revision)::int r FROM mdm.business_item_profile WHERE business_id=${BA.id} AND item_id=${I.paint}`;
  await setProfile('setter',A.T,{business_id:BA.id,item_id:I.paint,expected_revision:r.r,effective_from:iso(300),state:'SUSPENDED'}).then(()=>{o.aside='set';},e=>{o.aside=fmt(e);});await sleep(400);x=await nw(await askBack(d.m[0].id,d.ev,{counted_at:at}));o.aside_back=x.out;ok(o.aside==='set'&&x.out==='OK'&&await onBooks(I.paint)==='20','an item that is set aside: taken back all the same | '+o.aside);
});

await test('CR-13',async(o,ok)=>{
  const at=await moment(I.tea,TEA.m[0].at),x=await nw(()=>as('other',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('other')},${B.T}::uuid,${tx.json({movement_id:TEA.m[0].id,reason:'synthetic',evidence_id:TEA.ev,review_id:uuid(),counted_at:at})},${key('rev')})`));o.stranger=x.out;ok(x.out.startsWith('42501:')&&still(x.changed),'another tenant learns nothing');
  const [j]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE d<>c)::int bad FROM (SELECT sum(debit_base) d, sum(credit_base) c FROM fin.journal_line GROUP BY journal_id) z`;o.journals=j;ok(j.n>60&&j.bad===0,'every journal balances');
  const [i]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.tenant_id=${A.T}`;o.stock=i.v;ok(i.v===await balance(ACC.INV),'the stock account is the value of the stock');
  const [p]=await admin`SELECT count(*) FILTER (WHERE m.movement_slot LIKE 'mfg.yield_counted:%')::int y, count(*) FILTER (WHERE m.movement_slot='inv.reversal_counted')::int r,
      count(*) FILTER (WHERE m.movement_slot LIKE 'mfg.yield_counted:%' AND NOT EXISTS (SELECT FROM inv.movement i WHERE i.occurrence_id=m.occurrence_id AND i.to_account_id=m.from_account_id AND i.qty=m.qty AND i.movement_slot='mfg.yield_output_line:'||split_part(m.movement_slot,':',2)))::int lone_y,
      count(*) FILTER (WHERE m.movement_slot='inv.reversal_counted' AND NOT EXISTS (SELECT FROM inv.movement i WHERE i.occurrence_id=m.occurrence_id AND i.from_account_id=m.to_account_id AND i.qty=m.qty AND i.original_movement_id IS NOT NULL))::int lone_r FROM inv.movement m`;
  o.pairs=p;ok(p.y>=7&&p.r>=9&&p.lone_y===0&&p.lone_r===0,'every way out has its line in, every counted goods their delivery out: '+JSON.stringify(p));
  const neg=await admin`SELECT a.id FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) GROUP BY a.id HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<0`;ok(neg.length===0,'no shelf is below nothing');
});

notRun('CR-14','Not built: a yield of before a settled count is not taken back (C-323), because a second yield may not be dated before that; an issue, waste, an opening, a transfer or a transformation of before a count is not taken back; no page of its own (the page that asks for a yield works as it is; a delivery needs the moment of the count in the request: C10-CONNECT, C10-SCREENS).',['the member counted_at in the console operation request_stock_reversal (C10-CONNECT)','the button for a delivery taken back after a count (C10-SCREENS)']);

await finish('b04_cr_postgres');
