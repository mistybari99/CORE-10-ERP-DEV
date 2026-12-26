// B04 engine, E7 #175 lots, expiry dates and FEFO (migration 166 PROVISIONAL, K-153 (1)-(9)), receipt key b04_el_postgres. Center H-20.2, H-20.3, H-21.2 (a),
// H-21.5, K-137, K-152 (2). Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key el).
//   EL-01  structure: private helpers, the lot table opened behind its guard, the constraints, no new right for the application.
//   EL-02  the item profile: LOT and expiry_required; SERIAL held; no change of tracking once goods moved.
//   EL-03  a receipt with lots: every row; the same lot again is the same lot, also in another business.
//   EL-04  the receipt line: shapes, lot and date where they belong, one date per lot, nothing expired.
//   EL-05  two receipts of one new lot at once; another date at once; crossing lots.
//   EL-06  below the commands: the engine asks for the lot, the table keys refuse a lot of another item, one writer, nothing changed.
//   EL-07  the worked example of FEFO: one line, several lots, the value at the average.
//   EL-08  a lot named by the caller: only the one FEFO gives, for the whole line.
//   EL-09  expired goods: the business's own calendar day; passed over; never issued; the day of the issue counts.
//   EL-10  waste of a lot: its item, its approval, EXPIRED only after its date.
//   EL-11  a count: every lot is its own stock and its difference stays on it.
//   EL-12  reversal: back into and out of the same lot; an issue again with its key.
//   EL-13  an issue dated earlier takes only what was there then and stayed.
//   EL-14  lots of another place, shop, business, entity or tenant are never taken; without a time zone it is HELD.
//   EL-15  two issues at once over the same lots.
//   EL-16  stock, lots and ledger agree at the end.
//   EL-17  a long one: 300 lots received, one line takes them all.
//   EL-18  NOT_RUN: what r1 holds, with its re-entry.
// Fixture rows that no admitted writer can produce here (legal entity, business and its time zone, site, location, valuation method) are direct synthetic rows,
// disclosed here; every lot enters through C-025. C-311 is promoted in this throwaway database only.
// Usage: node tests/b04-eng-lots-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04el',['buyer','shop','head','clerk','setter','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}},okOr=t=>t?.result_id?'OK':t;
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='';
const none=c=>!WRITES.some(t=>c[t]&&!/^(ops|aud)\./.test(t));   // nothing on the shelf or in the books; the paper made for the attempt has its own receipt
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','head','clerk','setter'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','IssueStock','RecordDisposition','ApproveCountAdjustment'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
const A=worlds.a,B=worlds.b,POL=worlds.extra.IssueStock.policyVersionId;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),waste=call('record_disposition','wa'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();
// the calendar day of a time zone now, moved by days
const PAGO='Pacific/Pago_Pago',KIRI='Pacific/Kiritimati';
const today=(tz=PAGO,add=0)=>{const d=new Date(new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())+'T00:00:00Z');return new Date(d.getTime()+add*DAY).toISOString().slice(0,10);};

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04el-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04el-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04el-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'el-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-el-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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

await H.normalMode();

// ---------------------------------------------------------------- items, profiles, accounts, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['milk','butter','cream','cheese','yogurt','rice','honey','jam','syrup','big','salt','sugar','tea','oil','wax','mint','thyme'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
const LOT={tracking_mode:'LOT'},DATED={tracking_mode:'LOT',expiry_required:true},BULK=['salt','sugar'],WITH_DATE=['butter','big'];
for(const k of Object.keys(I))if(!['tea','oil','wax'].includes(k))await profile(BA,I[k],BULK.includes(k)?{}:WITH_DATE.includes(k)?DATED:LOT);
for(const k of ['milk','butter'])await profile(BA2,I[k],LOT);await profile(BX,I.milk,LOT);await profile(BB,IB,LOT,'other',B.T,UB);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const acc=async(X,E)=>({INV:await account(X.T,E.E,'1300'),GRNI:await account(X.T,E.E,'2100','LIABILITY'),COGS:await account(X.T,E.E,'5100','EXPENSE'),WASTE:await account(X.T,E.E,'5200','EXPENSE'),DIFF:await account(X.T,E.E,'5300','EXPENSE')});
const ACC=await acc(A,EA),ACCX=await acc(A,EA2),ACCB=await acc(B,EB);
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
for(const [who,X,E,a] of [['setter',A,EA,ACC],['setter',A,EA2,ACCX],['other',B,EB,ACCB]])for(const [r,k] of [['INVENTORY','INV'],['GOODS_RECEIVED_NOT_INVOICED','GRNI'],['COST_OF_GOODS','COGS'],['STOCK_WASTE','WASTE'],['STOCK_COUNT_DIFFERENCE','DIFF']])await role(who,X,E,r,a[k]);
const method=async(X,version,from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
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
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'el-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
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
const WQ=async(lot_id,qty,{at='LA',...over}={})=>({lot_id,location_id:LOC[at],qty:String(qty),disposition_kind:'DAMAGED',reason:'synthetic: fell on the floor',evidence_ids:[await sheet('WASTE',PL[at])],...over});
const lotOf=async(item,code)=>(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${item} AND lot_code=${code}`)[0]?.id;
const accOf=async(lot,loc=LA)=>(await admin`SELECT id FROM inv.stock_account WHERE lot_id=${lot} AND location_id=${loc}`)[0]?.id;
// what a place holds of an item, by lot code (a dash for goods without a lot), lots that are empty left out
const held=async(item,loc=LA)=>(await admin`SELECT coalesce(g.lot_code,'-')||':'||trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END))::text x FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.to_account_id,m.from_account_id) LEFT JOIN inv.stock_lot g ON g.id=a.lot_id
  WHERE a.item_id=${item} AND a.location_id=${loc} GROUP BY g.lot_code HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<>0 ORDER BY g.lot_code`).map(r=>r.x).join(' ');
const books=async v=>(await admin`SELECT m.movement_slot s, trim_scale(m.qty)::text q, g.lot_code lot, m.from_account_id IS NULL inb, a.location_id loc, trim_scale(c.base_value)::text v,
    (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||l.account_id::text||':'||trim_scale(l.debit_base+l.credit_base)::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) jl
  FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN inv.stock_account a ON a.id=coalesce(m.from_account_id,m.to_account_id) LEFT JOIN inv.stock_lot g ON g.id=a.lot_id JOIN fin.cost_layer c ON c.movement_id=m.id
    JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE r.id=${v.command_receipt_id} ORDER BY string_to_array(substring(m.movement_slot from ':(.*)$'),'.')::int[]`);
const parts=async v=>(await books(v)).map(m=>(m.lot??'-')+':'+m.q).join(' ');
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const lineOf=async v=>(await admin`SELECT lines l FROM inv.stock_issue WHERE id=${v.result_id}`)[0].l;
// an approval by two others of exactly this request
const approve=async(action,q,digest,amount)=>{const id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${action},${String(amount)},'XTS',${digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;let d;for(const r of ['rev1','rev2'])d=one(await vote(r,A,id));return d.decision_id;};
const wastePlan=q=>admin`SELECT api._disposition_plan(${A.T}::uuid,api._disposition_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const allowWaste=async(q,amount)=>approve('RecordDisposition',q,(await wastePlan(q)).effect_digest,amount);
const throwAway=async(lot,qty,over={})=>{const q=await WQ(lot,qty,over);await allowWaste(q,'99999');return waste('head',A,q);};
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&none(x.changed),k+': '+want);}};

// ======================================================================== structure
await test('EL-01',async(o,ok)=>{
  const CFG='{"search_path=pg_catalog, pg_temp"}',fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  o.fn={};for(const sig of ['api._stock_tracking(uuid,uuid,uuid)','api._business_day(uuid,uuid,timestamptz)','api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)','api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)','api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)',
    'api._goods_receipt_request(jsonb)','api._goods_receipt_plan(uuid,jsonb,timestamptz)','api._issue_stock_request(jsonb)','api._disposition_request(jsonb)','api._disposition_plan(uuid,jsonb,timestamptz)','api._count_adjustment_plan(uuid,jsonb)']){const f=o.fn[sig]=await fn(sig);ok(f.owner==='c10_definer'&&f.cfg===CFG&&!f.app&&!f.reader&&!f.pub,sig+': private');}
  for(const sig of ['api.set_business_item_profile(text,uuid,jsonb,text)','api.record_receipt_evidence(text,uuid,jsonb,text)','api.issue_stock(text,uuid,jsonb,text)','api.record_disposition(text,uuid,jsonb,text)','api.approve_count_adjustment(text,uuid,jsonb,text)']){const f=o.fn[sig]=await fn(sig);ok(f.def&&f.owner==='c10_definer'&&f.cfg===CFG&&f.app&&!f.reader&&!f.pub,sig+': the application writer only, as before');}
  const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polcmd::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polcmd) FROM pg_policy p WHERE p.polrelid=c.oid) pol FROM pg_class c WHERE c.oid='inv.stock_lot'::regclass`;o.table=t;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&['guard_b04_producer:O','preserve:O'].every(g=>t.trg.includes(g))&&t.pol.join()==='a:c10_definer:true,r:c10_definer:true','the lots: forced row security, one guarded writer, no change and no removal, nothing for the application');
  const defs=Object.fromEntries((await admin`SELECT conname n, pg_get_constraintdef(oid) d, convalidated v FROM pg_constraint WHERE conname IN ('stock_lot_unadmitted','stock_account_lot_id_c029','business_item_profile_tracking_mode_check','business_item_profile_expiry_required_check','bip_tracking_mode','bip_lot_needs_stock','bip_expiry_needs_lot',
      'stock_lot_active','stock_lot_of_item','stock_account_lot_of_item_fkey','receipt_line_expiry_of_lot','receipt_line_expiry_date_check','disposition_lot_id_fkey')`).map(r=>[r.n,(r.v?'':'NOT VALID ')+r.d]));o.defs=defs;
  const LOTFK='FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT';
  ok(Object.keys(defs).length===9&&/'BULK'.*'LOT'/.test(defs.bip_tracking_mode)&&!/SERIAL/.test(defs.bip_tracking_mode)&&defs.stock_lot_of_item==='UNIQUE (tenant_id, item_id, id)'&&defs.stock_account_lot_of_item_fkey===LOTFK&&defs.disposition_lot_id_fkey===LOTFK,'the four holds are gone, nine rules stand in their place; a place and a waste can only name a lot of their own item');
  ok(defs.bip_lot_needs_stock==="CHECK (((tracking_mode <> 'LOT'::text) OR can_stock))"&&defs.bip_expiry_needs_lot==="CHECK (((NOT expiry_required) OR (tracking_mode = 'LOT'::text)))",'a profile itself: lots only for goods kept in stock, a must-date only for lots');
  ok(defs.receipt_line_expiry_of_lot==='CHECK (((expiry_date IS NULL) OR (lot_code IS NOT NULL)))','a line on paper itself: no date without its lot');
  o.pol=(await admin`SELECT pg_get_expr(polqual,polrelid) e FROM pg_policy WHERE polrelid='inv.stock_account'::regclass AND polname='c10_definer_select'`)[0].e;ok(o.pol.includes('rls_tenant')&&/SELECT sas\.live_synthetic_marker/.test(o.pol),'the tenant and the live marker still rule the stock accounts');
  o.k3=(await admin`SELECT count(*)::int n FROM pol.tracking_version`)[0].n;ok(o.k3===0,'no second tracking authority: tracking_version stays empty (K-134)');
});

// ======================================================================== the profile
await test('EL-02',async(o,ok)=>{
  await refused(ok,o,{date_without_lot:[()=>profile(BA,I.tea,{expiry_required:true}),'23514:item_profile_expiry_needs_lot'],serial:[()=>profile(BA,I.tea,{tracking_mode:'SERIAL'}),'55000:HELD: TRACKING_MODE_HELD'],
    lot_without_stock:[()=>profile(BA,I.tea,{tracking_mode:'LOT',can_stock:false,can_maintain:true,roles:['EQUIPMENT'],accounting_class:'ASSET'}),'23514:item_profile_lot_needs_stock'],word:[()=>profile(BA,I.tea,{tracking_mode:'lot'}),'23514:']});
  // before any goods moved the way of keeping may change, both ways
  const chg=async(b,item,rev,over)=>{const x=await nw(()=>profile(b,item,{expected_revision:rev,effective_from:iso(250),...over}));await sleep(400);return x.out;};
  o.free=[await chg(BA,I.tea,0,{}),await chg(BA,I.tea,1,LOT),await chg(BA,I.tea,2,{}),await chg(BA,I.tea,3,DATED)];ok(o.free.every(x=>x==='OK'),'bulk, lots, bulk, lots with a date: free while nothing moved');
  await take('LA',I.tea,10,[[5,'T-1',day(20)]]);o.to_bulk=await chg(BA,I.tea,4,{});ok(o.to_bulk.startsWith('55000:HELD: TRACKING_CHANGE_HELD'),'lots to bulk after goods came: HELD');
  o.date_off=await chg(BA,I.tea,4,LOT);ok(o.date_off==='OK','whether a date is a must may still change');
  await take('LA',I.salt,10,[[5]]);o.to_lot=await chg(BA,I.salt,1,LOT);ok(o.to_lot.startsWith('55000:HELD: TRACKING_CHANGE_HELD'),'bulk to lots after goods came: HELD');
  o.other_business=[await chg(BA2,I.salt,0,LOT),await chg(BA2,I.salt,1,{})];ok(o.other_business.join()==='OK,OK','another business where it never moved decides for itself');
});

// ======================================================================== a receipt with lots
await test('EL-03',async(o,ok)=>{
  const q=await RQ('LA',I.cream,10,[['4','C-1',day(9)],['6','C-2',null],['1','C-1',day(9),{location_id:LAb}],['2',undefined,undefined,{condition:'DAMAGED'}],['3','C-9',day(-40),{condition:'REJECTED'}]]),k=key('gr1');let v;const x=await nw(async()=>{v=await receive('head',A,q,k);});o.out=x.out;o.changed=x.changed;
  ok(x.out==='OK'&&effect(x.changed)==='receipt_evidence:1,stock_lot:2,movement:3,stock_account:3,cost_layer:3,journal:3,journal_line:6,command_receipt:1,occurrence:1,audit_record:1'&&x.changed['pur.receipt_line']===5,'two lots, three places on the shelf, five lines; damaged and refused goods make no lot');
  o.lots=await admin`SELECT g.lot_code c, g.expiry_date::text e, g.state s, g.manufactured_at IS NULL m FROM inv.stock_lot g WHERE g.item_id=${I.cream} ORDER BY 1`;ok(JSON.stringify(o.lots.map(r=>[r.c,r.e,r.s,r.m]))===JSON.stringify([['C-1',day(9),'ACTIVE',true],['C-2',null,'ACTIVE',true]]),'each lot with its date, one without');
  o.moves=(await books(v)).map(m=>[m.s,m.lot,m.q,m.v,m.inb,m.loc===LAb,m.jl]);const jl=n=>`D:${ACC.INV}:${n},C:${ACC.GRNI}:${n}`;
  ok(JSON.stringify(o.moves)===JSON.stringify([['pur.receipt_line:1','C-1','4','40',true,false,jl(40)],['pur.receipt_line:2','C-2','6','60',true,false,jl(60)],['pur.receipt_line:3','C-1','1','10',true,true,jl(10)]]),'one movement per accepted line at the slot of its line, on its lot, Dr inventory / Cr goods received');
  o.lines=await admin`SELECT line_no::int n, lot_code c, expiry_date::text e, condition d FROM pur.receipt_line WHERE parent_id=${v.result_id} ORDER BY 1`;ok(JSON.stringify(o.lines.map(r=>[r.n,r.c,r.e,r.d]))===JSON.stringify([[1,'C-1',day(9),'ACCEPTED'],[2,'C-2',null,'ACCEPTED'],[3,'C-1',day(9),'ACCEPTED'],[4,null,null,'DAMAGED'],[5,'C-9',day(-40),'REJECTED']]),'the lines keep what the paper said');
  const y=await nw(async()=>{const r=await receive('head',A,{...q,receipt_lines:q.receipt_lines.map((l,i)=>i===1?{...l,expiry_date:undefined}:l)},k);if(!r.replayed||r.result_id!==v.result_id)throw new Error('not the same');});o.again=y.out;ok(y.out==='OK'&&effect(y.changed)===NONE,'again with its key, null and absent alike: the stored answer');
  o.other=(await nw(()=>receive('head',A,{...q,receipt_lines:q.receipt_lines.map((l,i)=>i===0?{...l,expiry_date:day(10)}:l)},k))).out;ok(o.other==='23505:idempotency_key_reused_with_different_payload','the date is part of the request');
  const z=await nw(()=>take('LA',I.cream,10,[[1,'C-1',day(9)]]));o.more=[z.out,effect(z.changed)];ok(z.out==='OK'&&!z.changed['inv.stock_lot']&&!z.changed['inv.stock_account']&&await held(I.cream)==='C-1:5 C-2:6','the same lot again: no new lot, no new place');
  const n=(await admin`SELECT count(*)::int n FROM inv.stock_lot`)[0].n;await take('LA',I.milk,10,[[1,'M-X',day(5)]]);await take('LB2',I.milk,10,[[2,'M-X',day(5)]]);o.shared=[(await admin`SELECT count(*)::int n FROM inv.stock_lot`)[0].n-n,await held(I.milk),await held(I.milk,LB2)];ok(o.shared.join()==='1,M-X:1,M-X:2','one lot of an item for the whole company; its quantity per place');
  await take('LB',IB,10,[[7,'M-X',day(3)]]);o.tenants=await admin`SELECT tenant_id=${B.T} b, expiry_date::text e FROM inv.stock_lot WHERE lot_code='M-X' ORDER BY 1`;ok(o.tenants.length===2&&!o.tenants[0].b&&o.tenants[1].e===day(3),'another company\'s same code is another lot');
  await throwAway(await lotOf(I.milk,'M-X'),1);
});

// ======================================================================== the receipt line
await test('EL-04',async(o,ok)=>{
  const BAD='23514:record_receipt_evidence_request_invalid',one1=(item,...l)=>async()=>take('LA',item,10,[l]);
  await refused(ok,o,{date_alone:[one1(I.cream,1,undefined,day(9)),BAD],code_space:[one1(I.cream,1,'C 1'),BAD],code_empty:[one1(I.cream,1,''),BAD],code_long:[one1(I.cream,1,'x'.repeat(161)),BAD],code_number:[one1(I.cream,1,5),BAD],date_month:[one1(I.cream,1,'C-3','2026-13-01'),BAD],date_day:[one1(I.cream,1,'C-3','2027-02-29'),BAD],
    date_short:[one1(I.cream,1,'C-3','2027-2-1'),BAD],date_time:[one1(I.cream,1,'C-3',day(9)+'T00:00:00Z'),BAD],date_word:[one1(I.cream,1,'C-3','infinity'),BAD],date_number:[one1(I.cream,1,'C-3',20270101),BAD]});
  const line2=async(item,...l)=>{const x=await nw(()=>withDetail(()=>take('LA',item,10,[[1,'OK-1',day(9)],l])));return [x.out,none(x.changed)];};
  await orderOf(I.butter,10,PL.LA);   // the order first, so that only the receipt is measured
  o.line={no_code:await line2(I.cream,1),other_date:await line2(I.cream,1,'C-1',day(8)),no_date_now:await line2(I.cream,1,'C-1'),date_now:await line2(I.cream,1,'C-2',day(9)),twice:await line2(I.cream,1,'OK-1',day(10)),expired:await line2(I.cream,1,'C-3',day(-1)),must_date:await line2(I.butter,1,'B-9'),must_code:await line2(I.butter,1)};
  const w2={no_code:'receipt_lot_required',other_date:'receipt_lot_other_expiry',no_date_now:'receipt_lot_other_expiry',date_now:'receipt_lot_other_expiry',twice:'receipt_lot_other_expiry',expired:'receipt_lot_expired',must_date:'receipt_expiry_required',must_code:'receipt_lot_required'};
  for(const [k,m] of Object.entries(w2))ok(o.line[k][0]===`23514:${m} [2]`&&o.line[k][1],k+': '+m+', it names line 2, nothing written');
  await refused(ok,o,{bulk_code:[one1(I.salt,1,'S-1'),'23514:receipt_lot_not_tracked'],bulk_refused_goods:[one1(I.salt,1,'S-1',null,{condition:'REJECTED'}),'23514:receipt_lot_not_tracked']});
  o.today=okOr(await value(()=>take('LA',I.cream,10,[[1,'C-T',day(0)]])));ok(o.today==='OK','goods whose last day is today are taken in');
  o.damaged=okOr(await value(()=>take('LA',I.cream,10,[[1,'C-OLD',day(-1),{condition:'DAMAGED'}]])));ok(o.damaged==='OK'&&!(await lotOf(I.cream,'C-OLD')),'goods past their date are written down as damaged, without a lot');
  // more than ordered: the approval covers the lot and its date
  const po=await order([[I.cream,5,10]]),mk=async(code,exp)=>({po_id:po.id,actual_at:iso(-200),evidence_ids:[ev],receipt_lines:[{po_line_id:po.l[0],qty_received:'6',uom_id:U.kg,location_id:LA,condition:'ACCEPTED',lot_code:code,expiry_date:exp}]}),ev=await note(po.id);
  const q=await mk('C-A',day(12)),p=(await admin`SELECT api._goods_receipt_plan(${A.T}::uuid,api._goods_receipt_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`)[0].p;await approve('RecordReceiptEvidence',q,p.effect_digest,p.total);
  await refused(ok,o,{above_other_lot:[async()=>receive('head',A,await mk('C-B',day(12))),'55000:HELD: RECEIPT_ABOVE_ORDER_HELD'],above_other_date:[async()=>receive('head',A,await mk('C-A',day(13))),'55000:HELD: RECEIPT_ABOVE_ORDER_HELD']});
  o.above=okOr(await value(()=>receive('head',A,q)));ok(o.above==='OK','the approved lot and date go through');
});

// ======================================================================== two receipts at once
await test('EL-05',async(o,ok)=>{
  const many=async rs=>{const cs=rs.map(()=>session());try{return await Promise.all(rs.map((q,i)=>value(()=>receive('head',A,q,undefined,cs[i])).then(okOr)));}finally{await Promise.all(cs.map(c=>c.end()));}};
  const same=[];for(let i=0;i<6;i++)same.push(await RQ('LA',I.cheese,10,[[1,'N-1',day(30)]]));o.same=await many(same);ok(o.same.every(x=>x==='OK')&&await held(I.cheese)==='N-1:6','six deliveries of one new lot at once: one lot, all six in');
  const diff=[];for(let i=0;i<4;i++)diff.push(await RQ('LA',I.cheese,10,[[1,'N-2',day(30+i)]]));o.dates=await many(diff);ok(o.dates.filter(x=>x==='OK').length===1&&o.dates.filter(x=>x==='23514:receipt_lot_other_expiry').length===3,'one new code with four dates at once: the first date stands, the others are refused by name');
  o.cross=[];for(let i=0;i<4;i++){const a=await RQ('LA',I.cheese,10,[[1,'X-'+i,null],[1,'Y-'+i,null]]),b=await RQ('LA',I.cheese,10,[[1,'Y-'+i,null],[1,'X-'+i,null]]);o.cross.push((await many([a,b])).join());}ok(o.cross.every(x=>x==='OK,OK'),'two lots in opposite order: no deadlock');
  const two=[];for(let i=0;i<4;i++)two.push(await RQ('LA',I.cheese,11+i,[[1,'N-3',day(30)]]));o.orders=[new Set(two.map(q=>q.po_id)).size,(await many(two)).join()];ok(o.orders.join()==='4,OK,OK,OK,OK','one new lot in deliveries of four different orders at once: one lot, all four in');
  const td=[];for(let i=0;i<4;i++)td.push(await RQ('LA',I.cheese,11+i,[[1,'N-4',day(30+i)]]));o.order_dates=(await many(td)).sort();ok(o.order_dates.join()==='23514:receipt_lot_other_expiry,23514:receipt_lot_other_expiry,23514:receipt_lot_other_expiry,OK','four orders with four dates for one new code: one date stands, the others are refused by name');
});

// ======================================================================== below the commands
await test('EL-06',async(o,ok)=>{
  const occ=async()=>{const id=uuid();await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;return id;};
  const post=(item,over={})=>async()=>{const id=await occ();return admin`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,'m1',${POL}::uuid,now(),${admin.json({direction:'RECEIPT',entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:item,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.GRNI,method_version_ref:MREF,value:'10',...over})}::jsonb,NULL::uuid)`;};
  const c1=await lotOf(I.cream,'C-1'),stock=async(f)=>{const x=await nw(f);return [x.out,!x.changed['inv.movement']&&!x.changed['inv.stock_account']&&!x.changed['fin.journal']];};
  for(const [k,f,want] of [['no_lot',post(I.cream),'55000:HELD: STOCK_LOT_REQUIRED'],['unknown',post(I.cream,{lot_id:uuid()}),'23503:stock_lot_unknown'],['other_item',post(I.cheese,{lot_id:c1}),'23503:stock_lot_unknown'],['other_company',post(I.cream,{lot_id:await lotOf(IB,'M-X')}),'23503:stock_lot_unknown'],['bulk',post(I.salt,{lot_id:c1}),'23514:stock_lot_not_tracked'],
    ['issue_no_lot',post(I.cream,{direction:'ISSUE',value:undefined}),'55000:HELD: STOCK_LOT_REQUIRED']]){const r=o[k]=await stock(f);ok(r[0].startsWith(want)&&r[1],k+': '+want+' (an opening of such an item meets the same hold)');}
  const row=(item,code)=>admin`INSERT INTO inv.stock_lot SELECT (jsonb_populate_record(g, ${admin.json({id:uuid(),lot_code:code})}::jsonb)).* FROM inv.stock_lot g WHERE g.id=${c1}`;
  // one slot, one movement, one lot: the same slot again with another lot is another movement
  const c2=await lotOf(I.cream,'C-2');o.slot=[];await admin.begin(async tx=>{const id=await occ(),again=lot=>tx.savepoint(sp=>sp`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,'m1',${POL}::uuid,${at},${sp.json({direction:'RECEIPT',entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.cream,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.GRNI,method_version_ref:MREF,value:'10',lot_id:lot})}::jsonb,NULL::uuid) AS r`.then(r=>r[0].r.replayed===true?'AGAIN':'NEW')).catch(fmt),at=iso(-50);
    for(const l of [c1,c1,c2])o.slot.push(await again(l));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});ok(o.slot.join()==='NEW,AGAIN,23505:stock_effect_slot_conflict','one slot carries one lot: '+o.slot);
  o.writer=await refusal(()=>row(I.cream,'C-Z'));ok(o.writer!=='OK'&&!o.writer.startsWith('4'),'no lot outside the receipt, not even for the owner of the database');
  o.change=await refusal(()=>admin`UPDATE inv.stock_lot SET expiry_date=${day(99)}::date WHERE id=${c1}`);o.remove=await refusal(()=>admin`DELETE FROM inv.stock_lot WHERE id=${c1}`);ok(o.change!=='OK'&&o.remove!=='OK','a lot is never changed or removed');
  const [n]=await admin`SELECT count(*)::int n FROM inv.stock_lot WHERE lot_code='C-Z' OR expiry_date=${day(99)}::date`;ok(n.n===0,'and nothing stayed');
});

// ======================================================================== the worked example
await test('EL-07',async(o,ok)=>{
  // 20 kg in four lots for 200 in all: 10 a kilo
  await take('LA',I.milk,10,[[10,'M-1',day(5)]]);await sleep(30);await take('LA',I.milk,10,[[4,'M-0']]);await sleep(30);await take('LA',I.milk,'12.5',[[4,'M-2',day(2)]]);await sleep(30);await take('LA',I.milk,5,[[2,'M-4',day(5)]]);
  const q=await IQ([L(I.milk,15),L(I.salt,2)]),k=key('fefo');let v;const x=await nw(async()=>{v=await issue('head',A,q,k);});o.out=x.out;o.changed=x.changed;
  ok(x.out==='OK'&&effect(x.changed)==='stock_issue:1,movement:4,cost_layer:4,journal:4,journal_line:8,command_receipt:1,occurrence:1,audit_record:1','two lines, four movements');
  const jl=n=>`D:${ACC.COGS}:${n},C:${ACC.INV}:${n}`;o.moves=(await books(v)).map(m=>[m.s,m.lot,m.q,m.v,m.inb,m.jl]);
  ok(JSON.stringify(o.moves)===JSON.stringify([['inv.stock_issue:1.1','M-2','4','40',false,jl(40)],['inv.stock_issue:1.2','M-1','10','100',false,jl(100)],['inv.stock_issue:1.3','M-4','1','10',false,jl(10)],['inv.stock_issue:2',null,'2','20',false,jl(20)]]),
    'the earliest date first, of one date the older delivery, no date last; every lot at the one average of the shop, whatever it cost itself; bulk goods as before');
  o.left=await held(I.milk);ok(o.left==='M-0:4 M-4:1','what is left on the shelf');
  const ls=o.lines=await lineOf(v),p=await proj(v);ok(ls.length===2&&ls[0].lots.map(z=>z.qty).join()==='4,10,1'&&ls[0].lots.map(z=>z.movement_id).join()===p.movement_ids.slice(0,3).join()&&ls[0].lots[0].lot_id===await lotOf(I.milk,'M-2')&&!('lots' in ls[1])&&!('lot_id' in ls[0]),'the stored line says which lots left, by which movement');
  ok(p.total==='170'&&p.movement_ids.length===4&&p.journal_ids.length===4,'the stored result');
  const y=await nw(async()=>{const r=await issue('head',A,q,k);if(!r.replayed||r.result_id!==v.result_id)throw new Error('not the same');});o.again=y.out;ok(y.out==='OK'&&effect(y.changed)===NONE,'again with its key: the stored answer, no second choice of lots');
  const v2=await use([L(I.milk,2),L(I.milk,3)]);o.twice=await parts(v2);ok(o.twice==='M-4:1 M-0:1 M-0:3'&&await held(I.milk)==='','two lines of one item: the second goes on where the first stopped');
  await refused(ok,o,{nothing:[()=>use([L(I.milk,1)]),'23514:stock_negative_not_allowed'],never:[()=>use([L(I.honey,1)]),'23514:stock_negative_not_allowed']});
});

// ======================================================================== a lot named by the caller
await test('EL-08',async(o,ok)=>{
  await take('LA',I.yogurt,10,[[3,'Y-1',day(4)],[5,'Y-2',day(8)],[5,'Y-3']]);const [y1,y2,y3]=await Promise.all(['Y-1','Y-2','Y-3'].map(c=>lotOf(I.yogurt,c))),FEFO='55000:HELD: FEFO_ORDER_HELD';
  await refused(ok,o,{later:[()=>use([L(I.yogurt,1,{lot_id:y2})]),FEFO],undated:[()=>use([L(I.yogurt,1,{lot_id:y3})]),FEFO],too_small:[()=>use([L(I.yogurt,4,{lot_id:y1})]),FEFO],unknown:[()=>use([L(I.yogurt,1,{lot_id:uuid()})]),'23503:stock_lot_unknown'],other_item:[async()=>use([L(I.yogurt,1,{lot_id:await lotOf(I.cream,'C-1')})]),'23503:stock_lot_unknown'],
    other_company:[async()=>use([L(I.yogurt,1,{lot_id:await lotOf(IB,'M-X')})]),'23503:stock_lot_unknown'],bulk:[()=>use([L(I.salt,1,{lot_id:y1})]),'23514:stock_lot_not_tracked'],not_here:[()=>use([L(I.yogurt,1,{lot_id:y1})],{location_id:LAb}),'23514:stock_negative_not_allowed']});
  o.line=await withDetail(()=>use([L(I.yogurt,1),L(I.yogurt,1,{lot_id:y3})]));ok(o.line.startsWith(FEFO)&&o.line.endsWith('[2]')&&await held(I.yogurt)==='Y-1:3 Y-2:5 Y-3:5','the wrong lot in line 2: the whole sheet is held and line 2 named');
  const v=await use([L(I.yogurt,3,{lot_id:y1}),L(I.yogurt,1,{lot_id:y2})]);o.right=[await parts(v),(await lineOf(v)).map(l=>l.lot_id===l.lots[0].lot_id).join()];ok(o.right.join('|')==='Y-1:3 Y-2:1|true,true','the lot whose turn it is, for the whole line: accepted; then the next one\'s turn');
  // the last day, asked for by name; and an earlier date on another shelf of the same shop is not this shelf's first
  await take('LA',I.mint,10,[[2,'T-0',day(0)],[2,'T-9',day(9)]]);const m0=await lotOf(I.mint,'T-0');o.last_day=await parts(await use([L(I.mint,1,{lot_id:m0})]));ok(o.last_day==='T-0:1','the lot of today, named, on its last day');
  await take('LA',I.thyme,10,[[2,'S-1',day(3),{location_id:LAb}],[2,'S-2',day(8)]]);o.shelf=await parts(await use([L(I.thyme,1)]));ok(o.shelf==='S-2:1','the first of the shelf it is taken from, though another shelf holds an earlier date');
  // the only lot of a shelf, named, for more than it holds: still the lot's own refusal, not a general lack of stock
  const s1=await lotOf(I.thyme,'S-1');await refused(ok,o,{only_lot_too_small:[()=>use([L(I.thyme,3,{lot_id:s1})],{location_id:LAb}),FEFO]});
});

// ======================================================================== expired goods
await test('EL-09',async(o,ok)=>{
  // the same moment is one calendar day later in BA2 (24 hours east): a lot whose last day is today in BA is over there
  await take('LA',I.butter,10,[[5,'B-0',day(0)],[5,'B-1',day(1)],[5,'B-2',day(30)]]);await refused(ok,o,{east:[()=>take('LB2',I.butter,10,[[1,'B-0',day(0)]]),'23514:receipt_lot_expired']});o.east_today=okOr(await value(()=>take('LB2',I.butter,10,[[1,'B-1',day(1)]])));ok(o.east_today==='OK','each business by its own calendar');
  const v0=await use([L(I.butter,1)]);o.last_day=await parts(v0);ok(o.last_day==='B-0:1','on its last day a lot still leaves, and first');
  const [b0,b1,b2]=await Promise.all(['B-0','B-1','B-2'].map(c=>lotOf(I.butter,c)));o.early=(await nw(async()=>waste('head',A,await WQ(b0,1,{disposition_kind:'EXPIRED'})))).out;ok(o.early==='23514:disposition_lot_not_expired','on its last day it is not expired goods yet');
  const late=await RQ('LA',I.butter,10,[[1,'B-0',day(0)]]);await sleep(60);const before=iso(-30);await sleep(60);
  // midnight: the business moves to the zone where the next day has begun
  await zone(A,BA,EAST,'owner',ZA);await sleep(60);
  const v1=await use([L(I.butter,2)]);o.next_day=await parts(v1);ok(o.next_day==='B-1:2','a day later it is passed over; the lot whose last day is today goes');
  await refused(ok,o,{named:[()=>use([L(I.butter,1,{lot_id:b0})]),'23514:stock_lot_expired'],only_expired:[()=>use([L(I.butter,9)]),'23514:stock_only_expired_left'],edge_expired:[()=>use([L(I.butter,12)]),'23514:stock_only_expired_left'],more:[()=>use([L(I.butter,'12.001')]),'23514:stock_negative_not_allowed'],
    received:[()=>take('LA',I.butter,10,[[1,'B-0',day(0)]]),'23514:receipt_lot_expired'],not_yet:[async()=>waste('head',A,await WQ(b1,1,{disposition_kind:'EXPIRED'})),'23514:disposition_lot_not_expired'],undated:[async()=>waste('head',A,await WQ(await lotOf(I.cream,'C-2'),1,{disposition_kind:'EXPIRED'})),'23514:disposition_lot_not_expired']});
  const v2=await use([L(I.butter,1)],{actual_at:before});o.day_before=await parts(v2);ok(o.day_before==='B-0:1','goods used yesterday and written down today: the day they were used decides');
  o.late=okOr(await value(()=>receive('head',A,late)));ok(o.late==='OK','goods that came on their last day and are written down a day later: the day they came decides');
  const x=await nw(()=>throwAway(b0,4,{disposition_kind:'EXPIRED'}));o.gone=x.out;ok(x.out==='OK'&&await held(I.butter)==='B-1:3 B-2:5','the rest of it leaves as expired waste');
  await refused(ok,o,{then:[()=>use([L(I.butter,9)]),'23514:stock_negative_not_allowed']});o.all=await parts(await use([L(I.butter,8)]));ok(o.all==='B-1:3 B-2:5','all good goods can leave');
});

// ======================================================================== waste of a lot
await test('EL-10',async(o,ok)=>{
  await take('LA',I.honey,10,[[5,'H-1',day(9)],[5,'H-2',day(20)]]);const h1=await lotOf(I.honey,'H-1'),h2=await lotOf(I.honey,'H-2');
  const q=await WQ(h2,'1.5',{disposition_kind:'SPOILED'}),W=over=>async()=>waste('head',A,{...await WQ(h2,1),...over});
  await refused(ok,o,{no_lot:[W({lot_id:undefined,item_id:I.honey,uom_id:U.kg}),'23514:stock_lot_required'],no_lot_no_item:[W({lot_id:null}),'23514:record_disposition_request_invalid'],lot_text:[W({lot_id:'x'}),'23514:record_disposition_request_invalid'],item_text:[W({item_id:'x'}),'23514:record_disposition_request_invalid'],unknown:[W({lot_id:uuid()}),'23503:stock_lot_unknown'],
    other_company:[W({lot_id:await lotOf(IB,'M-X')}),'23503:stock_lot_unknown'],other_item:[W({item_id:I.cream}),'23514:stock_lot_of_another_item'],bulk:[W({item_id:I.salt,uom_id:U.kg}),'23514:stock_lot_of_another_item'],unapproved:[()=>waste('head',A,q),'55000:HELD: DISPOSITION_APPROVAL_HELD']});
  await profile(BA2,I.honey,{effective_from:iso(250)});await sleep(400);await refused(ok,o,{bulk_there:[W({location_id:LB2,evidence_ids:[await sheet('WASTE',PL.LB2)]}),'23514:stock_lot_not_tracked']});
  await allowWaste(q,'15');await refused(ok,o,{other_lot:[()=>waste('head',A,{...q,lot_id:h1}),'55000:HELD: DISPOSITION_APPROVAL_HELD']});
  let v;const x=await nw(async()=>{v=await waste('head',A,q);});o.out=x.out;o.changed=effect(x.changed);ok(x.out==='OK'&&o.changed==='disposition:1,movement:1,cost_layer:1,journal:1,journal_line:2,command_receipt:1,occurrence:1,audit_record:1,effect_enforcement:1','approved: posted once');
  const [r]=await admin`SELECT item_id=${I.honey} i, uom_id=${U.kg} u, lot_id=${h2} l, trim_scale(base_qty)::text b, disposition_kind k FROM inv.disposition WHERE id=${v.result_id}`,[m]=await books(v);o.row=[r,m];
  ok(r.i&&r.u&&r.l&&r.b==='1.5'&&r.k==='SPOILED'&&m.s==='inv.disposition'&&m.lot==='H-2'&&m.v==='15'&&m.jl===`D:${ACC.WASTE}:15,C:${ACC.INV}:15`&&await held(I.honey)==='H-1:5 H-2:3.5','the lot says which item it is; the later lot may be thrown away first; Dr waste / Cr inventory');
  const g=await WQ(h2,'1000',{item_id:I.honey,uom_id:U.g});await allowWaste(g,'10');o.grams=okOr(await value(()=>waste('head',A,g)));ok(o.grams==='OK'&&await held(I.honey)==='H-1:5 H-2:2.5','with its item and another unit');
  const c=await WQ(h1,1);await allowWaste(c,'9.99');await refused(ok,o,{ceiling:[()=>waste('head',A,c),'55000:HELD: DISPOSITION_ABOVE_APPROVAL_HELD']});
  const big=await WQ(h2,'2.501');await allowWaste(big,'99');const away=await WQ(h1,1,{location_id:LAb});await allowWaste(away,'99');await refused(ok,o,{more_than_lot:[()=>waste('head',A,big),'23514:stock_negative_not_allowed'],other_place:[()=>waste('head',A,away),'23514:stock_negative_not_allowed']});
});

// ======================================================================== a count
await test('EL-11',async(o,ok)=>{
  await take('LA',I.jam,10,[[10,'J-1',day(9)],[10,'J-2',day(20)]]);const [j1,j2]=await Promise.all(['J-1','J-2'].map(async c=>accOf(await lotOf(I.jam,c))));ok(j1&&j2&&j1!==j2,'each lot is its own stock');await sleep(50);
  const v=await count('shop',A,{location_id:LA,snapshot_at:iso(-5),observations:[{account_id:j1,observed_qty:'8',uom_id:U.kg},{account_id:j2,observed_qty:'11',uom_id:U.kg}],evidence_ids:[await sheet('COUNT')]});
  const d=(await admin`SELECT d.id FROM inv.count_discrepancy d JOIN inv.count_observation o ON o.id=d.observation_id WHERE o.parent_id=${v.result_id} ORDER BY o.line_no`).map(r=>r.id),q={count_id:v.result_id,discrepancy_ids:d,review_id:uuid(),reason:'synthetic: counted twice, the same both times'};
  const plan=(await admin`SELECT api._count_adjustment_plan(${A.T}::uuid,api._count_adjustment_request(${admin.json(q)}::jsonb)) AS p`)[0].p;q.review_id=await approve('ApproveCountAdjustment',q,plan.effect_digest,'100');
  const x=await nw(()=>adjust('head',A,q));o.out=x.out;o.changed=effect(x.changed);o.left=await held(I.jam);ok(x.out==='OK'&&x.changed['inv.movement']===2&&!x.changed['inv.stock_account']&&!x.changed['inv.stock_lot']&&o.left==='J-1:8 J-2:11','two less of one lot, one more of the other: each on its own lot, no new one');
  o.next=await parts(await use([L(I.jam,9)]));ok(o.next==='J-1:8 J-2:1','the next issue sees the counted quantities');
});

// ======================================================================== reversal
await A.grant('clerk','ReverseStockMovement');
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
const REV=await sheet('ISSUE');
const reverse=async m=>{const pl={movement_id:m,reason:'synthetic: written down wrongly',evidence_id:REV};
  const r=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${r.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${r.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  return as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json({...pl,review_id:d.review_id})},${key('rev')})`.then(one));};
await test('EL-12',async(o,ok)=>{
  const r1=await take('LA',I.syrup,10,[[4,'S-1',day(6)]]),r2=await take('LA',I.syrup,10,[[4,'S-2',day(16)]]);const v=await use([L(I.syrup,6)]);o.first=await parts(v);ok(o.first==='S-1:4 S-2:2','six kilos out of two lots');
  const ms=(await proj(v)).movement_ids;await reverse(ms[1]);o.one=await held(I.syrup);ok(o.one==='S-2:4','one of its movements taken back: into the same lot');await reverse(ms[0]);o.both=await held(I.syrup);ok(o.both==='S-1:4 S-2:4','the other: into its own');
  o.lots=(await admin`SELECT count(*)::int n FROM inv.stock_lot WHERE item_id=${I.syrup}`)[0].n;ok(o.lots===2,'no new lot');
  await sleep(60);const v2=await use([L(I.syrup,1)]);   // an issue is dated 20 ms back: by then the goods must be there again
  o.again=await parts(v2);ok(o.again==='S-1:1','goods that came back keep their turn');
  const x=await nw(async()=>reverse((await proj(r1)).movement_ids[0]));o.used=[x.out,!x.changed['inv.movement']];ok(x.out.startsWith('55000:HELD: STOCK_REVERSAL_REVALUE_HELD')&&o.used[1],'a delivery whose lot has partly left cannot be taken back, though the item has enough');
  await reverse((await proj(r2)).movement_ids[0]);o.receipt=await held(I.syrup);ok(o.receipt==='S-1:3','a delivery taken back leaves its own lot');
  const w1=await throwAway(await lotOf(I.syrup,'S-1'),1);await reverse((await proj(w1)).movement_ids[0]);o.waste=await held(I.syrup);ok(o.waste==='S-1:3','waste taken back: into its lot');
});

// ======================================================================== written down later
await test('EL-13',async(o,ok)=>{
  const t=()=>sleep(80).then(()=>iso(-20)),gr=(code,exp,qty,actual_at)=>take('LA',I.rice,10,[[qty,code,exp]],{actual_at});await sleep(900);
  await gr('R-1',day(40),10,await t());const t2=await t();await gr('R-2',day(10),10,await t());
  o.then=await parts(await use([L(I.rice,4)],{actual_at:t2}));ok(o.then==='R-1:4','used before the second delivery came: out of the first, though the second must leave earlier');
  o.now=await parts(await use([L(I.rice,12)],{actual_at:await t()}));ok(o.now==='R-2:10 R-1:2','used now: by date');
  await refused(ok,o,{too_late:[()=>use([L(I.rice,5)],{actual_at:t2}),'23514:stock_negative_not_allowed']});ok(await held(I.rice)==='R-1:4','what left since is not there twice');
  o.rest=await parts(await use([L(I.rice,4)],{actual_at:t2}));ok(o.rest==='R-1:4'&&await held(I.rice)==='','exactly what stayed');
  // the same lot code filled again: what lies there now was not there between the first goods and the second
  await gr('R-3',day(30),10,await t());const t3=await t();await use([L(I.rice,10)],{actual_at:await t()});await gr('R-3',day(30),10,await t());ok(await held(I.rice)==='R-3:10','one lot, emptied and filled again');
  await refused(ok,o,{refilled:[()=>use([L(I.rice,1)],{actual_at:t3}),'23514:stock_negative_not_allowed']});ok(await held(I.rice)==='R-3:10','the second delivery is not used for the day of the first');
});

// ======================================================================== places, shops, businesses, companies
await test('EL-14',async(o,ok)=>{
  await take('LAb',I.milk,10,[[5,'P-b',day(3)]]);await take('LA2',I.milk,10,[[5,'P-2',day(3)]]);await take('LB2',I.milk,10,[[5,'P-B',day(3)]]);await take('LA',I.milk,10,[[2,'P-a',day(9)]]);const all=async()=>Promise.all([LA,LAb,LA2,LB2,LB].map(l=>held(l===LB?IB:I.milk,l))),q0=o.before=await all();
  await refused(ok,o,{more_than_here:[()=>use([L(I.milk,3)]),'23514:stock_negative_not_allowed']});o.here=await parts(await use([L(I.milk,2)]));ok(o.here==='P-a:2','only the lots of the place, though earlier ones lie next door');
  const q1=o.after=await all();ok(q1[0]===''&&q1.slice(1).join('|')===q0.slice(1).join('|'),'the shelf next door, the other shop, the other business and the other company keep theirs');
  o.b=await parts(await use([{...L(IB,2),uom_id:UB}],{at:'LB'}));ok(o.b==='M-X:2','the other company, its own lot');
  o.undated=okOr(await value(()=>take('LX',I.milk,10,[[3,'P-x']])));ok(o.undated==='OK','a business without a time zone can take in goods without a date');
  await refused(ok,o,{dated:[()=>take('LX',I.milk,10,[[3,'P-y',day(9)]]),'55000:HELD: BUSINESS_TIMEZONE_HELD'],issue:[()=>use([L(I.milk,1)],{at:'LX'}),'55000:HELD: BUSINESS_TIMEZONE_HELD']});
});

// ======================================================================== two issues at once
await test('EL-15',async(o,ok)=>{
  await take('LA',I.sugar,10,[[1]]);await take('LA',I.cheese,10,[[5,'0-1',day(2)],[5,'0-2',day(3)]]);const pair=async(a,b)=>{const c=[session(),session()],qs=[await IQ([L(I.cheese,a),L(I.sugar,'0.1')]),await IQ([L(I.sugar,'0.1'),L(I.cheese,b)])];try{return await Promise.all(qs.map((q,i)=>value(()=>issue('head',A,q,undefined,c[i]))));}finally{await Promise.all(c.map(x=>x.end()));}};
  const r=await pair(4,4);o.both=await Promise.all(r.map(v=>v.result_id?parts(v):v));const got=o.both.map(x=>x.replace(/-:0\.1/,'').trim()).sort().join(' | ');ok(got==='0-1:1 0-2:3 | 0-1:4','one after the other: the second goes on where the first stopped');
  o.left=(await held(I.cheese)).split(' ').filter(x=>x.startsWith('0-')).join();ok(o.left==='0-2:2','nothing taken twice');
});

// ======================================================================== stock, lots, ledger
await test('EL-16',async(o,ok)=>{
  o.ledger=await admin`SELECT l.site_id, trim_scale(sum(l.debit_base-l.credit_base))::text acc, (SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location lo ON lo.id=a.location_id WHERE lo.site_id=l.site_id) stock
    FROM fin.journal_line l JOIN fin.account ac ON ac.id=l.account_id WHERE ac.account_kind='ASSET' GROUP BY l.site_id`;ok(o.ledger.length===5&&o.ledger.every(x=>x.acc===x.stock),'at every shop the inventory account equals the value of its stock');
  const [b]=await admin`SELECT (SELECT count(*)::int FROM inv.stock_account a JOIN mdm.item i ON i.id=a.item_id JOIN org.location lo ON lo.id=a.location_id JOIN org.site s ON s.id=lo.site_id WHERE (a.lot_id IS NOT NULL) IS DISTINCT FROM ((SELECT p.tracking_mode FROM mdm.business_item_profile p WHERE p.business_id=s.business_id AND p.item_id=a.item_id ORDER BY p.revision DESC LIMIT 1)='LOT')) wrong_kind,
      (SELECT count(*)::int FROM inv.stock_account a JOIN inv.stock_lot g ON g.id=a.lot_id WHERE g.item_id<>a.item_id OR g.tenant_id<>a.tenant_id) other_item,
      (SELECT count(*)::int FROM (SELECT a.id FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.from_account_id,m.to_account_id) GROUP BY a.id HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<0) z) below,
      (SELECT count(*)::int FROM inv.stock_issue i, jsonb_array_elements(i.lines) l WHERE l ? 'lots' AND ((SELECT sum((z->>'qty')::numeric) FROM jsonb_array_elements(l->'lots') z)<>(l->>'base_qty')::numeric
         OR EXISTS (SELECT FROM jsonb_array_elements(l->'lots') WITH ORDINALITY t(z,o) WHERE NOT EXISTS (SELECT FROM inv.movement m JOIN inv.stock_account a ON a.id=m.from_account_id WHERE m.id=(z->>'movement_id')::uuid AND m.occurrence_id=i.occurrence_id AND m.movement_slot='inv.stock_issue:'||(l->>'line_no')||'.'||o AND m.qty=(z->>'qty')::numeric AND a.lot_id=(z->>'lot_id')::uuid AND a.location_id=i.location_id)))) misfit,
      (SELECT count(*)::int FROM inv.stock_issue i WHERE (SELECT sum(CASE WHEN l ? 'lots' THEN jsonb_array_length(l->'lots') ELSE 1 END) FROM jsonb_array_elements(i.lines) l)<>(SELECT count(*) FROM inv.movement m WHERE m.occurrence_id=i.occurrence_id)) number,
      (SELECT count(*)::int FROM inv.stock_issue i JOIN inv.movement m ON m.occurrence_id=i.occurrence_id JOIN inv.stock_account a ON a.id=m.from_account_id JOIN inv.stock_lot g ON g.id=a.lot_id JOIN org.location lo ON lo.id=a.location_id JOIN org.site s ON s.id=lo.site_id
         CROSS JOIN LATERAL (SELECT p.timezone FROM org.locale_policy p WHERE p.business_id=s.business_id AND p.effective_from<=m.occurred_at ORDER BY p.version DESC LIMIT 1) z WHERE g.expiry_date<(m.occurred_at AT TIME ZONE z.timezone)::date) expired_used,
      (SELECT count(*)::int FROM inv.disposition d WHERE d.lot_id IS NOT NULL AND (SELECT count(*) FROM inv.movement m JOIN inv.stock_account a ON a.id=m.from_account_id WHERE m.occurrence_id=d.occurrence_id AND a.lot_id=d.lot_id AND m.qty=d.base_qty)<>1) waste,
      (SELECT count(*)::int FROM fin.journal j WHERE (SELECT sum(debit_base)-sum(credit_base) FROM fin.journal_line l WHERE l.journal_id=j.id)<>0) uneven,
      (SELECT count(*)::int FROM inv.stock_lot g WHERE NOT EXISTS (SELECT FROM pur.receipt_line r WHERE r.tenant_id=g.tenant_id AND r.lot_code=g.lot_code AND r.expiry_date IS NOT DISTINCT FROM g.expiry_date AND r.condition='ACCEPTED')) no_receipt`;
  o.fit=b;ok(Object.values(b).every(n=>n===0),'goods kept by lot always carry one of their own, no lot below zero, every line equals its lots and movements, no lot used after its last day, no lot without a delivery');
});

// ======================================================================== a long one
await test('EL-17',async(o,ok)=>{
  let t=Date.now();const v=await take('LA',I.big,10,Array.from({length:300},(_,i)=>['1','G-'+i,day(2+(i*7)%300)]));o.receipt_ms=Date.now()-t;ok((await proj(v)).movement_ids.length===300&&o.receipt_ms<60000,'a delivery of 300 lots');
  t=Date.now();const v2=await use([L(I.big,300)]);o.issue_ms=Date.now()-t;const ls=(await lineOf(v2))[0].lots,ex=Object.fromEntries((await admin`SELECT id, expiry_date::text e FROM inv.stock_lot WHERE item_id=${I.big}`).map(r=>[r.id,r.e])),ds=ls.map(z=>ex[z.lot_id]);ok(ls.length===300&&o.issue_ms<60000&&ds.join()===[...ds].sort().join()&&await held(I.big)==='','one line takes them all, in the order of their dates');
});

notRun('EL-18','Not built in r1: serials; a right to leave the FEFO order; an opening (C-22) of goods kept by lot; buying such goods at the market (C-317: receipt_lot_required, tests/b04-eng-direct-postgres.mjs); a change between bulk and lots once goods moved; the day a lot was made; a price per lot; a recall of a lot; a warning before the date; real deliveries.',
  ['the serial card','a setting for another order, which ships empty (K-153 (4))','lot members of the opening document (K-153 (8))','lot members of the purchase slip','the card that gives goods already there their lots (K-153 (1))','B05 production lots','a read of the connect lane','Operational Activation']);

await finish('b04_el_postgres');
