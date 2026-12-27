// B04 engine, card C-205 ReturnSupplierGoods (Center K-220, migration 256): goods go back to a supplier, receipt key b04_sr_postgres.
// Center K-220, H-20.3, H-21.5, H-21.34; BP_Command_Fields C-205. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole
// chain (tests/postgres.py B04 loop, key sr).
//   SR-01  structure: the replaced functions keep signature, owner and ACL; the two tables are written by the definer only; the registry.
//   SR-02  a part of a delivery goes back before the bill: the books, the paper, and the rest is billed; not more than the rest.
//   SR-03  goods that were billed go back: the debt to the supplier stays, the answer says what the supplier owes.
//   SR-04  the price: that of the delivery while the stock bears it; if not, the difference goes to the cost of goods, both ways.
//   SR-05  the quantity: units, never more than received, never more than lies there; the last piece clears the line to the end.
//   SR-06  another person's approval of exactly this return.
//   SR-07  a lot; an item set aside; the paper: kind, site, once, its number once.
//   SR-08  a return written wrong is taken back, with its difference; the delivery only after that.
//   SR-09  goods bought at the market; a delivery that a count had seen.
//   SR-10  a repeated request; two at once: two returns, a return and a bill, a return and the reversal of the delivery.
//   SR-11  the engine takes a price for goods that leave only here; the page that asks for the approval.
//   SR-12  another workspace, another company; the books of everything above.
//   SR-13  NOT_RUN: what this card leaves, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, time zone, valuation method) are direct synthetic rows;
// engine cases call the private engine as the administrator, disclosed.
// Usage: node tests/b04-eng-supplier-return-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04sr',['buyer','head','clerk','setter','other']);
const {admin,w,P,S,key,as,test,notRun,setup,finish}=H;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const nw=async f=>{let v;const x=await H.nw(async()=>(v=await f()));return {...x,v};};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement','inv.movement_reversal','pur.supplier_return','pur.supplier_return_line','fin.open_item'];
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','head','clerk','setter'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','RecordDirectPurchase','IssueStock','ApproveCountAdjustment'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
const A=worlds.a,B=worlds.b,POL=worlds.extra.IssueStock.policyVersionId;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad'),giveBack=call('return_supplier_goods','sr');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04sr-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04sr-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04sr-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'sr-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-sr-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
for(const s of [SA,SA2,SB2,SX])for(const a of BASE)await grantAt(A,'head',a,s.scope);for(const a of BASE)await grantAt(B,'other',a,SB.scope);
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


await H.normalMode();

// ---------------------------------------------------------------- items, profiles, accounts, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','rice','ghee','oil','tea','salt','sugar','milk','curd','paint','nuts','eggs','honey','spice'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
const LOT={tracking_mode:'LOT'};
for(const k of Object.keys(I))await profile(BA,I[k],k==='milk'?LOT:{});
await profile(BB,IB,{},'other',B.T,UB);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const acc=async(X,E)=>({INV:await account(X.T,E.E,'1300'),GRNI:await account(X.T,E.E,'2100','LIABILITY'),COGS:await account(X.T,E.E,'5100','EXPENSE'),WASTE:await account(X.T,E.E,'5200','EXPENSE'),DIFF:await account(X.T,E.E,'5300','EXPENSE')});
const ACC=await acc(A,EA),ACCX=await acc(A,EA2),ACCB=await acc(B,EB);
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
for(const [who,X,E,a] of [['setter',A,EA,ACC],['setter',A,EA2,ACCX],['other',B,EB,ACCB]])for(const [r,k] of [['INVENTORY','INV'],['GOODS_RECEIVED_NOT_INVOICED','GRNI'],['COST_OF_GOODS','COGS'],['STOCK_WASTE','WASTE'],['STOCK_COUNT_DIFFERENCE','DIFF']])await role(who,X,E,r,a[k]);
const method=async(X,version,schema='c10.stock-valuation-method.r1',from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},${schema},${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
const MREF=await method(A,'ApproveOpening/1');await method(B,'ApproveOpening/1');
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
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'sr-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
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
const balance=async a=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${a}`)[0].b;
const pool=async(item,site=SA)=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0))::text q, trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0))::text v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location l ON l.id=a.location_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE a.item_id=${item} AND l.site_id=${site.id}`)[0];
const projection=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const moves=async v=>admin`SELECT m.id, m.movement_slot slot, trim_scale(m.qty)::text q, m.to_account_id IS NOT NULL inb, m.occurred_at at, trim_scale(c.base_value)::text val FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE r.id=${v.command_receipt_id} ORDER BY m.created_at`;
// the lines of all journals of one entry: account, side, amount
const ledger=async v=>(await admin`SELECT x.account_id a, trim_scale(x.debit_base)::text d, trim_scale(x.credit_base)::text c FROM ops.command_receipt r JOIN fin.journal j ON j.occurrence_id=r.occurrence_id JOIN fin.journal_line x ON x.journal_id=j.id WHERE r.id=${v.command_receipt_id} ORDER BY j.created_at, j.id, x.line_no`)
  .map(x=>(Object.entries(ACC).find(([,id])=>id===x.a)?.[0]??'?')+(x.d!=='0'?' D '+x.d:' C '+x.c)).sort();
const still=c=>!Object.keys(c).some(t=>WRITES.includes(t)),less=(a,b)=>String(Math.round((Number(a)-Number(b))*1e8)/1e8);
const detail=async f=>{try{await f();return 'OK';}catch(e){return [e.detail??null,e.hint??null];}};

ACC.AP=await account(A.T,EA.E,'2000','LIABILITY');await role('setter',A,EA,'SUPPLIER_PAYABLE',ACC.AP);
for(const a of ['ReturnSupplierGoods','ReverseStockMovement'])await A.grant('clerk',a);await A.grant('head','ReturnSupplierGoods');await A.grant('head','RecordDirectPurchase');await grantAt(A,'clerk','MatchSupplierInvoice',EA.L);await grantAt(A,'head','RecordCount',SA.scope);
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
await profile(BX,I.flour);await sleep(400);
// one delivery on an order of its own: {v, id, po, pol, lines:[receipt line], ev}
const bring=async(item,qty,price,{at='LA',lines,uom=U.kg}={})=>{const p=PL[at],o=await order((lines??[[item,qty,price]]).map(l=>[l[0],l[1],l[2],uom]),{E:p.E}),n=await note(o.id,p);
  const v=await receive(p.who,p.X,{po_id:o.id,actual_at:iso(-200),evidence_ids:[n],receipt_lines:(lines??[[item,qty,price]]).map((l,i)=>({po_line_id:o.l[i],qty_received:String(l[1]),uom_id:uom,location_id:l[4]??LOC[at],condition:'ACCEPTED',...(l[3]?{lot_code:l[3]}:{})}))});
  await sleep(5);return {v,id:v.result_id,po:o.id,pol:o.l,ev:n,lines:(await admin`SELECT id FROM pur.receipt_line WHERE parent_id=${v.result_id} ORDER BY line_no`).map(x=>x.id)};};
const back=(line,qty,over={})=>({original_line_id:line,qty:String(qty),uom_id:U.kg,condition:'DAMAGED',disposition:'RETURN_TO_SUPPLIER',...over});
const RT=async(d,lines,{at='LA',...over}={})=>({receipt_id:d.id,return_lines:lines,reason:'synthetic: the goods were not good',evidence_id:await sheet('SUPPLIER_RETURN',PL[at]),...over});
const rplan=q=>admin`SELECT api._supplier_return_plan(${A.T}::uuid,api._supplier_return_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const agree=async(q,{who='clerk',by=['rev1','rev2'],amount}={})=>{const p=await rplan(q),id=one(await as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${A.T}::uuid,${A.R}::uuid,'ReturnSupplierGoods',${amount??p.amount},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of by){const x=await refusal(()=>vote(r,A,id));if(x!=='OK'&&r===by[0])throw new Error('vote: '+x);}return id;};
const send=async(d,lines,over)=>{const q=await RT(d,lines,over);await agree(q);return giveBack('clerk',A,q);};
const bill=(d,qtys,price,no,conn)=>as('clerk',tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json({po_id:d.po,supplier_id:SUP,invoice_number:no??'INV-SR-'+(++nn),invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[d.id],
  invoice_lines:qtys.map((q,i)=>({po_line_id:d.pol[i],qty:String(q),unit_price:String([price].flat()[i]??price),tax_amount:'0',receipt_allocations:[{receipt_line_id:d.lines[i],quantity:String(q),uom_id:U.kg}]}))})},${key('inv')})`.then(one),conn);
const askBack=async(m,ev,more={})=>{const pl={movement_id:m,reason:'synthetic: written wrongly',evidence_id:ev,...more},ask=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.policy_version_id,s.default_route_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${ask.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${ask.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  const q={...pl,review_id:d.review_id};return (ik=key('rev'),conn=w)=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);};
const HELDA='55000:HELD: SUPPLIER_RETURN_APPROVAL_HELD: ';

// ======================================================================== structure
await test('SR-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, p.provolatile vol, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') wr, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd, has_function_privilege('c10_definer',p.oid,'EXECUTE') df,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const [sig,def,vol,wr] of [['api.return_supplier_goods(text,uuid,jsonb,text)',true,'v',true],['api._supplier_return_plan(uuid,jsonb,timestamptz)',true,'v',false],['api._supplier_return_request(jsonb)',false,'i',false],['api._supplier_returned(uuid,uuid)',false,'s',false],
    ['api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)',true,'v',false],['api.reverse_stock_movement(text,uuid,jsonb,text)',true,'v',true],['api._post_supplier_invoice_match(uuid,uuid,uuid,timestamptz,jsonb,jsonb)',true,'v',false]]){const f=o[sig]=await fn(sig);
    ok(f.def===def&&(!def||f.owner==='c10_definer')&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.wr===wr&&!f.rd&&f.df&&!f.pub&&f.vol===vol,sig+': '+(wr?'the writer only':'private'));}
  for(const t of ['pur.supplier_return','pur.supplier_return_line']){const [r]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd, has_table_privilege('c10_app_writer',c.oid,'INSERT') app,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.conname LIKE '%unadmitted') held FROM pg_class c WHERE c.oid=${t}::regclass`;o[t]=r;ok(r.rls&&r.ins&&!r.upd&&!r.app&&r.held===0,t+': the definer writes and never changes');}
  const [g]=await admin`SELECT g.state, g.subject_kind k, (SELECT count(*)::int FROM iam.grantable_action_history z WHERE z.action_key=g.action_key) h, (SELECT work_class FROM sas.action_work_class z WHERE z.action_key=g.action_key) wc FROM iam.grantable_action g WHERE g.action_key='ReturnSupplierGoods'`;
  o.registry=g;ok(g.state==='SUPPORTED'&&g.k==='MONETARY'&&g.h===1&&g.wc==='MANDATORY','the right is open, on the standard path');
  const x=o.direct=await refusal(()=>admin`INSERT INTO pur.supplier_return_line (id,tenant_id,return_id,receipt_line_id,qty,unit_id,line_no,movement_ref,base_qty,base_uom_id,value) VALUES (${uuid()},${A.T},${uuid()},${uuid()},1,${U.kg},1,${uuid()},1,${U.kg},1)`);ok(x.startsWith('55000:HELD: pur.supplier_return_line'),'nobody writes a line beside the command');
  const q={receipt_id:uuid(),return_lines:[back(uuid(),1)],reason:'x',evidence_id:uuid()},bad=async c=>refusal(()=>giveBack('clerk',A,c));o.shape={};
  for(const [n,c] of Object.entries({member:{...q,x:1},noline:{...q,return_lines:[]},blank:{...q,reason:'  '},zero:{...q,return_lines:[back(uuid(),0)]},number:{...q,return_lines:[{...back(uuid(),1),qty:1}]},word:{...q,return_lines:[back(uuid(),1,{condition:'FINE'})]},disposition:{...q,return_lines:[back(uuid(),1,{disposition:'KEEP'})]},line:{...q,return_lines:[null]},text:'x'}))ok((o.shape[n]=await bad(c))==='23514:return_supplier_goods_request_invalid','refused as a request: '+n);
  const same=uuid();o.twice=await bad({...q,return_lines:[back(same,1),back(same,2)]});ok(o.twice==='23514:supplier_return_line_repeated','one line of the delivery once in a return');
  o.serial=await bad({...q,return_lines:[back(uuid(),1,{serial_refs:[uuid()]})]});ok(o.serial.startsWith('55000:HELD: SUPPLIER_RETURN_SERIAL_HELD'),'serial numbers stay HELD');
  o.unknown=await bad(q);ok(o.unknown==='23503:supplier_return_receipt_unknown','an unknown delivery');
});

// ======================================================================== before the bill
await test('SR-02',async(o,ok)=>{
  // 50 of flour at 60 come; 20 are wet and go back; the supplier bills the other 30
  const d=await bring(I.flour,50,60),g0=await balance(ACC.GRNI),i0=await balance(ACC.INV),q=await RT(d,[back(d.lines[0],20)]),p=o.paper=await rplan(q);
  ok(p.total==='1200'&&p.amount==='1200'&&p.supplier_owes==='0'&&p.state==='PARTIAL'&&p.lines[0].base_qty==='20'&&p.lines[0].received==='50'&&p.lines[0].returned_before==='0','the paper: 20 of 50, 1200, the supplier owes nothing');
  await agree(q);const x=await nw(()=>giveBack('clerk',A,q)),v=x.v;o.out=x.out;ok(x.out==='OK'&&x.changed['pur.supplier_return']===1&&x.changed['pur.supplier_return_line']===1&&x.changed['inv.movement']===1&&x.changed['fin.journal']===1&&x.changed['aud.audit_record']>=1&&!x.changed['fin.open_item'],'one return, one line, one movement, one journal: '+JSON.stringify(x.changed));
  const l=o.ledger=await ledger(v);ok(l.join()==='GRNI D 1200,INV C 1200'&&less(await balance(ACC.GRNI),g0)==='1200'&&less(await balance(ACC.INV),i0)==='-1200'&&await onBooks(I.flour)==='30','against what is owed for the delivery, out of the stock');
  const [r]=await admin`SELECT z.state, z.reason, z.sheet_no, y.condition c, trim_scale(x.qty)::text q, trim_scale(x.value)::text v, x.conversion_version_ref cv, x.difference_journal_id dj FROM pur.supplier_return z JOIN pur.supplier_return_line x ON x.return_id=z.id CROSS JOIN LATERAL jsonb_to_recordset(z.return_lines) y(condition text) WHERE z.id=${v.result_id}`;
  o.row=r;ok(r.state==='PARTIAL'&&r.c==='DAMAGED'&&r.q==='20'&&r.v==='1200'&&r.cv===null&&r.dj===null,'what is kept: the condition, the reason, the quantity and the price');
  const pr=await projection(v);ok(pr.supplier_return_id===v.result_id&&pr.state==='PARTIAL'&&pr.supplier_owes==='0'&&pr.total==='1200'&&pr.evidence_ids[0]===q.evidence_id&&pr.movement_ids.length===1,'the answer says it all');
  // the bill
  let y=await nw(()=>bill(d,[50],60));o.whole=y.out;ok(y.out==='23514:supplier_invoice_receipt_returned'&&still(y.changed),'a bill for all 50 is refused');
  y=await nw(()=>bill(d,[31],60));ok(y.out==='23514:supplier_invoice_receipt_returned','and one for 31');
  y=await nw(()=>bill(d,[10],60));o.ten=y.out;ok(y.out==='OK','10 of the 30 are billed');y=await nw(()=>bill(d,[21],60));ok(y.out==='23514:supplier_invoice_receipt_returned','then 21 are too many');
  y=await nw(()=>bill(d,[20],60));o.rest=y.out;ok(y.out==='OK'&&await balance(ACC.GRNI)===less(g0,-3000),'the other 20 are billed, and nothing of this delivery is left open');
  // after the bills the rest can still go back, and is owed
  const p2=await rplan(await RT(d,[back(d.lines[0],30)]));ok(p2.state==='RETURNED'&&p2.supplier_owes==='1800','what is left can go back; the supplier would owe 1800');
});

await test('SR-03',async(o,ok)=>{
  // two lines, billed as a whole; a part of both goes back
  const d=await bring(null,null,null,{lines:[[I.rice,40,50],[I.ghee,10,900]]});await bill(d,[40,10],[50,900]);const ap=await balance(ACC.AP),g0=await balance(ACC.GRNI),[oi]=await admin`SELECT count(*)::int n, sum(original_amount)::text a FROM fin.open_item`;
  const v=await send(d,[back(d.lines[0],15,{condition:'SPOILED'}),back(d.lines[1],2,{condition:'WRONG_GOODS'})]),p=o.answer=await projection(v),[oi2]=await admin`SELECT count(*)::int n, sum(original_amount)::text a FROM fin.open_item`;
  ok(p.total==='2550'&&p.supplier_owes==='2550'&&p.state==='PARTIAL'&&p.movement_ids.length===2&&p.journal_ids.length===2,'the supplier owes 750 and 1800');
  ok(await balance(ACC.AP)===ap&&oi.n===oi2.n&&oi.a===oi2.a&&less(await balance(ACC.GRNI),g0)==='2550','the debt to the supplier and the open bills stay; 2550 wait for the credit note');
  // partly billed: first what was never billed goes back, then what was
  const e=await bring(I.rice,10,50);await bill(e,[6],50);const a=await projection(await send(e,[back(e.lines[0],3)])),b=await projection(await send(e,[back(e.lines[0],3)])),c=await projection(await send(e,[back(e.lines[0],4)]));o.partly=[a,b,c].map(z=>[z.supplier_owes,z.state]);
  ok(JSON.stringify(o.partly)===JSON.stringify([['0','PARTIAL'],['100','PARTIAL'],['200','RETURNED']]),'6 of 10 billed: 3 back owe nothing, 3 more owe 2 of them, the last 4 all');
  const y=await nw(()=>bill(e,[1],50));ok(y.out==='23514:supplier_invoice_receipt_returned','nothing is left to bill');
});

// ======================================================================== the price
await test('SR-04',async(o,ok)=>{
  // the stock bears it: 10 at 50 and 10 at 70, the first go back at 50 and the others stay worth 70 each
  const a=await bring(I.oil,10,50),b=await bring(I.oil,10,70);let v=await send(a,[back(a.lines[0],10)]);o.bears=await ledger(v);ok(o.bears.join()==='GRNI D 500,INV C 500'&&JSON.stringify(await pool(I.oil))==='{"q":"10","v":"700"}','the other ten keep their own price');
  // it does not: 10 at 50 are used up at the average, the rest is worth 60 each, and the dear ones go back at 70
  const c=await bring(I.oil,10,50);await use([L(I.oil,10)]);o.left=await pool(I.oil);const g0=await balance(ACC.COGS);v=await send(b,[back(b.lines[0],10)]);o.dear=await ledger(v);
  ok(JSON.stringify(o.left)==='{"q":"10","v":"600"}'&&o.dear.join()==='COGS C 100,GRNI D 100,GRNI D 600,INV C 600'&&less(await balance(ACC.COGS),g0)==='-100'&&(await pool(I.oil)).v==='0','the supplier owes 700, the shelf held 600: the goods used before had cost 100 less');
  const [r]=await admin`SELECT trim_scale(value)::text v, difference_journal_id IS NOT NULL dj FROM pur.supplier_return_line WHERE return_id=${v.result_id}`;ok(r.v==='700'&&r.dj,'the return knows its difference');
  // the other way: the cheap ones go back when the shelf is worth more
  const e=await bring(I.tea,10,50);await bring(I.tea,10,70);await use([L(I.tea,10)]);v=await send(e,[back(e.lines[0],10)]);o.cheap=await ledger(v);ok(o.cheap.join()==='COGS D 100,GRNI C 100,GRNI D 600,INV C 600','the goods used before had cost 100 more');
  // a part, more dear than all that lies there: at the average, and what stays is not worth nothing
  const f=await bring(I.salt,10,10);const h=await bring(I.salt,10,100);await use([L(I.salt,14)]);o.part0=await pool(I.salt);v=await send(h,[back(h.lines[0],5)]);o.part=await ledger(v);
  ok(o.part0.v==='330'&&o.part.join()==='COGS C 225,GRNI D 225,GRNI D 275,INV C 275'&&JSON.stringify(await pool(I.salt))==='{"q":"1","v":"55"}','5 at 100 out of a shelf of 330: 275 leave it, 225 are the difference');void c;void f;
  // a part that is worth exactly all that lies there: what stays would be worth nothing, so the average again
  await bring(I.nuts,10,10);const n1=await bring(I.nuts,10,100);await use([L(I.nuts,14)]);const n0=await pool(I.nuts);v=await send(n1,[back(n1.lines[0],'3.3')]);o.exact=await ledger(v);ok(n0.v==='330'&&o.exact.join()==='COGS C 148.5,GRNI D 148.5,GRNI D 181.5,INV C 181.5'&&JSON.stringify(await pool(I.nuts))==='{"q":"2.7","v":"148.5"}','3.3 at 100 out of a shelf of 330: the 2.7 that stay keep their 55 | '+o.exact);
  const [roleRow]=await admin`SELECT count(*)::int n FROM fin.account_role_assignment WHERE tenant_id=${A.T} AND role_key='COST_OF_GOODS' AND entity_id=${EA.E}`;ok(roleRow.n===1,'no new account role was needed');
});

await test('SR-05',async(o,ok)=>{
  // units: the delivery in kg, the return in g
  const d=await bring(I.sugar,20,50);let v=await send(d,[back(d.lines[0],1500,{uom_id:U.g})]);const [r]=await admin`SELECT trim_scale(qty)::text q, trim_scale(base_qty)::text b, conversion_version_ref IS NOT NULL cv, trim_scale(value)::text v FROM pur.supplier_return_line WHERE return_id=${v.result_id}`;
  o.unit=r;ok(r.q==='1500'&&r.b==='1.5'&&r.cv&&r.v==='75','1500 g are 1.5 kg, 75');
  let q=await RT(d,[back(d.lines[0],'0.0001')]);o.precision=await refusal(()=>giveBack('clerk',A,q));ok(o.precision==='23514:stock_qty_precision','finer than the unit');
  // never more than what is left of the line
  q=await RT(d,[back(d.lines[0],'18.501')]);let x=await nw(()=>giveBack('clerk',A,q));o.over=[x.out,...await detail(()=>giveBack('clerk',A,q))];ok(x.out==='23514:supplier_return_over_received'&&still(x.changed)&&o.over[1]===d.lines[0]&&o.over[2]==='18.5','18.501 of the 18.5 that are left: refused, and the answer says how much');
  // never more than lies there, although the line would allow it; goods at another place do not count
  await use([L(I.sugar,10)]);q=await RT(d,[back(d.lines[0],10)]);await agree(q);x=await nw(()=>giveBack('clerk',A,q));o.used=x.out;ok(x.out==='23514:stock_negative_not_allowed'&&still(x.changed),'8.5 are left on the shelf: 10 cannot go back');
  const e=await bring(I.sugar,20,50,{at:'LAb'});q=await RT(d,[back(d.lines[0],10)]);await agree(q);x=await nw(()=>giveBack('clerk',A,q));o.elsewhere=x.out;ok(x.out==='23514:stock_negative_not_allowed','20 more in the other room of the shop do not help');
  v=await send(e,[back(e.lines[0],20)],{});ok(await onBooks(I.sugar,LAb)==='0'&&(await projection(v)).state==='RETURNED','they go back from their own place');
  // a value that does not come out even: ten grams at 0.333333, one by one, and the last clears the line
  const t=await bring(I.spice,'0.01','0.333333'),w0=await balance(ACC.GRNI),vals=[];for(const n of [1,1,8]){const z=await send(t,[back(t.lines[0],n,{uom_id:U.g})]);vals.push((await projection(z)).total);}
  o.pieces=vals;ok(vals.join()==='0.00033333,0.00033334,0.00266666'&&less(await balance(ACC.GRNI),w0)==='0.00333333'&&(await pool(I.spice)).v==='0','three pieces are together exactly the delivery');
  const lots=await bring(null,null,null,{lines:[[I.nuts,5,20],[I.nuts,5,20]]}),z=await send(lots,[back(lots.lines[1],5)]);ok((await projection(z)).state==='PARTIAL'&&(await projection(await send(lots,[back(lots.lines[0],5)]))).state==='RETURNED','two lines of one item are two lines');
  o.unknown=await refusal(async()=>giveBack('clerk',A,await RT(d,[back(e.lines[0],1)])));ok(o.unknown==='23503:supplier_return_line_unknown','a line of another delivery');
});

// ======================================================================== another person
await test('SR-06',async(o,ok)=>{
  const d=await bring(I.curd,30,40),q=await RT(d,[back(d.lines[0],10)]);let x=await nw(()=>giveBack('clerk',A,q));o.alone=x.out;ok(x.out.startsWith(HELDA)&&x.out.includes('400')&&still(x.changed),'without an approval: HELD, and the amount is said');
  const dg=(await rplan(q)).effect_digest,id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReturnSupplierGoods','400','XTS',${dg},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  o.self=await refusal(()=>vote('clerk',A,id));ok(o.self!=='OK','the one who asks does not approve: '+o.self);x=await nw(()=>giveBack('clerk',A,q));ok(x.out.startsWith(HELDA),'asked is not approved');
  for(const r of ['rev1','rev2'])await value(()=>vote(r,A,id));
  for(const [n,c] of Object.entries({quantity:{...q,return_lines:[back(d.lines[0],11)]},condition:{...q,return_lines:[back(d.lines[0],10,{condition:'GOOD'})]},reason:{...q,reason:'another reason'},paper:{...q,evidence_id:await sheet('SUPPLIER_RETURN')}})){x=await nw(()=>giveBack('clerk',A,c));ok(x.out.startsWith(HELDA)&&still(x.changed),'it does not cover another '+n);}
  x=await nw(()=>giveBack('rev1',A,q));ok(x.out.startsWith('42501:'),'nobody without the right');
  x=await nw(()=>giveBack('clerk',A,q));o.done=x.out;ok(x.out==='OK','it covers exactly this return');
  const [e]=await admin`SELECT z.amount::text a, z.mandatory_review m, z.approval_request_id r FROM pol.effect_enforcement z WHERE z.id=${(await projection(x.v)).enforcement_id}`;ok(Number(e.a)===400&&e.m&&e.r===id,'and is written down with it');
  // a bill between the approval and the return changes what the supplier owes, not what was approved
  const q2=await RT(d,[back(d.lines[0],20)]);await agree(q2);await bill(d,[5],40);x=await nw(()=>giveBack('clerk',A,q2));o.billed_since=[x.out,(await projection(x.v)).supplier_owes];ok(o.billed_since.join()==='OK,200','a bill in between: the approval holds, the answer says 200');
});

// ======================================================================== lots, papers
await test('SR-07',async(o,ok)=>{
  const d=await bring(null,null,null,{lines:[[I.milk,10,20,'M-1'],[I.milk,10,20,'M-2']]}),[M1,M2]=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} ORDER BY lot_code`).map(z=>z.id);
  o.nolot=await refusal(async()=>giveBack('clerk',A,await RT(d,[back(d.lines[0],1)])));o.wrong=await refusal(async()=>giveBack('clerk',A,await RT(d,[back(d.lines[0],1,{lot_id:M2})])));ok(o.nolot==='23514:stock_lot_required'&&o.wrong==='23514:supplier_return_lot_mismatch','the lot of that line, named');
  const v=await send(d,[back(d.lines[0],4,{lot_id:M1})]),[r]=await admin`SELECT lot_id l FROM pur.supplier_return_line WHERE return_id=${v.result_id}`;ok(r.l===M1&&await onBooks(I.milk,LA,M1)==='6'&&await onBooks(I.milk,LA,M2)==='10','4 of the first lot leave, the other stays');
  const f=await bring(I.paint,10,30);o.none=await refusal(async()=>giveBack('clerk',A,await RT(f,[back(f.lines[0],1,{lot_id:M1})])));ok(o.none==='23514:stock_lot_not_tracked','a lot where none is kept');
  // the paper
  o.kind=await refusal(async()=>giveBack('clerk',A,await RT(f,[back(f.lines[0],1)],{evidence_id:await sheet('WASTE')})));o.site=await refusal(async()=>giveBack('clerk',A,await RT(f,[back(f.lines[0],1)],{evidence_id:await sheet('SUPPLIER_RETURN',PL.LA2)})));o.paper=await refusal(async()=>giveBack('clerk',A,await RT(f,[back(f.lines[0],1)],{evidence_id:f.ev})));
  ok(o.kind==='23514:stock_sheet_of_another_kind'&&o.site==='23503:stock_location_unknown'&&o.paper==='23503:stock_sheet_unknown','a paper of another kind, of another shop, no stock sheet: '+[o.kind,o.site,o.paper]);
  const q=await RT(f,[back(f.lines[0],1)]);await agree(q);const first=await giveBack('clerk',A,q),q2={...q,return_lines:[back(f.lines[0],2)]};await agree(q2);let x=await nw(()=>giveBack('clerk',A,q2));o.again=x.out;ok(x.out==='23505:stock_sheet_already_used'&&still(x.changed),'one paper, one return');
  const no=(await rplan(q2)).sheet_no,twin=await paper(A,SA,'head','STOCK_SHEET','STOCK_SHEET','stock_sheet','e5-r1',{schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC another paper (NOT OPERATIONAL)',sheet_no:no,sheet_kind:'SUPPLIER_RETURN'}),q3=await RT(f,[back(f.lines[0],2)],{evidence_id:twin});await agree(q3);
  x=await nw(()=>giveBack('clerk',A,q3));o.number=x.out;ok(x.out==='23505:stock_sheet_no_already_recorded','its number once, while that return stands');const m=await moves(first);await (await askBack(m[0].id,q.evidence_id))();x=await nw(()=>giveBack('clerk',A,q3));o.number2=x.out;ok(x.out==='OK','and again when it was taken back');
  // an item set aside in this business may still go back
  const [pv]=await admin`SELECT max(revision)::int r FROM mdm.business_item_profile WHERE business_id=${BA.id} AND item_id=${I.paint}`;await setProfile('setter',A.T,{business_id:BA.id,item_id:I.paint,expected_revision:pv.r,effective_from:iso(300),state:'SUSPENDED'}).then(()=>{o.aside='set';},e=>{o.aside=fmt(e);});await sleep(400);
  o.use=await refusal(()=>use([L(I.paint,1)]));x=await nw(()=>send(f,[back(f.lines[0],3)]));o.aside_back=x.out;ok(o.aside==='set'&&o.use!=='OK'&&x.out==='OK','an item that is set aside cannot be used, and can still go back | '+[o.aside,o.use]);
});

// ======================================================================== taken back
await test('SR-08',async(o,ok)=>{
  const d=await bring(I.ghee,10,900),q=await RT(d,[back(d.lines[0],4)]);await agree(q);const v=await giveBack('clerk',A,q),[m]=await moves(v),[dm]=await moves(d.v),b0=await pool(I.ghee);
  // the delivery stays while a return of it stands
  const whole=await askBack(dm.id,d.ev);let x=await nw(()=>whole());o.delivery=x.out;ok(x.out.startsWith('55000:HELD: RETURNED_RECEIPT_REVERSAL_HELD')&&still(x.changed),'the delivery is not reversed while goods of it are back at the supplier');
  x=await nw(await askBack(m.id,q.evidence_id));o.undone=x.out;const b1=await pool(I.ghee);ok(x.out==='OK'&&less(b1.q,b0.q)==='4'&&less(b1.v,b0.v)==='3600'&&x.changed['fin.journal']===1,'the return is taken back: 4 again, at 3600');
  const p=await rplan(await RT(d,[back(d.lines[0],10)]));ok(p.lines[0].returned_before==='0'&&p.total==='9000','and the whole line can go back again');
  x=await nw(()=>whole());o.then=x.out;ok(x.out==='OK','then the delivery itself is reversed');o.gone=await refusal(async()=>giveBack('clerk',A,await RT(d,[back(d.lines[0],1)])));ok(o.gone==='23514:supplier_return_line_reversed','and nothing of it can go back any more');
  // with a difference: both journals go back
  const a=await bring(I.honey,10,50),b=await bring(I.honey,10,70);await use([L(I.honey,10)]);const k0=[await balance(ACC.COGS),await balance(ACC.GRNI),await balance(ACC.INV)],qb=await RT(b,[back(b.lines[0],10)]);await agree(qb);const vb=await giveBack('clerk',A,qb),[mb]=await moves(vb);
  ok((await pool(I.honey)).q==='0'&&less(await balance(ACC.GRNI),k0[1])==='700','10 at 70 back out of a shelf of 600');x=await nw(await askBack(mb.id,qb.evidence_id));o.both=[x.out,x.changed];const k1=[await balance(ACC.COGS),await balance(ACC.GRNI),await balance(ACC.INV)];
  ok(x.out==='OK'&&x.changed['fin.journal']===2&&k0.join()===k1.join()&&JSON.stringify(await pool(I.honey))==='{"q":"10","v":"600"}','taken back: every account stands where it stood | '+JSON.stringify([k0,k1]));void a;
  // a bill after a return that was taken back counts the goods again
  const e=await bring(I.ghee,5,900),qe=await RT(e,[back(e.lines[0],5)]);await agree(qe);const ve=await giveBack('clerk',A,qe),[me]=await moves(ve);x=await nw(()=>bill(e,[5],900));ok(x.out==='23514:supplier_invoice_receipt_returned','all of it went back: no bill');await (await askBack(me.id,qe.evidence_id))();x=await nw(()=>bill(e,[5],900));o.bill=x.out;ok(x.out==='OK','taken back: the bill is taken');
});

await test('SR-09',async(o,ok)=>{
  // bought at the market
  const slip=await paper(A,SA,'head','GOODS_RECEIPT_NOTE','GOODS_RECEIPT','goods_receipt','c25-r1',{schema:'k138.direct-purchase-note.synthetic.r1',label:'SYNTHETIC market slip (NOT OPERATIONAL)',note_no:'M-'+(++nn),supplier_id:SUP,total:'600'}),
    dq={supplier_id:SUP,evidence_id:slip,bought_at:iso(-200),lines:[{line_key:'D1',item_id:I.eggs,uom_id:U.kg,qty:'12',unit_price:'50',location_id:LA}]},[{p}]=await admin`SELECT api._direct_purchase_plan(${A.T}::uuid,api._direct_purchase_request(${admin.json(dq)}::jsonb),clock_timestamp()) AS p`;
  const id=one(await as('head',tx=>tx`SELECT * FROM api.request_effect_approval(${S('head')},${A.T}::uuid,${A.R}::uuid,'RecordDirectPurchase',${p.total},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;for(const r of ['rev1','rev2'])await vote(r,A,id);
  const dv=await as('head',tx=>tx`SELECT * FROM api.record_direct_purchase(${S('head')},${A.T}::uuid,${tx.json(dq)},${key('dp')})`.then(one)),m={id:dv.receipt_id,lines:(await admin`SELECT id FROM pur.receipt_line WHERE parent_id=${dv.receipt_id}`).map(z=>z.id)};
  const v=await send(m,[back(m.lines[0],2,{condition:'SPOILED'})]);o.market=await ledger(v);ok(o.market.join()==='GRNI D 100,INV C 100'&&await onBooks(I.eggs)==='10','two rotten ones go back to the market');
  // a delivery that was written down after a settled count had seen its goods (231): the goods lie there, so they can go back
  const o1=await order([[I.eggs,5,50]]),n1=await note(o1.id),when=iso(-1);await sleep(20);const cs=await sheet('COUNT'),c=await count('head',A,{location_id:LA,snapshot_at:iso(-3),observations:[{account_id:await accAt(I.eggs),observed_qty:'15',uom_id:U.kg}],evidence_ids:[cs]});
  const ds=(await admin`SELECT d.id FROM inv.count_discrepancy d JOIN inv.count_observation z ON z.id=d.observation_id WHERE z.parent_id=${c.result_id}`).map(z=>z.id),aq={count_id:c.result_id,discrepancy_ids:ds,review_id:uuid(),reason:'synthetic: counted twice'},[{p:cp}]=await admin`SELECT api._count_adjustment_plan(${A.T}::uuid,api._count_adjustment_request(${admin.json(aq)}::jsonb)) AS p`;
  const cid=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ApproveCountAdjustment','99999','XTS',${cp.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;let dec;for(const r of ['rev1','rev2'])dec=one(await vote(r,A,cid));await adjust('clerk',A,{...aq,review_id:dec.decision_id});
  const rq={po_id:o1.id,actual_at:when,evidence_ids:[n1],receipt_lines:[{po_line_id:o1.l[0],qty_received:'5',uom_id:U.kg,location_id:LA,condition:'ACCEPTED'}]},[{p:rp}]=await admin`SELECT api._goods_receipt_plan(${A.T}::uuid,api._goods_receipt_request(${admin.json(rq)}::jsonb),clock_timestamp()) AS p`;ok(rp.counted_before?.length===1,'the count had seen them');
  const rid=one(await as('head',tx=>tx`SELECT * FROM api.request_effect_approval(${S('head')},${A.T}::uuid,${A.R}::uuid,'RecordReceiptEvidence',${rp.total},${rp.currency},${rp.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;for(const r of ['rev1','rev2'])await vote(r,A,rid);
  const rv=await receive('head',A,rq),late={id:rv.result_id,lines:(await admin`SELECT id FROM pur.receipt_line WHERE parent_id=${rv.result_id}`).map(z=>z.id)};ok(await onBooks(I.eggs)==='15','15 on the shelf, as counted');
  const w2=await send(late,[back(late.lines[0],5)]);o.late=await projection(w2);ok(o.late.state==='RETURNED'&&o.late.total==='250'&&await onBooks(I.eggs)==='10','they go back today: 10 stay');
});

// ======================================================================== again, and at the same time
await test('SR-10',async(o,ok)=>{
  const d=await bring(I.rice,20,50),q=await RT(d,[back(d.lines[0],5)]);await agree(q);const ik=key('sr'),v=await giveBack('clerk',A,q,ik),x=await nw(()=>giveBack('clerk',A,q,ik));ok(x.v?.replayed===true&&x.v.result_id===v.result_id&&x.v.audit_seq===v.audit_seq&&still(x.changed),'a repeated request changes nothing and answers the same');
  o.other=await refusal(()=>giveBack('clerk',A,{...q,reason:'something else'},ik));o.who=await refusal(()=>giveBack('head',A,q,ik));ok(o.other==='23505:idempotency_key_reused_with_different_payload'&&o.who==='23505:idempotency_key_reused_by_another_actor','the key is of one request and one person');
  // two returns of the same goods: one
  const race=async(f,g)=>{const s1=session(),s2=session();try{return (await Promise.all([refusal(()=>f(s1)),refusal(()=>g(s2))]));}finally{await s1.end();await s2.end();}};
  const a=await RT(d,[back(d.lines[0],10)]),b=await RT(d,[back(d.lines[0],10)]);await agree(a);await agree(b);let r=o.two=await race(s=>giveBack('clerk',A,a,key('sr'),s),s=>giveBack('clerk',A,b,key('sr'),s));ok(r.filter(z=>z==='OK').length===1&&r.some(z=>z==='23514:supplier_return_over_received'),'10 and 10 of the 15 that are left: one | '+r);
  // a return and a bill of the same goods: never both beyond what was received
  for(let i=0;i<4;i++){const e=await bring(I.rice,10,50),z=await RT(e,[back(e.lines[0],6)]);await agree(z);r=await race(s=>giveBack('clerk',A,z,key('sr'),s),s=>bill(e,[10],50,'INV-RACE-'+i,s));(o.bill??=[]).push(r.join('|'));
    const [k]=await admin`SELECT trim_scale(coalesce(sum(a.base_qty),0))::text b FROM pur.invoice_receipt_allocation a WHERE a.receipt_line_id=${e.lines[0]}`,owes=(await admin`SELECT result_projection->>'supplier_owes' w FROM ops.command_receipt c JOIN pur.supplier_return s ON s.occurrence_id=c.occurrence_id WHERE s.receipt_id=${e.id}`)[0]?.w;
    ok(r[0]==='OK'&&(r[1]==='OK'?owes==='300'&&k.b==='10':r[1]==='23514:supplier_invoice_receipt_returned'&&owes==='0'&&k.b==='0'),'the return knows the bill, or the bill the return: '+r.join(' | ')+' owes '+owes);}
  // the other order of each pair, held open so that the return really comes second: it waits, and then it knows
  const second=async(first,q)=>{const s1=session(),s2=session();let go,waiting=true;const hold=new Promise(z=>{go=z;});try{let there;const ready=new Promise(z=>{there=z;});
    const one1=s1.begin(async tx=>{await first({begin:f=>f(tx)});there();await hold;}).then(()=>'OK',e=>{there();return fmt(e);});await ready;
    const two2=giveBack('clerk',A,q,key('sr'),s2).then(z=>({v:z,out:'OK'}),z=>({out:fmt(z)})).then(z=>{waiting=false;return z;});await sleep(700);const waited=waiting;go();return {first:await one1,waited,...await two2};}finally{go();await s1.end();await s2.end();}};
  {const e=await bring(I.rice,10,50),z=await RT(e,[back(e.lines[0],6)]);await agree(z);const c=await second(s=>bill(e,[10],50,'INV-FIRST',s),z);o.after_bill=[c.first,c.waited,c.out];ok(c.first==='OK'&&c.waited&&c.out==='OK'&&(await projection(c.v)).supplier_owes==='300','the bill first: the return waits, and says that 300 are owed | '+o.after_bill);}
  {const e=await bring(I.rice,10,50),z=await RT(e,[back(e.lines[0],6)]);await agree(z);const whole=await askBack((await moves(e.v))[0].id,e.ev),c=await second(s=>whole(key('rev'),s),z);o.after_reversal=[c.first,c.waited,c.out];ok(c.first==='OK'&&c.waited&&c.out==='23514:supplier_return_line_reversed','the reversal first: the return waits, and finds nothing | '+o.after_reversal);}
  // a return and the reversal of the whole delivery at once: one of them, never a deadlock
  for(let i=0;i<4;i++){const e=await bring(I.rice,10,50),z=await RT(e,[back(e.lines[0],6)]);await agree(z);const whole=await askBack((await moves(e.v))[0].id,e.ev);r=await race(s=>giveBack('clerk',A,z,key('sr'),s),s=>whole(key('rev'),s));(o.reversal??=[]).push(r.join('|'));
    ok(r.filter(c=>c==='OK').length===1&&!r.some(c=>c.startsWith('40P01'))&&(r[0]==='23514:supplier_return_line_reversed'||r[1].startsWith('55000:HELD: RETURNED_RECEIPT_REVERSAL_HELD')||r[1].startsWith('55P03:')),'one of them: '+r.join(' | '));}
  // a reversal beside anything else that touches the same goods or the same delivery: nobody waits for the other in a circle
  o.beside=[];for(let i=0;i<6;i++){const e=await bring(I.rice,10,50),whole=await askBack((await moves(e.v))[0].id,e.ev),iq=await IQ([L(I.rice,1)]);
    r=await race(s=>i%2?bill(e,[10],50,'INV-BESIDE-'+i,s):issue('head',A,iq,key('is'),s),s=>whole(key('rev'),s));o.beside.push(r.join('|'));ok(!r.some(c=>c.startsWith('40P01'))&&r.some(c=>c==='OK'),(i%2?'a bill':'goods used')+' beside a reversal: '+r.join(' | '));}
  // two lines of one delivery: one goes back to the supplier while the other is reversed
  for(let i=0;i<4;i++){const e=await bring(null,null,null,{lines:[[I.rice,10,50],[I.tea,10,50]]}),z=await RT(e,[back(e.lines[0],6)]);await agree(z);const other=await askBack((await moves(e.v)).find(c=>c.slot==='pur.receipt_line:2').id,e.ev);
    r=await race(s=>giveBack('clerk',A,z,key('sr'),s),s=>other(key('rev'),s));o.beside.push(r.join('|'));ok(r[0]==='OK'&&(r[1]==='OK'||r[1].startsWith('55P03:')),'two lines of one delivery: '+r.join(' | '));}
});

await test('SR-11',async(o,ok)=>{
  const engine=(slot,direction,over={})=>nw(async()=>{const id=uuid();await admin.begin(async tx=>{await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,${slot},${POL}::uuid,now(),${tx.json({direction,entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.flour,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.GRNI,method_version_ref:MREF,...over})}::jsonb,NULL::uuid)`;});});
  await bring(I.flour,20,60);
  for(const [n,s,dir,x] of [['a price for goods used','line:1','ISSUE',{value:'50'}],['a price for waste','inv.disposition','ISSUE',{value:'50'}],['goods back without their price','pur.supplier_return_line:1','ISSUE',{}],['a price of nothing','pur.supplier_return_line:1','ISSUE',{value:'0'}],['a price that is no number','pur.supplier_return_line:1','ISSUE',{value:'x'}],['a price as a number','pur.supplier_return_line:1','ISSUE',{value:5}],['goods in without a price','line:1','RECEIPT',{}]]){const z=await engine(s,dir,x);o[n]=z.out;ok(z.out==='23514:stock_request_invalid'&&still(z.changed),n+': refused');}
  // the page that asks, as the one who has the right
  const d=await bring(I.flour,10,60),q=await RT(d,[back(d.lines[0],3)]),ask=(who,r=q,s=A.R)=>as(who,tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S(who)},${A.T}::uuid,${s}::uuid,'ReturnSupplierGoods',${tx.json(r)}::jsonb)`.then(one)),b=o.basis=await ask('clerk'),p=await rplan(q);
  ok(b.amount==='180'&&b.currency==='XTS'&&b.effect_digest===p.effect_digest&&b.request.receipt_id===q.receipt_id&&b.request.evidence_id===q.evidence_id&&b.request.return_lines.length===1&&b.request.return_lines[0].qty==='3','the page gets the amount, the currency and what is approved');o.stranger=await refusal(()=>ask('buyer'));ok(o.stranger.startsWith('42501:'),'only with the right');
});

await test('SR-12',async(o,ok)=>{
  const d=await bring(I.flour,10,60),q=await RT(d,[back(d.lines[0],1)]);await B.grant('other','ReturnSupplierGoods');let x=await nw(()=>giveBack('other',B,q));o.tenant=x.out;ok(x.out==='23503:supplier_return_receipt_unknown'&&still(x.changed),'another workspace sees no such delivery');
  x=await nw(()=>giveBack('clerk',B,q));ok(x.out.startsWith('42501:'),'and this person has no right there');
  // another company of the same workspace, with accounts of its own
  const e=await bring(I.flour,10,60,{at:'LX'});{const v=await send(e,[back(e.lines[0],4)],{at:'LX'}),l=await admin`SELECT DISTINCT x.account_id a FROM ops.command_receipt r JOIN fin.journal j ON j.occurrence_id=r.occurrence_id JOIN fin.journal_line x ON x.journal_id=j.id WHERE r.id=${v.command_receipt_id}`;ok(l.map(z=>z.a).sort().join()===[ACCX.INV,ACCX.GRNI].sort().join(),'its own accounts');}
  const [j]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE d<>c)::int bad FROM (SELECT sum(debit_base) d, sum(credit_base) c FROM fin.journal_line GROUP BY journal_id) z`;o.journals=j;ok(j.n>60&&j.bad===0,'every journal balances');
  const [i]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) WHERE m.tenant_id=${A.T} AND a.title_entity_id=${EA.E}`;o.stock=i.v;ok(i.v===await balance(ACC.INV),'the stock account is the value of the stock');
  // what is owed for deliveries: received, less billed, less returned, line by line, is what the account says
  const [g]=await admin`SELECT trim_scale(sum(c.base_value) - coalesce((SELECT sum(l.value) FROM pur.supplier_return_line l JOIN inv.movement z ON z.id=l.movement_ref JOIN inv.stock_account a ON a.id=z.from_account_id WHERE a.title_entity_id=${EA.E} AND NOT EXISTS (SELECT FROM inv.movement r WHERE r.original_movement_id=z.id)),0)
      - coalesce((SELECT sum(x.credit_base) FROM fin.journal_line x WHERE x.account_id=${ACC.AP}),0))::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=m.to_account_id WHERE a.title_entity_id=${EA.E} AND m.movement_slot LIKE 'pur.receipt_line:%' AND NOT EXISTS (SELECT FROM inv.movement r WHERE r.original_movement_id=m.id)`;
  o.open=[g.v,await balance(ACC.GRNI)];ok(less(0,g.v)===o.open[1],'the open side of the deliveries is received less billed less returned | '+o.open);
  const [t]=await admin`SELECT count(*)::int n FROM pur.supplier_return_line l JOIN inv.movement m ON m.id=l.movement_ref WHERE m.movement_slot<>'pur.supplier_return_line:'||l.line_no OR m.qty<>l.base_qty OR m.from_account_id IS NULL`;ok(t.n===0,'every line has its movement');
  const neg=await admin`SELECT a.id FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) GROUP BY a.id HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<0`;ok(neg.length===0,'no shelf is below nothing');
});

notRun('SR-13','Not built: the credit note of the supplier (C-298), so what the supplier owes is told and stays open on the books; a bill for goods that went back, together with its credit note; serial numbers; goods the supplier sends again; no console operation and no page.',['the card of C-298 RecognizeSupplierCreditNote with its own ruling','the console operation, the list of what can go back and the billable quantity (C10-CONNECT)','the page (C10-SCREENS)']);

await finish('b04_sr_postgres');
