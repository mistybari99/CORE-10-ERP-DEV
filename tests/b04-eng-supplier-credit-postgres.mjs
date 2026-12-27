// B04 engine, card C-298 RecognizeSupplierCreditNote (Center K-221, migration 257): a supplier's credit note for goods that went back, receipt key b04_cn_postgres.
// Center K-221, K-220, H-20.3, H-21.5, H-21.34; BP_Command_Fields C-298; governance/B04.json synthetic_completion_plan S7. Real PostgreSQL, SYNTHETIC data only,
// a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key cn).
//   CN-01  structure: the replaced functions keep signature, owner and ACL; the two tables are written by the definer only; the registry.
//   CN-02  the supplier's paper: its kind, its place, what it must say.
//   CN-03  goods that were billed went back: the credit note takes the bill down, and the account of the delivery is where it was.
//   CN-04  a bill that was paid: the rest is owed by the supplier and pays a later bill (C-202); who may not approve that.
//   CN-05  the quantity: parts, units, the last piece closes the line; never more than went back, was billed, or was billed on this bill.
//   CN-06  the amount, the currency, tax, no bill: what is HELD.
//   CN-07  the paper against the request; the dates; the number once, and one that resembles another.
//   CN-08  another person's approval of exactly this credit note.
//   CN-09  what is not taken back: the return (C-210), what the credit note took off the bill (C-263).
//   CN-10  a repeated request; two at once: two credit notes, one and a payment, one and the reversal of the return.
//   CN-11  the second line in the database: entries on an open item that do not belong to a credit note.
//   CN-12  another workspace, another company, another supplier; the page that asks for the approval; the books of everything above.
//   CN-13  NOT_RUN: what this card leaves, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, time zone, valuation method) are direct synthetic rows; CN-11 writes as the administrator, disclosed.
// Usage: node tests/b04-eng-supplier-credit-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04cn',['buyer','head','clerk','setter','payer','payer2','third','other']);
const {admin,w,P,S,key,as,test,notRun,setup,finish}=H;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const nw=async f=>{let v;const x=await H.nw(async()=>(v=await f()));return {...x,v};};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement','inv.movement_reversal','pur.supplier_return','pur.supplier_return_line','fin.open_item'];
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','head','clerk','setter','payer','payer2','third'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','RecordDirectPurchase','IssueStock','ApproveCountAdjustment','RecognizeSupplierCreditNote','RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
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
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04cn-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04cn-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04cn-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'cn-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-cn-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'cn-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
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
const bill=(d,qtys,price,no,conn,who='clerk')=>as(who,tx=>tx`SELECT * FROM api.match_supplier_invoice(${S(who)},${A.T}::uuid,${tx.json({po_id:d.po,supplier_id:SUP,invoice_number:no??'INV-CN-'+(++nn),invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[d.id],
  invoice_lines:qtys.map((q,i)=>({po_line_id:d.pol[i],qty:String(q),unit_price:String([price].flat()[i]??price),tax_amount:'0',receipt_allocations:[{receipt_line_id:d.lines[i],quantity:String(q),uom_id:U.kg}]}))})},${key('inv')})`.then(one),conn);
const askBack=async(m,ev,more={})=>{const pl={movement_id:m,reason:'synthetic: written wrongly',evidence_id:ev,...more},ask=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.policy_version_id,s.default_route_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${ask.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${ask.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  const q={...pl,review_id:d.review_id};return (ik=key('rev'),conn=w)=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);};

// ---------------------------------------------------------------- money: the advance account, a bank account, a payment (C-261), its use (C-202)
const ACT='RecognizeSupplierCreditNote',PAY='RecordManualBankTender',USE='AllocateOpenItem',BACK='ReverseTenderAllocation',NOAP='C1E01:enforcement_held:APPROVAL_INVALID',SAME='23514:payment_same_person';
ACC.ADV=await account(A.T,EA.E,'1500');await role('setter',A,EA,'SUPPLIER_ADVANCE',ACC.ADV);ACC.BANK=await account(A.T,EA.E,'1010');
for(const a of [ACT,PAY,USE,BACK]){for(const k of ['payer','payer2'])await A.grant(k,a);for(const k of ['payer','payer2'])await grantAt(A,k,a,EA.L);await A.grant('clerk',a);}
await grantAt(A,'payer',ACT,EA2.L);await grantAt(A,'clerk',ACT,EA.L);
for(const k of ['payer','payer2','rev2'])for(const a of ['OpenEvidenceIntent','RegisterBankPaymentEvidence']){await grantAt(A,k,a,EA.L);await grantAt(A,k,a,EA2.L);}
for(const a of [ACT]){await B.grant('other',a);await grantAt(B,'other',a,EB.L);}
for(const k of ['rev2','third'])await A.grant(k,ACT);await A.grant('third','ReviewAction');await A.grant('setter','RegisterBankAccount');await grantAt(A,'setter','RegisterBankAccount',EA.L);
await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'RegisterBankAccount'::text,'NONMONETARY'::text)`);
const reviewed=async(who,action,q)=>{const ask=await as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${A.R}::uuid,${action}::text,${tx.json(q)}::jsonb,'synthetic'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const r of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.policy_version_id,s.default_route_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${ask.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(r,tx=>tx`SELECT * FROM api.review_action(${S(r)},${A.T}::uuid,${ask.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  return {...q,review_id:d.review_id};};
const bq=await reviewed('setter','RegisterBankAccount',{entity_id:EA.E,account_alias:'bank-cn',currency:'XTS',masked_reference:'**** 0001',ledger_account_id:ACC.BANK});
const BANK=(await as('setter',tx=>tx`SELECT * FROM api.register_bank_account(${S('setter')},${A.T}::uuid,${tx.json(bq)},${key('ba')})`.then(one))).result_id;
const ENT=(e=EA,X=A)=>({X,s:{scope:e.L}});
const approve=async(who,action,p,{by=['rev1','rev2'],amount}={})=>{const id=one(await as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${A.T}::uuid,${A.R}::uuid,${action},${amount??p.approval_amount??p.amount},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of by){const x=await refusal(()=>vote(r,A,id));if(x!=='OK'&&r===by[0])throw new Error('vote: '+x);}return id;};
const pay=async(pairs,{who='payer',by,conn=w,wait}={})=>{await sleep(80);const t={bank_account_id:BANK,party_id:SUP,amount:String(pairs.reduce((n,[,a])=>n+Number(a),0)),currency:'XTS',direction:'OUTFLOW',actual_at:iso(-50),external_ref:'TXN-'+(++nn)};
  const ev=await paper(A,{scope:EA.L},who,'BANK_PAYMENT_ADVICE','BANK_PAYMENT','bank_payment','c261-r1',{schema:'c261.bank-payment-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:t.bank_account_id,external_ref:t.external_ref,amount:t.amount,currency:t.currency,actual_at:t.actual_at});
  const q={...t,evidence_id:ev,allocations:pairs.map(([open_item_id,a])=>({open_item_id,amount:String(a)}))},[{p}]=await admin`SELECT api._manual_bank_tender_plan(${A.T}::uuid,api._manual_bank_tender_request(${admin.json(q)}::jsonb)) p`;await approve(who,PAY,p,{by});
  const go=c=>as(who,tx=>tx`SELECT * FROM api.record_manual_bank_tender(${S(who)},${A.T}::uuid,${tx.json(q)},${key('pay')})`.then(one),c);return wait?go:projection(await go(conn));};
const position=(id,X=A)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._open_item_position(${X.T}::uuid,${id}::uuid) r`)[0].r;});
const owes=async id=>(await position(id)).outstanding;
const useQ=(open_item_id,credit,amount,over={})=>({open_item_id,supplier_credit_id:credit,amount:String(amount),currency:'XTS',...over});
const usePlan=async q=>(await admin`SELECT api._advance_use_plan(${A.T}::uuid,api._open_item_allocation_request(${admin.json(q)}::jsonb)) p`)[0].p;
const useIt=(who,q,ik=key('use'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.allocate_open_item(${S(who)},${A.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);

// ---------------------------------------------------------------- the credit note
const credit=call('recognize_supplier_credit_note','cn'),CREDITS=['pur.supplier_credit_note','pur.supplier_credit_line','fin.open_item_allocation'];
const quiet=c=>still(c)&&!Object.keys(c).some(t=>CREDITS.includes(t));
const facts=(over={})=>({schema:'c298.supplier-credit-note.synthetic.r1',label:'SYNTHETIC credit note of a supplier (NOT OPERATIONAL)',supplier_id:SUP,supplier_credit_number:'CN-X-'+(++nn),amount:'200',currency:'XTS',actual_at:iso(-10),...over});
const cnPaper=(body,{who='payer',E=EA,X=A}={})=>paper(X,{scope:E.L},who,'SUPPLIER_CREDIT_NOTE','SUPPLIER_CREDIT','supplier_credit','c298-r1',body);
// a delivery that was billed whole and of which some went back: the bill's id and open item, the return's lines
const returned=async(v)=>({rid:v.result_id,rl:(await admin`SELECT id FROM pur.supplier_return_line WHERE return_id=${v.result_id} ORDER BY line_no`).map(x=>x.id)});
const billed=async v=>{const p=await projection(v);return {inv:v.result_id,item:p.open_item_ids[0],il:(await admin`SELECT id FROM pur.invoice_match_line WHERE parent_id=${v.result_id} ORDER BY line_no`).map(x=>x.id)};};
const sent=async(item,qty,price,n,o)=>{const d=await bring(item,qty,price,o),b=await billed(await bill(d,[qty],price)),v=await send(d,[back(d.lines[0],n)]);return {d,...b,...await returned(v),v};};
// r: what went back; lines: [index of the returned line, quantity, bill line]; over: the request; doc: the paper, when it says something else
const CQ=async(r,amount,lines,{doc={},who='payer',E=EA,...over}={})=>{const f=facts({amount:String(amount),...(over.supplier_credit_number?{supplier_credit_number:over.supplier_credit_number}:{}),...doc});
  return {supplier_return_id:r.rid,original_supplier_document_id:r.inv,supplier_credit_number:f.supplier_credit_number,currency:'XTS',amount:String(amount),actual_at:f.actual_at,evidence_id:over.evidence_id??await cnPaper(f,{who,E}),basis_kind:'INVOICE',
    credit_lines:lines.map(([i,q,l])=>({return_line_id:r.rl[i],qty:String(q),...(l?{original_invoice_line_id:l}:{})})),...over};};
const cplan=q=>admin`SELECT api._supplier_credit_plan(${A.T}::uuid,api._supplier_credit_request(${admin.json(q)}::jsonb)) p`.then(r=>r[0].p);
const settle=async(q,{who='payer',by,conn}={})=>{await approve(who,ACT,await cplan(q),{by});return credit(who,A,q,key('cn'),conn);};
const no=async(o,ok,label,q,want,who='payer')=>{const x=await nw(()=>credit(who,A,q));o[label]=x.out;ok(x.out.startsWith(want)&&quiet(x.changed),label+': '+want+' | '+x.out);};

// ======================================================================== structure
await test('CN-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, p.provolatile vol, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') wr, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd, has_function_privilege('c10_definer',p.oid,'EXECUTE') df,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const [sig,def,vol,wr] of [['api.recognize_supplier_credit_note(text,uuid,jsonb,text)',true,'v',true],['api._supplier_credit_plan(uuid,jsonb)',true,'v',false],['api._supplier_credit_request(jsonb)',false,'s',false],['api._supplier_credit_approved_by(uuid,uuid)',false,'s',false],
    ['api.allocate_open_item(text,uuid,jsonb,text)',true,'v',true],['api.reverse_stock_movement(text,uuid,jsonb,text)',true,'v',true],['api.register_evidence_artifact(text,uuid,jsonb,text)',true,'v',true],['api.open_evidence_intent(text,uuid,jsonb,text)',true,'v',true]]){const f=o[sig]=await fn(sig);
    ok(f.def===def&&(!def||f.owner==='c10_definer')&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.wr===wr&&!f.rd&&f.df&&!f.pub&&f.vol===vol,sig+': '+(wr?'the writer only':'private'));}
  for(const t of ['pur.supplier_credit_note','pur.supplier_credit_line']){const [r]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd, has_table_privilege('c10_definer',c.oid,'DELETE') del, has_table_privilege('c10_app_writer',c.oid,'INSERT') app,
      has_table_privilege('c10_app_reader',c.oid,'SELECT') rd FROM pg_class c WHERE c.oid=${t}::regclass`;o[t]=r;ok(r.rls&&r.ins&&!r.upd&&!r.del&&!r.app,t+': written once, by the definer only');}
  const [k]=await admin`SELECT g.subject_kind k, g.state s, g.handler h, g.first_owner_default f, w.work_class w, w.handlers hs FROM iam.grantable_action g JOIN sas.action_work_class w USING (action_key) WHERE g.action_key=${ACT}`;o.key=k;
  ok(k.k==='MONETARY'&&k.s==='SUPPORTED'&&k.h==='recognize_supplier_credit_note'&&k.f===false&&k.w==='MANDATORY'&&k.hs.join()==='recognize_supplier_credit_note','the right exists, nobody has it by default');
  const x=o.direct=await refusal(()=>admin`INSERT INTO pur.supplier_credit_line (id,tenant_id,credit_id,return_line_id,line_no,qty,base_qty,net_amount,tax_amount,original_invoice_line_id) VALUES (${uuid()},${A.T},${uuid()},${uuid()},1,1,1,1,0,${uuid()})`);ok(x.startsWith('55000:HELD: pur.supplier_credit_line'),'nobody writes a line beside the command | '+x);
  const [d]=await admin`SELECT ops.supplier_credit_note_schema() s`;ok(d.s.kind==='SUPPLIER_CREDIT_NOTE'&&d.s.authority_action==='RegisterBankPaymentEvidence'&&d.s.recovered_original===false,'the paper describes itself');
});

// ======================================================================== the paper
await test('CN-02',async(o,ok)=>{
  const good=facts(),bad=async b=>(await admin`SELECT ops.supplier_credit_note_violation(${Buffer.from(typeof b==='string'?b:JSON.stringify(b))}) v`)[0].v;
  ok(await bad(good)===null,'a whole paper');
  for(const [n,b,want] of [['nothing','','size'],['no JSON','{','not_json'],['a list','[]','not_object'],['a member twice',JSON.stringify(good).replace('"label"','"schema":"x","label"'),'duplicate_member'],['a member more',{...good,note:'x'},'members'],
    ['another schema',{...good,schema:'x'},'schema'],['no label',{...good,label:''},'label'],['no number',{...good,supplier_credit_number:' -/ '},'supplier_credit_number'],['a supplier that is none',{...good,supplier_id:'x'},'supplier_id'],['nothing owed',{...good,amount:'0'},'amount'],
    ['a number for the amount',{...good,amount:200},'amount'],['a currency that is none',{...good,currency:'x'},'currency'],['a day without its hour',{...good,actual_at:'2026-01-01'},'actual_at']]){const v=o[n]=await bad(b);ok(v!==null&&v.startsWith(want),n+': '+want+' | '+v);}
  const x=await nw(()=>cnPaper({...good,amount:'0'}));o.registered=x.out;ok(x.out!=='OK','the registry takes no such paper | '+x.out);
  const y=await nw(()=>paper(A,{scope:EA.L},'payer','SUPPLIER_CREDIT_NOTE','SUPPLIER_CREDIT','bank_payment','c298-r1',good));o.target=y.out;ok(y.out!=='OK','its intent is about a credit note | '+y.out);
  const z=await nw(()=>paper(A,SA,'head','SUPPLIER_CREDIT_NOTE','SUPPLIER_CREDIT','supplier_credit','c298-r1',good));o.shop=z.out;ok(z.out!=='OK','it is a paper of the company, not of a shop | '+z.out);
  const c=await nw(()=>cnPaper(good,{who:'clerk'}));o.right=c.out;ok(c.out.startsWith('42501:'),'only one who may register the papers of supplier money | '+c.out);
  ok(typeof await cnPaper(good)==='string','and there it is registered');
});

// ======================================================================== the bill goes down
await test('CN-03',async(o,ok)=>{
  const g0=await balance(ACC.GRNI),p0=await balance(ACC.AP),r=await sent(I.flour,10,50,4);ok((await projection(r.v)).supplier_owes==='200'&&await owes(r.item)==='500','4 of 10 went back after the bill: 200 are owed, the bill still asks for 500');
  const q=await CQ(r,200,[[0,4]]),p=o.plan=await cplan(q);ok(p.amount==='200'&&p.bill_amount==='200'&&p.advance_amount==='0'&&p.bill_outstanding_after==='300'&&p.approval_amount==='200'&&p.lines[0].original_invoice_line_id===r.il[0],'the plan: 200 off the bill, 300 are left');
  await approve('payer',ACT,p);const stock=await onBooks(I.flour);let v;const x=await nw(async()=>{v=await credit('payer',A,q);});o.changed=x.changed;ok(x.out==='OK','it is booked | '+x.out);
  ok(x.changed['pur.supplier_credit_note']===1&&x.changed['pur.supplier_credit_line']===1&&x.changed['fin.open_item_allocation']===1&&x.changed['fin.journal']===1&&x.changed['fin.journal_line']===2&&!x.changed['fin.open_item']&&!x.changed['inv.movement']&&!x.changed['fin.cost_layer']&&x.changed['ops.command_receipt']===1&&x.changed['aud.audit_record']===1&&x.changed['pol.effect_enforcement']===1,'one credit note, one entry, one journal; no goods move');
  o.books=await ledger(v);ok(o.books.join()==='AP D 200,GRNI C 200','the debt goes down against the account of the delivery | '+o.books);
  ok(await owes(r.item)==='300'&&await balance(ACC.GRNI)===g0&&less(await balance(ACC.AP),p0)==='-300'&&await onBooks(I.flour)===stock,'the bill asks for 300; the account of the delivery is where it was before it; the shelf did not change');
  const pr=o.projection=await projection(v);ok(pr.supplier_credit_note_id===v.result_id&&pr.bill_amount==='200'&&pr.bill_outstanding_after==='300'&&pr.advance_open_item_id===null&&pr.journal_ids.length===1&&pr.amount==='200','the answer says it');
  const [n]=await admin`SELECT c.supplier_id s, c.entity_id e, trim_scale(c.amount)::text a, c.journal_id IS NOT NULL j, (SELECT d.reviewer_id FROM pol.review_decision d WHERE d.id=c.review_id) r, (SELECT count(*)::int FROM pur.supplier_credit_line l WHERE l.credit_id=c.id) n FROM pur.supplier_credit_note c WHERE c.id=${v.result_id}`;
  ok(n.s===SUP&&n.e===EA.E&&n.a==='200'&&n.j&&[P.rev1,P.rev2].includes(n.r)&&n.n===1,'the row names the supplier, the company, the approver');
  const m=await pay([[r.item,300]]);ok(m.tender_id&&await owes(r.item)==='0','the 300 that are left are paid, and the bill is closed');
  const [a]=await admin`SELECT a.actor_id=${P.payer} who, a.scope_id=${EA.L} sc, a.seq::text seq FROM aud.audit_record a WHERE a.subject_id=${v.result_id} AND a.action_key=${ACT}`;ok(a.who&&a.sc&&a.seq===String(v.audit_seq),'the audit row names the person and the company');
});

// ======================================================================== a bill that was paid
let ADVC;
await test('CN-04',async(o,ok)=>{
  const g0=await balance(ACC.GRNI),r=await sent(I.flour,10,50,4);await pay([[r.item,400]]);
  const q=await CQ(r,200,[[0,4]]),p=o.plan=await cplan(q);ok(p.bill_amount==='100'&&p.advance_amount==='100'&&p.bill_outstanding_after==='0','400 of 500 are paid: 100 close the bill, 100 are owed');
  const v=await settle(q),pr=await projection(v);o.books=await ledger(v);ok(o.books.join()==='ADV D 100,AP D 100,GRNI C 100,GRNI C 100'&&pr.journal_ids.length===2&&pr.advance_amount==='100','two journals | '+o.books);
  const adv=o.advance=await position(pr.advance_open_item_id);ok(await owes(r.item)==='0'&&adv.side==='RECEIVABLE'&&adv.outstanding==='100'&&adv.party_id===SUP&&adv.business_id===BA.id&&adv.site_id===SA.id&&await balance(ACC.GRNI)===g0,'the supplier owes 100 at the same business and shop');ADVC={r,v,pr};
  // paid whole: all of it is owed
  const w1=await sent(I.flour,10,50,2);await pay([[w1.item,500]]);const v1=await settle(await CQ(w1,100,[[0,2]])),p1=await projection(v1);o.whole=await ledger(v1);ok(o.whole.join()==='ADV D 100,GRNI C 100'&&p1.bill_amount==='0'&&p1.advance_amount==='100'&&p1.journal_ids.length===1,'a bill that was paid whole: only the supplier owes | '+o.whole);
  const [n1]=await admin`SELECT journal_id IS NULL a, advance_journal_id IS NOT NULL b FROM pur.supplier_credit_note WHERE id=${v1.result_id}`;ok(n1.a&&n1.b,'the row says so');
  // a later bill is paid with it (C-202)
  const d=await bring(I.rice,2,40),b=await billed(await bill(d,[2],40)),u=useQ(b.item,v.result_id,80),up=o.use=await usePlan(u);ok(up.uses.length===1&&up.uses[0].advance_open_item_id===pr.advance_open_item_id&&up.uses[0].amount==='80'&&up.bill_outstanding_after==='0','the plan of C-202 takes it from the rest of the credit note');
  o.without=await refusal(()=>useIt('payer',u));ok(o.without===NOAP,'not without another person | '+o.without);
  await approve('payer',USE,up);const bank=await balance(ACC.BANK),uk=key('use'),uv=await useIt('payer',u,uk);o.used=await ledger(uv);
  ok(o.used.join()==='ADV C 80,AP D 80'&&await owes(b.item)==='0'&&await owes(pr.advance_open_item_id)==='20'&&await balance(ACC.BANK)===bank,'the later bill is closed with 80 of the 100, no money moves | '+o.used);
  const z=await nw(()=>useIt('payer',u,uk));ok(z.out==='OK'&&z.v.replayed&&quiet(z.changed),'again: the stored answer');
  const d2=await bring(I.rice,2,40),b2=await billed(await bill(d2,[2],40));
  for(const [n,uq,want] of [['more than is left of it',useQ(b2.item,v.result_id,21),'23514:allocate_open_item_above'],['both a payment and a credit note',{...useQ(b2.item,v.result_id,1),tender_id:uuid()},'23514:open_item_allocation_request_invalid'],['a credit note that is none',useQ(b2.item,uuid(),1),''],
    ['a credit note without a rest',useQ(b2.item,(await settle(await CQ(await sent(I.flour,2,50,1),50,[[0,1]]))).result_id,1),'']]){const x=await nw(()=>useIt('payer',uq));o[n]=x.out;ok(x.out!=='OK'&&x.out.startsWith(want)&&quiet(x.changed),n+': refused | '+x.out);}
  // whoever approved the credit note has not entered the bill it pays
  await A.grant('rev1','MatchSupplierInvoice');await grantAt(A,'rev1','MatchSupplierInvoice',EA.L);const d3=await bring(I.rice,1,10),b3=await billed(await bill(d3,[1],10,undefined,undefined,'rev1')),u3=useQ(b3.item,v.result_id,10);
  const u3p=await usePlan(u3).then(z=>z,e=>null);if(u3p)await approve('payer',USE,u3p,{by:['rev2']});o.same=await refusal(()=>useIt('payer',u3));ok(o.same.startsWith(SAME),'its approver entered the bill: no | '+o.same);
});

// ======================================================================== the quantity
await test('CN-05',async(o,ok)=>{
  const g0=await balance(ACC.GRNI),r=await sent(I.tea,10,30,6);
  await no(o,ok,'more than went back',await CQ(r,210,[[0,7]]),'23514:supplier_credit_over_returned');ok((await detail(async()=>cplan(await CQ(r,210,[[0,7]])))).join()===r.rl[0]+',6','and it says that 6 can be credited');
  await settle(await CQ(r,60,[[0,2]]));await settle(await CQ(r,60,[[0,2]]));ok((await detail(async()=>cplan(await CQ(r,90,[[0,3]]))))[1]==='2','2 and 2 of the 6: 2 are left');
  await settle(await CQ(r,60,[[0,2]]));ok(await owes(r.item)==='120'&&await balance(ACC.GRNI)===g0,'in three papers: the bill asks for the 4 that stayed');await no(o,ok,'nothing is left',await CQ(r,30,[[0,1]]),'23514:supplier_credit_over_returned');
  // the last piece closes the line: 7 at 1.00000001, half a kilo at a time
  const f0=await balance(ACC.GRNI),d=await bring(I.tea,7,'1.00000001'),b=await billed(await bill(d,[7],'1.00000001')),back1=await returned(await send(d,[back(d.lines[0],1)])),f={...b,...back1};
  const a1=(await detail(async()=>cplan(await CQ(f,5,[[0,'0.5']]))))[0];o.half=[a1];ok(a1==='0.50000001','half of a piece of 1.00000001 | '+a1);await settle(await CQ(f,a1,[[0,'0.5']]));const a2=(await detail(async()=>cplan(await CQ(f,5,[[0,'0.5']]))))[0];o.half.push(a2);await settle(await CQ(f,a2,[[0,'0.5']]));
  ok(a2==='0.5'&&await balance(ACC.GRNI)===f0,'the second half takes what is left, and the account closes | '+a2);
  const two=await returned(await send(d,[back(d.lines[0],6)]));await settle(await CQ({...b,...two},'6.00000006',[[0,6]]));ok(await owes(b.item)==='0'&&await balance(ACC.GRNI)===f0,'all of it went back: nothing is owed, and the account is where it was');
  // a return written in grams
  const gd=await bring(I.tea,5,10),gb=await billed(await bill(gd,[5],10)),gr=await returned(await send(gd,[back(gd.lines[0],1500,{uom_id:U.g})])),gv=await settle(await CQ({...gb,...gr},15,[[0,1500]]));o.grams=(await admin`SELECT trim_scale(qty)::text q, trim_scale(base_qty)::text b FROM pur.supplier_credit_line WHERE credit_id=${gv.result_id}`)[0];ok(o.grams.q==='1500'&&o.grams.b==='1.5','1500 g are 1.5 kg');
  // went back before the bill: that was never billed, so there is nothing to credit
  const e=await bring(I.tea,10,30),er=await returned(await send(e,[back(e.lines[0],4)])),eb=await billed(await bill(e,[6],30));await no(o,ok,'the bill asked only for the rest',await CQ({...eb,...er},120,[[0,4]]),'23514:supplier_credit_over_returned');
  // billed in part: 10 came, 8 were billed, 4 went back: 2 of them were billed
  const h=await bring(I.tea,10,30),hb=await billed(await bill(h,[8],30)),hr=await returned(await send(h,[back(h.lines[0],4)]));o.part=(await detail(async()=>cplan(await CQ({...hb,...hr},90,[[0,3]]))))[1];ok(o.part==='2','8 of 10 were billed and 4 went back: 2 can be credited | '+o.part);await settle(await CQ({...hb,...hr},60,[[0,2]]));
  // two bills of one delivery: each its own goods
  const t=await bring(I.tea,10,30),t1=await billed(await bill(t,[6],30)),t2=await billed(await bill(t,[4],30)),tr=await returned(await send(t,[back(t.lines[0],10)]));o.first=(await detail(async()=>cplan(await CQ({...t1,...tr},210,[[0,7]]))))[1];ok(o.first==='6','the first bill asked for 6 | '+o.first);
  await settle(await CQ({...t1,...tr},120,[[0,4]]));o.first_again=(await detail(async()=>cplan(await CQ({...t1,...tr},90,[[0,3]]))))[1];ok(o.first_again==='2','4 of its 6 are credited: 2 are left on that bill | '+o.first_again);await settle(await CQ({...t1,...tr},60,[[0,2]]));await settle(await CQ({...t2,...tr},120,[[0,4]]));ok(await owes(t1.item)==='0'&&await owes(t2.item)==='0','both bills are closed');
  // one delivery line on two lines of one bill
  const s=await bring(I.tea,10,30),sv=await as('clerk',tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json({po_id:s.po,supplier_id:SUP,invoice_number:'INV-CN-2L-'+(++nn),invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[s.id],
    invoice_lines:[7,3].map(z=>({po_line_id:s.pol[0],qty:String(z),unit_price:'30',tax_amount:'0',receipt_allocations:[{receipt_line_id:s.lines[0],quantity:String(z),uom_id:U.kg}]}))})},${key('inv')})`.then(one)),sb=await billed(sv),sr=await returned(await send(s,[back(s.lines[0],5)])),sx={...sb,...sr};
  await no(o,ok,'the bill asks for them twice',await CQ(sx,150,[[0,5]]),'23514:supplier_credit_bill_line_required');o.second=(await detail(async()=>cplan(await CQ(sx,120,[[0,4,sb.il[1]]]))))[1];ok(o.second==='3','its second line asked for 3 | '+o.second);
  o.together=(await detail(async()=>cplan(await CQ(sx,210,[[0,4,sb.il[0]],[0,3,sb.il[1]]]))))[1];ok(o.together==='1','5 went back: after 4 on the first line of the paper 1 is left for the second | '+o.together);
  await no(o,ok,'the same line twice',await CQ(sx,60,[[0,1,sb.il[0]],[0,1,sb.il[0]]]),'23514:supplier_credit_line_repeated');const sc=await settle(await CQ(sx,150,[[0,2,sb.il[0]],[0,3,sb.il[1]]]));ok((await projection(sc)).bill_outstanding_after==='150','2 on the one, 3 on the other');
  // two returns of one delivery line: each its own goods
  const w=await bring(I.tea,10,30),wb=await billed(await bill(w,[10],30)),w1=await returned(await send(w,[back(w.lines[0],2)])),w2=await returned(await send(w,[back(w.lines[0],3)]));o.own=(await detail(async()=>cplan(await CQ({...wb,...w1},120,[[0,4]]))))[1];ok(o.own==='2','the first return was of 2 | '+o.own);
  await settle(await CQ({...wb,...w1},60,[[0,2]]));await settle(await CQ({...wb,...w2},90,[[0,3]]));ok(await owes(wb.item)==='150','both are credited, each with its own paper');
  // two goods in one paper
  const m=await bring(null,null,null,{lines:[[I.tea,10,30],[I.rice,10,20]]}),mb=await billed(await bill(m,[10,10],[30,20])),mr=await returned(await send(m,[back(m.lines[0],1),back(m.lines[1],2)])),mv=await settle(await CQ({...mb,...mr},70,[[0,1],[1,2]]));ok((await ledger(mv)).join()==='AP D 70,GRNI C 70'&&await owes(mb.item)==='430','30 and 40 in one entry');
  await no(o,ok,'a line of another return',{...await CQ({...mb,...mr},30,[[0,1]]),credit_lines:[{return_line_id:sr.rl[0],qty:'1'}]},'23503:supplier_credit_line_unknown');
  await no(o,ok,'a line of another bill',await CQ({...mb,...mr},30,[[0,1,sb.il[0]]]),'23514:supplier_credit_line_not_billed');
  await no(o,ok,'another bill of the supplier',await CQ({...mb,inv:sb.inv,...mr},30,[[0,1]]),'23514:supplier_credit_line_not_billed');
  await no(o,ok,'worth nothing',await CQ(f,'0.00000001',[[0,'0.000000000001']]),'23514:supplier_credit_over_returned');
  const tiny=await sent(I.tea,1,'0.01',1);await no(o,ok,'so little that it is worth nothing',await CQ(tiny,'0.00000001',[[0,'0.000000000001']]),'55000:HELD: SUPPLIER_CREDIT_ZERO_VALUE_HELD');
});

// ======================================================================== the amount, the currency, tax, no bill
await test('CN-06',async(o,ok)=>{
  const r=await sent(I.salt,10,20,5);await no(o,ok,'less than they cost',await CQ(r,90,[[0,5]]),'55000:HELD: SUPPLIER_CREDIT_AMOUNT_HELD');await no(o,ok,'more than they cost',await CQ(r,110,[[0,5]]),'55000:HELD: SUPPLIER_CREDIT_AMOUNT_HELD');
  o.fits=(await detail(async()=>cplan(await CQ(r,90,[[0,5]]))))[0];ok(o.fits==='100','the answer says that 100 fits');
  await no(o,ok,'with tax',await CQ(r,100,[[0,5]],{tax_amount:'5'}),'55000:HELD: SUPPLIER_CREDIT_TAX_HELD');await no(o,ok,'in other money',await CQ(r,100,[[0,5]],{currency:'XXX',doc:{currency:'XXX'}}),'55000:HELD: SUPPLIER_CREDIT_FX_HELD');
  await no(o,ok,'without a bill',await CQ(r,100,[[0,5]],{basis_kind:'NONINVOICE'}),'55000:HELD: SUPPLIER_CREDIT_WITHOUT_BILL_HELD');
  const g=await CQ(r,100,[[0,5]]),L0=g.credit_lines[0];
  for(const [n,over,want] of [['a key that is none',{note:'x'},'note'],['no return',{supplier_return_id:'x'},'supplier_return_id'],['no bill',{original_supplier_document_id:null},'original_supplier_document_id'],['no number',{supplier_credit_number:'--'},'supplier_credit_number'],['no amount',{amount:'0'},'amount'],['no currency',{currency:'xts'},'currency'],
    ['no hour',{actual_at:'2026-01-01'},'actual_at'],['no paper',{evidence_id:1},'evidence_id'],['no kind',{basis_kind:'OTHER'},'basis_kind'],['tax that is none',{tax_amount:'-1'},'tax_amount'],['no lines',{credit_lines:[]},'credit_lines'],['no quantity',{credit_lines:[{...L0,qty:'0'}]},'credit_lines[1]'],
    ['a quantity as a number',{credit_lines:[L0,{...L0,qty:1}]},'credit_lines[2]'],['a line with more',{credit_lines:[{...L0,price:'1'}]},'credit_lines[1]'],['others that are none',{other_credit_notes:['x']},'other_credit_notes']]){
    const x=await detail(()=>credit('payer',A,{...g,...over})),y=await refusal(()=>credit('payer',A,{...g,...over}));o[n]=x[0];ok(y==='23514:recognize_supplier_credit_note_request_invalid'&&String(x[0]).startsWith(want),n+': '+want+' | '+x[0]);}
  const v=await settle({...g,tax_amount:'0'});ok((await projection(v)).bill_outstanding_after==='100','tax of nothing is no tax');
});

// ======================================================================== the paper against the request; the dates; the number
await test('CN-07',async(o,ok)=>{
  const r=await sent(I.salt,20,20,10),g=await CQ(r,40,[[0,2]]);
  for(const [n,doc] of [['amount',{amount:'41'}],['supplier_id',{supplier_id:uuid()}],['actual_at',{actual_at:iso(-5000)}],['currency',{currency:'XXX'}],['supplier_credit_number',{supplier_credit_number:'OTHER-1'}]]){const e=await cnPaper(facts({amount:'40',supplier_credit_number:g.supplier_credit_number,actual_at:g.actual_at,...doc})),x=await detail(()=>credit('payer',A,{...g,evidence_id:e}));
    await no(o,ok,'the paper says another '+n,{...g,evidence_id:e},'23514:supplier_credit_evidence_mismatch');ok(x[0]===n,'and the answer names it | '+x[0]);}
  await no(o,ok,'a paper that is none',{...g,evidence_id:uuid()},'23503:supplier_credit_evidence_unknown');await no(o,ok,'a paper of the shelf',{...g,evidence_id:await sheet('SUPPLIER_RETURN')},'23503:supplier_credit_evidence_unknown');
  await no(o,ok,'a paper of the bank',{...g,evidence_id:await paper(A,{scope:EA.L},'payer','BANK_PAYMENT_ADVICE','BANK_PAYMENT','bank_payment','c261-r1',{schema:'c261.bank-payment-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:BANK,external_ref:'TXN-'+(++nn),amount:'40',currency:'XTS',actual_at:iso(-50)})},'23503:supplier_credit_evidence_unknown');
  await no(o,ok,'a paper of another company',await CQ(r,40,[[0,2]],{E:EA2}),'23503:supplier_credit_evidence_unknown');
  await no(o,ok,'tomorrow',await CQ(r,40,[[0,2]],{doc:{actual_at:iso(DAY)}}),'23514:supplier_credit_date_invalid');await no(o,ok,'long before the bill',await CQ(r,40,[[0,2]],{doc:{actual_at:iso(-3*DAY)}}),'23514:supplier_credit_date_invalid');
  const noon=new Date(Date.parse(iso().slice(0,10)+'T00:00:00Z')-DAY/2).toISOString(),nq=await CQ(r,40,[[0,2]],{doc:{actual_at:noon}});ok((await cplan(nq)).amount==='40','the day before the bill, in another zone the same day');
  // the number
  await settle(await CQ(r,40,[[0,2]],{supplier_credit_number:'CR 100-7'}));await no(o,ok,'the same number again',await CQ(r,40,[[0,2]],{supplier_credit_number:'cr 100-7'}),'23505:supplier_credit_duplicate');
  const first=(await admin`SELECT id FROM pur.supplier_credit_note WHERE supplier_credit_number='CR 100-7'`)[0].id,s=await CQ(r,40,[[0,2]],{supplier_credit_number:'CR-1007'});await no(o,ok,'one that resembles it',s,'55000:HELD: SUPPLIER_CREDIT_NUMBER_SIMILAR_HELD');ok((await detail(()=>cplan(s)))[0]===first,'and the answer names the other');
  const v=await settle({...s,other_credit_notes:[first]});ok(v.result_id&&await owes(r.item)==='320','named as another one, it is booked');
  await no(o,ok,'naming one that does not resemble it',await CQ(r,40,[[0,2]],{other_credit_notes:[first]}),'23514:supplier_credit_confirmation_mismatch');
});

// ======================================================================== another person
await test('CN-08',async(o,ok)=>{
  const r=await sent(I.salt,20,20,10),q=await CQ(r,40,[[0,2]],{who:'rev2'});await no(o,ok,'nobody approved it',q,NOAP);const p=await cplan(q);
  await approve('payer',ACT,p,{by:['rev1']});await no(o,ok,'one of the two',q,NOAP);await approve('payer',ACT,p,{by:['rev1','rev2']});await no(o,ok,'the one who registered the paper is one of them',q,SAME);
  await approve('payer',ACT,p,{by:['rev1','third']});ok((await credit('payer',A,q)).replayed===false,'a third person did');
  const q2=await CQ(r,40,[[0,2]]);await settle(q2).then(()=>0);const q3=await CQ(r,40,[[0,2]]),p3=await cplan(q3);await approve('payer',ACT,p3);await no(o,ok,'another number than was approved',{...await CQ(r,40,[[0,2]])},NOAP);
  await grantAt(A,'rev1',ACT,EA.L);await A.grant('rev1',ACT);await no(o,ok,'written by one who approved it',q3,NOAP,'rev1');o.right=(await nw(()=>credit('buyer',A,q3))).out;ok(o.right.startsWith('42501:'),'without the right | '+o.right);
  // a payment in between changes what the bill gets, not what was approved
  await pay([[r.item,310]]);const v=await credit('payer',A,q3),pr=await projection(v);o.between=[pr.bill_amount,pr.advance_amount];ok(o.between.join()==='10,30','320 were left, 310 were paid in between: 10 on the bill, 30 owed | '+o.between);
  // the one who entered the bill, the one who recorded the return
  await A.grant('clerk','ReviewAction');const q4=await CQ(r,40,[[0,2]]),p4=await cplan(q4);ok(p4.recorded_by===P.clerk&&p4.bills_entered_by.join()===P.clerk&&p4.paper_by===P.payer,'the plan names who had a hand in it');
  await approve('payer',ACT,p4,{by:['rev1','clerk']});await no(o,ok,'the one who recorded the return and entered the bill is one of them',q4,SAME);await approve('payer',ACT,p4,{by:['rev1','third']});ok((await credit('payer',A,q4)).replayed===false,'two others');
  // the return recorded by one, the bill entered by another: neither of them, each for a reason of its own
  await A.grant('buyer','ReviewAction');await A.grant('buyer','MatchSupplierInvoice');await grantAt(A,'buyer','MatchSupplierInvoice',EA.L);const d5=await bring(I.salt,20,20),b5=await billed(await bill(d5,[20],20,undefined,undefined,'buyer')),r5={d:d5,...b5,...await returned(await send(d5,[back(d5.lines[0],10)]))};
  for(const [i,w,l] of [[0,'clerk','only recorded the return'],[1,'buyer','only entered the bill']]){const q5=await CQ(r5,40,[[0,2]]),p5=await cplan(q5);ok(p5.recorded_by===P.clerk&&p5.bills_entered_by.join()===P.buyer,'two people | '+i);await approve('payer',ACT,p5,{by:['rev1',w]});await no(o,ok,'the one who '+l+' is one of them',q5,SAME);}
});

// ======================================================================== what is not taken back
await test('CN-09',async(o,ok)=>{
  const r=await sent(I.salt,10,20,5),m=(await moves(r.v))[0].id,ev=(await admin`SELECT evidence_id e FROM pur.supplier_return WHERE id=${r.rid}`)[0].e;
  // before the credit note the return can be taken back, and then there is nothing to credit
  const t=await sent(I.salt,10,20,5),tm=(await moves(t.v))[0].id,tev=(await admin`SELECT evidence_id e FROM pur.supplier_return WHERE id=${t.rid}`)[0].e,q=await CQ(t,100,[[0,5]]);await approve('payer',ACT,await cplan(q));await (await askBack(tm,tev))();await no(o,ok,'the return was taken back',q,'23514:supplier_credit_return_reversed');
  const v=await settle(await CQ(r,40,[[0,2]])),go=await askBack(m,ev),x=await nw(()=>go());o.back=x.out;ok(x.out.startsWith('55000:HELD: CREDITED_RETURN_REVERSAL_HELD')&&still(x.changed),'a return with a credit note stays | '+x.out);
  const [a]=await admin`SELECT id FROM fin.open_item_allocation WHERE supplier_credit_id=${v.result_id}`,adv=(await paper(A,{scope:EA.L},'payer','BANK_PAYMENT_ADVICE','BANK_PAYMENT','bank_payment','c261-r1',{schema:'c261.bank-payment-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:BANK,external_ref:'TXN-'+(++nn),amount:'40',currency:'XTS',actual_at:iso(-50)}));
  const y=await nw(()=>as('payer',tx=>tx`SELECT * FROM api.reverse_tender_allocation(${S('payer')},${A.T}::uuid,${tx.json({allocation_id:a.id,reversal_amount:'40',currency:'XTS',reason:'synthetic',evidence_id:adv,allocation_kind:'FIN_OPEN_ITEM'})},${key('ra')})`));o.allocation=y.out;ok(y.out.startsWith('55000:HELD: SUPPLIER_CREDIT_REVERSAL_HELD')&&quiet(y.changed),'what it took off the bill stays | '+y.out);
  ok(await owes(r.item)==='160','the bill asks for 160');
});

// ======================================================================== again, and at the same time
await test('CN-10',async(o,ok)=>{
  const r=await sent(I.ghee,20,10,10),q=await CQ(r,20,[[0,2]]);await approve('payer',ACT,await cplan(q));const ik=key('cn'),v=await credit('payer',A,q,ik),x=await nw(()=>credit('payer',A,{...q,amount:'20.00'},ik));ok(x.v?.replayed===true&&x.v.result_id===v.result_id&&x.v.audit_seq===v.audit_seq&&quiet(x.changed),'a repeated request changes nothing and answers the same');
  o.other=await refusal(()=>credit('payer',A,{...q,supplier_credit_number:'ANOTHER-1'},ik));o.who=await refusal(()=>credit('payer2',A,q,ik));ok(o.other==='23505:idempotency_key_reused_with_different_payload'&&o.who==='23505:idempotency_key_reused_by_another_actor','the key is of one request and one person');
  const race=async(f,g)=>{const s1=session(),s2=session();try{return (await Promise.all([refusal(()=>f(s1)),refusal(()=>g(s2))]));}finally{await s1.end();await s2.end();}};
  // two credit notes of the same goods: one
  const a=await CQ(r,50,[[0,5]]),b=await CQ(r,50,[[0,5]]);for(const z of [a,b])await approve('payer',ACT,await cplan(z));let c=o.two=await race(s=>credit('payer',A,a,key('cn'),s),s=>credit('payer',A,b,key('cn'),s));ok(c.filter(z=>z==='OK').length===1&&c.some(z=>z==='23514:supplier_credit_over_returned'),'5 and 5 of the 8 that are left: one | '+c);
  // two numbers that resemble each other, for two deliveries: the second one sees the first
  for(let i=0;i<3;i++){const e1=await sent(I.ghee,4,10,2),e2=await sent(I.ghee,4,10,2),n1=await CQ(e1,20,[[0,2]],{supplier_credit_number:'TWIN '+i+'9'}),n2=await CQ(e2,20,[[0,2]],{supplier_credit_number:'TWIN-'+i+'9'});for(const z of [n1,n2])await approve('payer',ACT,await cplan(z));
    c=await race(s=>credit('payer',A,n1,key('cn'),s),s=>credit('payer',A,n2,key('cn'),s));(o.number??=[]).push(c.join('|'));ok(c.filter(z=>z==='OK').length===1&&c.some(z=>z.startsWith('55000:HELD: SUPPLIER_CREDIT_NUMBER_SIMILAR_HELD')),'the second one is asked about the first | '+c);}
  // a credit note and a payment of the whole bill: the bill is never paid beyond its end
  for(let i=0;i<4;i++){const t=await sent(I.ghee,10,10,5),z=await CQ(t,50,[[0,5]]);await approve('payer',ACT,await cplan(z));const go=await pay([[t.item,100]],{wait:true});c=await race(s=>credit('payer',A,z,key('cn'),s),s=>go(s));(o.payment??=[]).push(c.join('|'));const left=await owes(t.item);
    ok(c[0]==='OK'&&(c[1]==='OK'?left==='0':left==='50')&&!c.some(k=>k.startsWith('40P01')),'the credit note knows the payment, or the payment the credit note: '+c.join(' | ')+' left '+left);}
  // a credit note and the reversal of its return: one of them
  for(let i=0;i<4;i++){const t=await sent(I.ghee,10,10,5),z=await CQ(t,50,[[0,5]]);await approve('payer',ACT,await cplan(z));const go=await askBack((await moves(t.v))[0].id,(await admin`SELECT evidence_id e FROM pur.supplier_return WHERE id=${t.rid}`)[0].e);c=await race(s=>credit('payer',A,z,key('cn'),s),s=>go(key('rev'),s));(o.reversal??=[]).push(c.join('|'));
    ok(c.filter(k=>k==='OK').length===1&&!c.some(k=>k.startsWith('40P01'))&&(c[0]==='23514:supplier_credit_return_reversed'||c[1].startsWith('55000:HELD: CREDITED_RETURN_REVERSAL_HELD')||c[1].startsWith('55P03:')),'one of them: '+c.join(' | '));}
  // two uses of one rest
  const t=await sent(I.ghee,10,10,5);await pay([[t.item,100]]);const tv=await settle(await CQ(t,50,[[0,5]])),us=[];for(let i=0;i<2;i++){const d=await bring(I.rice,1,40),bi=await billed(await bill(d,[1],40)),u=useQ(bi.item,tv.result_id,40);await approve('payer',USE,await usePlan(u));us.push(u);}
  c=o.uses=await race(s=>useIt('payer',us[0],key('use'),s),s=>useIt('payer',us[1],key('use'),s));ok(c.filter(k=>k==='OK').length===1&&c.some(k=>k.startsWith('23514:')),'40 and 40 of the 50: one | '+c);
});

// ======================================================================== the second line
await test('CN-11',async(o,ok)=>{
  const mk=async()=>{const w=await sent(I.flour,10,50,2);await pay([[w.item,440]]);const v=await settle(await CQ(w,100,[[0,2]]));return {w,v,adv:(await projection(v)).advance_open_item_id,o:(await admin`SELECT occurrence_id o FROM pur.supplier_credit_note WHERE id=${v.result_id}`)[0].o};};   // 60 on its bill, 40 owed
  const c1=await mk(),c2=await mk(),bill1=(await sent(I.flour,10,50,1)).item,branch=(await billed(await (async()=>{const d=await bring(I.flour,10,50,{at:'LA2'});return bill(d,[10],50);})())).item,[al]=await admin`SELECT id FROM fin.open_item_allocation WHERE supplier_credit_id=${c1.v.result_id}`;
  const definer=(f)=>refusal(()=>admin.begin(async tx=>{const O=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;await tx`SET LOCAL ROLE c10_definer`;await f(tx,O);throw new Error('fine');}));
  const row=(O,n,open_item_id,amount,over={})=>({id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),open_item_id,occurrence_id:O,allocation_slot:'x.'+n,amount,original_allocation_id:null,tender_id:null,supplier_credit_id:c1.v.result_id,...over});
  for(const [n,rows,want] of [['no basis',O=>[row(O,1,bill1,'10',{supplier_credit_id:null})],'open_item_allocation_one_basis'],['a bill alone',O=>[row(O,1,bill1,'10')],'open_item_allocation_without_credit'],['the rest alone',O=>[row(O,1,c1.adv,'10')],'open_item_allocation_without_credit'],
    ['two amounts',O=>[row(O,1,bill1,'10'),row(O,2,c1.adv,'9')],'open_item_allocation_without_credit'],['a bill of another shop',O=>[row(O,1,branch,'10'),row(O,2,c1.adv,'10')],'open_item_allocation_without_credit'],['both sides, but nothing in the ledger',O=>[row(O,1,bill1,'10'),row(O,2,c1.adv,'10')],'open_item_allocation_without_journal'],
    ['the rest of another credit note',O=>[row(O,1,bill1,'10'),row(O,2,c2.adv,'10')],'open_item_allocation_credit_mismatch'],['another bill on its own day',()=>[row(c1.o,1,bill1,'60')],'open_item_allocation_credit_mismatch'],['another amount on its own day',()=>[row(c1.o,1,c1.w.item,'0.5')],'open_item_'],
    ['more than its rest',O=>[row(O,1,bill1,'41'),row(O,2,c1.adv,'41')],'open_item_over_allocated'],['taking back what it took off',O=>[row(O,1,c1.w.item,'60',{original_allocation_id:al.id})],'SUPPLIER_CREDIT_REVERSAL_HELD']]){
    const x=o[n]=await definer(async(tx,O)=>{await tx`INSERT INTO fin.open_item_allocation ${tx(rows(O))}`;});ok(x!=='fine'&&!x.endsWith(':fine')&&x.includes(want),n+': '+want+' | '+x);}
  const j=(over={})=>definer(async(tx,O)=>{const c={debit:ACC.AP,site:SA.id,amount:'10',slot:'x.1',...over};
    await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA.E}::uuid,${O}::uuid,'FIN_JOURNAL',${c.slot},${POL}::uuid,clock_timestamp(),api._w3_two_lines(${c.debit},${ACC.ADV},${BA.id},${c.site},${c.amount},'XTS'),NULL)`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;const rs=[row(O,1,bill1,'10'),row(O,2,c1.adv,'10')];await tx`INSERT INTO fin.open_item_allocation ${tx(rs)}`;});
  for(const [n,over,want] of [['with its journal',{},'fine'],['a journal of another amount',{amount:'9'},0],['a journal on another account',{debit:ACC.GRNI},0],['a journal of another shop',{site:SA2.id},0],['a journal in another slot',{slot:'x.9'},0]]){const x=o[n]=await j(over);ok(x.includes(want||'open_item_allocation_without_journal'),n+' | '+x);}
});

// ======================================================================== another workspace, the page, the books
await test('CN-12',async(o,ok)=>{
  const r=await sent(I.oil,10,10,4),q=await CQ(r,40,[[0,4]]);
  const x=await nw(()=>credit('other',B,q));o.tenant=x.out;ok(x.out.startsWith('42501:')&&quiet(x.changed),'another workspace: no right to know that it exists | '+x.out);o.unknown=(await nw(()=>credit('payer',A,{...q,supplier_return_id:uuid()}))).out;ok(o.unknown.startsWith('42501:'),'a return that is none: the same | '+o.unknown);
  await no(o,ok,'a bill that is none',{...q,original_supplier_document_id:uuid()},'23503:supplier_credit_bill_unknown');
  const S2=await party('setter',A);await sleep(200);const o2=await order([[I.oil,5,10]],{sup:S2}),n2=await note(o2.id),v2=await receive('head',A,{po_id:o2.id,actual_at:iso(-200),evidence_ids:[n2],receipt_lines:[{po_line_id:o2.l[0],qty_received:'5',uom_id:U.kg,location_id:LA,condition:'ACCEPTED'}]}),l2=(await admin`SELECT id FROM pur.receipt_line WHERE parent_id=${v2.result_id}`)[0].id;
  const b2=await as('clerk',tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json({po_id:o2.id,supplier_id:S2,invoice_number:'INV-S2',invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[v2.result_id],invoice_lines:[{po_line_id:o2.l[0],qty:'5',unit_price:'10',tax_amount:'0',receipt_allocations:[{receipt_line_id:l2,quantity:'5',uom_id:U.kg}]}]})},${key('inv')})`.then(one));
  await no(o,ok,'the bill of another supplier',{...q,original_supplier_document_id:b2.result_id},'23514:supplier_credit_bill_mismatch');
  {const t=await sent(I.oil,10,10,4);await pay([[t.item,100]]);const tv=await settle(await CQ(t,40,[[0,4]])),bi=await billed(b2),u=useQ(bi.item,tv.result_id,10),y=await nw(()=>useIt('payer',u));o.supplier=y.out;ok(y.out!=='OK'&&y.out!==NOAP&&quiet(y.changed),'the rest pays no bill of another supplier | '+y.out);}
  // the page
  const basis=(who,q0)=>as(who,tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S(who)},${A.T}::uuid,${A.R}::uuid,${ACT},${tx.json(q0)}::jsonb)`.then(one));
  const e=o.basis=await value(()=>basis('payer',q));const p=await cplan(q);ok(e.amount==='40'&&e.currency==='XTS'&&e.effect_digest===p.effect_digest&&e.request.amount==='40','the page gets the digest and the amount to ask for | '+JSON.stringify(e).slice(0,200));o.no_right=(await nw(()=>basis('buyer',q))).out;ok(o.no_right.startsWith('42501:'),'not without the right');
  await approve('payer',ACT,{amount:e.amount,currency:e.currency,effect_digest:e.effect_digest});ok((await credit('payer',A,e.request)).replayed===false,'what the page got is what the command takes');
  // the books: every journal balances; every line of a delivery that was billed and credited stands at nothing
  const [j]=await admin`SELECT count(*)::int n FROM (SELECT journal_id FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY journal_id HAVING sum(debit_base)<>sum(credit_base)) z`;ok(j.n===0,'every journal balances');
  const [c]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE trim_scale(c.amount)<>(SELECT trim_scale(sum(l.net_amount)) FROM pur.supplier_credit_line l WHERE l.credit_id=c.id))::int lines,
      count(*) FILTER (WHERE c.amount<>(SELECT sum(z.credit_base) FROM fin.journal j JOIN fin.journal_line z ON z.journal_id=j.id WHERE j.occurrence_id=c.occurrence_id))::int books, count(*) FILTER (WHERE c.bill_amount<>coalesce((SELECT sum(a.amount) FROM fin.open_item_allocation a WHERE a.occurrence_id=c.occurrence_id),0))::int bill FROM pur.supplier_credit_note c WHERE c.tenant_id=${A.T}`;o.notes=c;ok(c.n>20&&c.lines===0&&c.books===0&&c.bill===0,'every credit note: its lines, its journals and its entry say the same | '+JSON.stringify(c));
  const [ov]=await admin`SELECT count(*)::int n FROM (SELECT y.id FROM pur.supplier_credit_line l JOIN pur.supplier_return_line y ON y.id=l.return_line_id GROUP BY y.id, y.base_qty HAVING sum(l.base_qty)>y.base_qty) z`;ok(ov.n===0,'nothing is credited beyond what went back');
  // the ledger and the open items say the same: what is owed on bills, what the supplier owes
  const [op]=await admin`SELECT trim_scale(coalesce(sum(CASE WHEN l.credit_base>0 THEN l.credit_base-coalesce(x.a,0) END),0))::text ap, trim_scale(coalesce(sum(CASE WHEN l.debit_base>0 THEN l.debit_base-coalesce(x.a,0) END),0))::text adv
      FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) a FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) x ON true WHERE i.entity_id=${EA.E}`;
  o.open=[op.ap,op.adv,await balance(ACC.AP),await balance(ACC.ADV)];ok(less('0',await balance(ACC.AP))===String(Number(op.ap))&&String(Number(await balance(ACC.ADV)))===String(Number(op.adv)),'the payable and the advance in the books are the open items | '+o.open);
});

notRun('CN-13','Not built: the way back of a credit note that was written wrong (its own card, K-221 (11)); a discount; money that the supplier hands back (C-027); tax (B07); another currency; a credit without a bill (RegisterNonInvoiceSupplierCreditBasis); a bill for goods that had gone back already; the operation, the lists and the reads of the page.',['the way back of a credit note: K-221 (11); tax: B07; currency: the rate source; money handed back: C-027; without a bill: RegisterNonInvoiceSupplierCreditBasis; the page: C10-CONNECT']);
await finish('b04_cn_postgres');
